"""CoolerCheck GPU session on Modal: the whole Track A pipeline in one gpu="L4:2" container, one pass.

    setup → train → eval (M3) → serve (C1) → eval (C2) → load (C3) → failover (C4) → teardown

- recorder.py from t0_kit is the first job: its sha256 is checked, it runs with
  --instance-id $MODAL_TASK_ID, and at teardown it gets SIGTERM; the session then waits for
  `exit on signal ... final_push=ok` in ~/recorder.log.
- A metrics server on :9000 feeds the Live Training Dashboard (GET /metrics) and accepts timelapse
  frames (POST /frame) and gate releases (POST /advance). Every POST needs the X-Control-Token
  printed at start. modal.forward exposes :9000 and NGINX :8080 (the web's AI_BASE_URL for C1).
- Gates: the run holds in `serve` until C1 is done, and before C3 and C4 so their GIFs can be
  recorded. A gate that is not released continues by itself after --gate-timeout-min.
- Results are written to ~/hw/results while running and copied to volume hw-results/<run_id>.

Run from app/ (common.py adds ./ai to the image as /root/hwapp/ai):

    modal run --detach ai/modal/session.py [--gate-timeout-min 60] [--no-wait]

--detach keeps the function running if the client disconnects.
"""
from __future__ import annotations

import csv
import hashlib
import hmac
import importlib.util
import json
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
from collections import Counter
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import modal

# common.py sits next to this file locally and at /root/hwapp/ai/modal inside the image.
for _dir in (Path(__file__).resolve().parent, Path("/root/hwapp/ai/modal")):
    if (_dir / "common.py").is_file() and str(_dir) not in sys.path:
        sys.path.insert(0, str(_dir))

from common import (  # noqa: E402
    EVIDENCE,
    EXAMINEE,
    GPU,
    NONCE,
    PHASE_FILE,
    RESULTS,
    SEED,
    TAG,
    app,
    image,
    secret,
    set_phase,
    volumes,
)

REPO_URL = "https://github.com/Thanarat-DS/cwn-id24-track-a.git"
EVIDENCE_BRANCH = "evidence-live"
RECORDER_SHA256 = "954d3c36115e00a9f0d90f5f1024283e3d6addc6126e3ac0ead50517545d4f3a"
RECORDER_SRC = Path("/data/t0_kit/recorder.py")
DATASET_SRC = Path("/data/soda-bottles-4")
HIDDEN_DIRS = (Path("/data/hidden_eval_p10"), Path("/data/hidden_eval_p10/hidden_eval"))

HOME = Path("/root")
AI_DIR = Path("/root/hwapp/ai")
if not AI_DIR.is_dir():  # local static checks: ai/ is the parent of this file's folder
    AI_DIR = Path(__file__).resolve().parents[1]
WORK_DIR = HOME / "hw"
RESULTS_DIR = Path(RESULTS)
TRAIN_DIR = RESULTS_DIR / "train"
WEIGHTS_DIR = TRAIN_DIR / "weights"
QUALITY_DIR = RESULTS_DIR / "quality"
SERVING_DIR = RESULTS_DIR / "serving"
EVIDENCE_DIR = Path(EVIDENCE)
LIVE_DIR = EVIDENCE_DIR / "evidence" / "live"
FRAMES_DIR = LIVE_DIR / "timelapse" / "frames"
DATASET = HOME / "datasets" / "soda-bottles-4"
RECORDER = HOME / "recorder.py"
RECORDER_LOG = HOME / "recorder.log"
SESSION_LOG = HOME / "session.log"
LOG_DIR = HOME / "logs"
SCRATCH = HOME / ".session"  # same filesystem as ~/evidence and ~/hw, so os.replace is atomic
NOTES_FILE = WORK_DIR / "notes" / "hidden_notes.md"
NGINX_ACTIVE = WORK_DIR / "nginx" / "active.conf"
NGINX_PID = WORK_DIR / "nginx" / "nginx.pid"
NGINX_CONF = {"c1": SERVING_DIR / "nginx_c1.conf", "c2": SERVING_DIR / "nginx_c2.conf",
              "c3": SERVING_DIR / "nginx.conf"}
PID_DIR = Path("/tmp/coolercheck-serving-pids")  # same default as launch_2gpu.sh and run_failover.py
RESULTS_MOUNT = Path("/hw-results")
results_volume = modal.Volume.from_name("hw-results", create_if_missing=True)

PY = "python3"
NVIDIA_SMI = "/usr/bin/nvidia-smi" if os.path.exists("/usr/bin/nvidia-smi") else "nvidia-smi"
METRICS_PORT = 9000
NGINX_PORT = 8080
WORKER_PORTS = (8101, 8102, 8103, 8104, 8201, 8202, 8203, 8204)
SLO_P95_MS = 1000  # problems/10 §8
SPLIT_SIZES = {"train": 1547, "val": 486}  # problems/10 §2 (Test Set is never copied)
CLASS_NAMES = ["coca-cola", "fanta", "sprite"]
IMG_EXT = {".jpg", ".jpeg", ".png"}
SESSION_TIMEOUT_S = 6 * 3600
TRAIN_KILL_S = 57 * 60  # train_yolo.py ends itself by --max-minutes 55; this backstop keeps `train` < 60 min
TEARDOWN_RESERVE_S = 20 * 60
GATE_RESERVE_S = {"c1": 80 * 60, "c3": 60 * 60, "c4": 15 * 60}  # work still ahead after each gate
TRAIN_LOG_ROWS = 500
FRAME_RE = re.compile(r"^(train|eval)_\d{4}\.jpg$")
FRAME_MAX_BYTES = 1 << 20
NOTES_MAX_BYTES = 64 << 10
GIT_IDENTITY = ("-c", "user.name=hw-session", "-c", f"user.email=session@{TAG}.local")
# Reads GH_EVIDENCE_TOKEN from the environment when git asks, so the token is never written to disk.
GIT_CRED_HELPER = ('!f() { test "$1" = get || exit 0; echo username=x-access-token; '
                   'echo "password=${GH_EVIDENCE_TOKEN}"; }; f')


class StepError(RuntimeError):
    pass


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def redact(text: str) -> str:
    token = os.environ.get("GH_EVIDENCE_TOKEN")
    return text.replace(token, "***") if token else text


def log(msg: str) -> None:
    line = redact(f"{utc_now()} [session] {msg}")
    print(line, flush=True)
    try:
        with open(SESSION_LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def sha256_file(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_phase() -> str:
    try:
        return Path(PHASE_FILE).read_text(encoding="utf-8").strip() or "unknown"
    except OSError:
        return "unknown"


def _killpg(proc: subprocess.Popen, sig: int) -> None:
    try:
        os.killpg(proc.pid, sig)
    except (ProcessLookupError, PermissionError):
        pass


def _watchdog(proc: subprocess.Popen, deadline: float, name: str) -> None:
    while proc.poll() is None and time.time() < deadline:
        time.sleep(1)
    if proc.poll() is not None:
        return
    log(f"{name}: deadline reached · SIGTERM")
    _killpg(proc, signal.SIGTERM)
    for _ in range(300):
        if proc.poll() is not None:
            return
        time.sleep(0.1)
    log(f"{name}: still running · SIGKILL")
    _killpg(proc, signal.SIGKILL)


def run(cmd, *, name: str, env: dict | None = None, cwd=None, check: bool = True,
        deadline: float | None = None) -> int:
    """Run cmd in its own process group and stream its output to the Modal log and ~/logs/<name>.log.
    Returns when the process exits, even if a daemon it started still holds the pipe (nginx).
    At `deadline` (unix time) the group gets SIGTERM, then SIGKILL 30 s later."""
    cmd = [str(c) for c in cmd]
    log(f"$ {' '.join(cmd)}")
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen(cmd, cwd=cwd, env={**os.environ, "GIT_TERMINAL_PROMPT": "0", **(env or {})},
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            start_new_session=True)

    def pump():
        with open(LOG_DIR / f"{name}.log", "a", encoding="utf-8") as lf:
            for raw in proc.stdout:
                line = redact(raw.decode("utf-8", "replace"))
                lf.write(line)
                lf.flush()
                sys.stdout.write(f"[{name}] {line}")
                sys.stdout.flush()

    reader = threading.Thread(target=pump, daemon=True)
    reader.start()
    if deadline is not None:
        threading.Thread(target=_watchdog, args=(proc, deadline, name), daemon=True).start()
    rc = proc.wait()
    reader.join(timeout=10)
    log(f"{name}: exit {rc}")
    if check and rc != 0:
        raise StepError(f"{name} failed with exit code {rc}")
    return rc


def output(cmd, *, cwd=None, timeout: float = 180) -> str:
    cmd = [str(c) for c in cmd]
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout,
                       env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    if r.returncode != 0:
        detail = redact((r.stderr or r.stdout).strip())[-500:]
        raise StepError(f"{' '.join(cmd[:4])} … failed ({r.returncode}): {detail}")
    return r.stdout


def git(*args, cwd=None) -> str:
    return output(["git", "-c", f"credential.helper={GIT_CRED_HELPER}", *args], cwd=cwd)


def port_open(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            return True
    except OSError:
        return False


def wait_port(port: int, timeout: float) -> None:
    deadline = time.time() + timeout
    while not port_open(port):
        if time.time() > deadline:
            raise StepError(f"port {port} did not open within {timeout:.0f} s")
        time.sleep(0.5)


def _alive(pid: int) -> bool:
    """False once the process is gone or a zombie (orphaned workers may never be reaped)."""
    try:
        state = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0]
    except (OSError, IndexError):
        return False
    return state != "Z"


def stop_workers(timeout: float = 20.0) -> None:
    """SIGTERM every FastAPI worker listed in PID_DIR, wait, then make sure all worker ports are free."""
    pids = []
    for pidfile in PID_DIR.glob("*.pid"):
        try:
            pid = int(pidfile.read_text().strip())
        except (OSError, ValueError):
            pid = None
        pidfile.unlink(missing_ok=True)
        if pid:
            try:
                os.kill(pid, signal.SIGTERM)
                pids.append(pid)
            except ProcessLookupError:
                pass
    deadline = time.time() + timeout
    while any(_alive(p) for p in pids) and time.time() < deadline:
        time.sleep(0.2)
    for pid in (p for p in pids if _alive(p)):
        log(f"worker pid {pid} ignored SIGTERM · SIGKILL")
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    deadline = time.time() + 15
    while any(port_open(p) for p in WORKER_PORTS) and time.time() < deadline:
        time.sleep(0.2)
    busy = [p for p in WORKER_PORTS if port_open(p)]
    if busy:
        raise StepError(f"worker ports still in use after stop: {busy}")
    if pids:
        log(f"stopped {len(pids)} serving workers")


def load_status_rules():
    """ai/common/status_rules.py by file path (the name `common` is taken by ai/modal/common.py)."""
    spec = importlib.util.spec_from_file_location("hw_status_rules", AI_DIR / "common" / "status_rules.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def find_hidden() -> tuple[Path, Path]:
    for d in HIDDEN_DIRS:
        if (d / "manifest.csv").is_file():
            return d, d / "manifest.csv"
    raise StepError(f"hidden_eval manifest.csv not found in {[str(d) for d in HIDDEN_DIRS]}")


def write_data_yaml(dataset: Path, dst: Path) -> None:
    """data.yaml of the dataset with `path` = the local copy and no `test` key."""
    import yaml

    cfg = yaml.safe_load((dataset / "data.yaml").read_text(encoding="utf-8"))
    names = cfg.get("names")
    if isinstance(names, dict):
        names = [names[k] for k in sorted(names)]
    if list(names or []) != CLASS_NAMES:
        raise StepError(f"data.yaml names {names} != {CLASS_NAMES} (status_rules maps class ids 0/1/2)")
    cfg.pop("test", None)
    cfg.update(path=str(dataset), train="train/images", val="valid/images")
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(yaml.safe_dump(cfg, sort_keys=False, allow_unicode=True), encoding="utf-8")


def copy_dataset() -> None:
    """train/ + valid/ to local disk. The Test Set (216 images) is never copied."""
    if DATASET.exists():
        shutil.rmtree(DATASET)
    for sub in ("train", "valid"):
        shutil.copytree(DATASET_SRC / sub, DATASET / sub, ignore=shutil.ignore_patterns("*.cache"))
    for name in ("data.yaml", "README.dataset.txt", "README.roboflow.txt"):
        if (DATASET_SRC / name).is_file():
            shutil.copy2(DATASET_SRC / name, DATASET / name)
    write_data_yaml(DATASET, DATASET / "data.yaml")
    log(f"dataset copied to {DATASET} (train + valid only)")


def builtin_split(dataset: Path, manifest: Path, out: Path) -> None:
    """M1 when ai/train/make_split.py is absent: split.json (id = file stem, sha256 of the image),
    data.yaml and DATA-CARD.md. Stops on any sha256 shared with hidden_eval (K6)."""
    rules = load_status_rules()
    with manifest.open(newline="", encoding="utf-8") as f:
        hidden = {row["sha256"].strip().lower() for row in csv.DictReader(f)}
    entries, answers = {}, {}
    for key, sub in (("train", "train"), ("val", "valid")):
        images = sorted(p for p in (dataset / sub / "images").iterdir() if p.suffix.lower() in IMG_EXT)
        if len(images) != SPLIT_SIZES[key]:
            raise StepError(f"{sub}: {len(images)} images, problem requires {SPLIT_SIZES[key]}")
        entries[key] = [{"id": p.stem, "sha256": sha256_file(p)} for p in images]
        leaked = [e["id"] for e in entries[key] if e["sha256"] in hidden]
        if leaked:
            raise StepError(f"K6: {len(leaked)} {sub} images share a sha256 with hidden_eval, e.g. {leaked[:3]}")
        answers[key] = [rules.truth_answer_from_yolo_label(dataset / sub / "labels" / f"{p.stem}.txt")
                        for p in images]
    both = {e["sha256"] for e in entries["train"]} & {e["sha256"] for e in entries["val"]}
    out.mkdir(parents=True, exist_ok=True)
    split = {"tag": TAG, "nonce": NONCE, "seed": SEED, "dataset": "roboflow-100/soda-bottles v4",
             "train": entries["train"], "val": entries["val"]}
    (out / "split.json").write_text(json.dumps(split, indent=1) + "\n", encoding="utf-8")
    write_data_yaml(dataset, out / "data.yaml")

    md = [f"# DATA-CARD · soda-bottles v4 · {TAG}", "",
          f"Written in phase `setup` on Modal at {utc_now()} by ai/modal/session.py (M1).", "",
          "- Source: [roboflow-100/soda-bottles v4](https://universe.roboflow.com/roboflow-100/soda-bottles/dataset/4)"
          " · CC BY 4.0 · YOLO format · images 1920 × 1080",
          f"- Training Set = all {SPLIT_SIZES['train']:,} `train` images · validation = all {SPLIT_SIZES['val']}"
          " `valid` images · the Test Set (216) is not copied and not used",
          f"- `split.json`: `id` = file stem + sha256 of the image file · seed {SEED} = int(sha256(nonce)[:8], 16)",
          f"- K6: 0 images share a sha256 with `hidden_eval/manifest.csv` ({len(hidden)} rows) ·"
          f" train ∩ valid by sha256 = {len(both)}",
          "- classes: 0 `coca-cola` → `cola` · 1 `fanta` · 2 `sprite`", "",
          "| split | images | boxes | cola | fanta | sprite | bottles/image min | mean | max |",
          "|---|---|---|---|---|---|---|---|---|"]
    for key, rows in answers.items():
        totals = [sum(a.values()) for a in rows]
        per_class = {c: sum(a[c] for a in rows) for c in rules.CLASSES}
        md.append(f"| {key} | {len(rows)} | {sum(totals)} | {per_class['cola']} | {per_class['fanta']} | "
                  f"{per_class['sprite']} | {min(totals)} | {sum(totals) / len(totals):.1f} | {max(totals)} |")
    md += ["", "Status from the labels (R1–R4 · G7):", "",
           "| split | " + " | ".join(rules.STATUSES) + " |", "|---|" + "---|" * len(rules.STATUSES)]
    for key, rows in answers.items():
        counts = Counter(rules.status(a) for a in rows)
        md.append(f"| {key} | " + " | ".join(f"{counts[s]} ({counts[s] / len(rows) * 100:.1f}%)"
                                             for s in rules.STATUSES) + " |")
    (out / "DATA-CARD.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    log(f"M1: split.json train={len(entries['train'])} val={len(entries['val'])} · DATA-CARD.md · data.yaml")


def single_upstream_conf(base: str, mode: str) -> str:
    """nginx_c1.conf / nginx_c2.conf from nginx.conf: same log format and proxy settings, upstream = the
    one process on GPU 0 (127.0.0.1:8101). c1 and c2 differ only in the worker's MAX_BATCH."""
    m = re.search(r"upstream\s+(\w+)\s*\{[^}]*\}", base)
    if not m:
        raise StepError("no upstream block in ai/serve/nginx.conf")
    name = f"track_a_{mode}"
    block = (f"upstream {name} {{\n        least_conn;\n"
             f"        server 127.0.0.1:8101 max_fails=1 fail_timeout=10s;\n    }}")
    text = base[:m.start()] + block + base[m.end():]
    text = re.sub(rf"proxy_pass\s+http://{m.group(1)}\s*;", f"proxy_pass http://{name};", text)
    batch = "MAX_BATCH=1" if mode == "c1" else "micro-batching"
    return f"# {mode}: 1 process on GPU 0 ({batch}) · generated from nginx.conf by ai/modal/session.py\n{text}"


def nginx_args(text: str) -> list[str]:
    """Run workers as root (client body temp files under /var/lib/nginx) and keep the pid file in ~/hw."""
    extra = []
    if not re.search(r"^\s*user\s", text, re.M):
        extra.append("user root;")
    if not re.search(r"^\s*pid\s", text, re.M):
        extra.append(f"pid {NGINX_PID};")
    return ["nginx", "-c", str(NGINX_ACTIVE)] + (["-g", " ".join(extra)] if extra else [])


def read_gpus() -> list[dict]:
    q = "index,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,name"
    try:
        out = subprocess.run([NVIDIA_SMI, f"--query-gpu={q}", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []

    def num(v):
        try:
            return float(v)
        except ValueError:
            return None
    gpus = []
    for line in out.strip().splitlines():
        p = [x.strip() for x in line.split(",")]
        if len(p) >= 6:
            gpus.append({"index": int(p[0]), "util": num(p[1]), "mem_used": num(p[2]), "mem_total": num(p[3]),
                         "temp": num(p[4]), "power": num(p[5]), "name": ",".join(p[6:]) or "GPU"})
    return gpus


def _csv_rows(path: Path, limit: int | None = None) -> list[dict]:
    """Complete rows of a CSV that is still being appended; above `limit` rows, an even sample that
    always ends with the latest row."""
    with open(path, newline="", encoding="utf-8") as f:
        rows = [r for r in csv.DictReader(f) if None not in r.values()]
    if limit and len(rows) > limit:
        idx = sorted({round(i * (len(rows) - 1) / (limit - 1)) for i in range(limit)})
        rows = [rows[i] for i in idx]
    return rows


def _progress(path: Path) -> dict:
    """Per model: answered lines, errors (error set or status != 200) and answers per upstream."""
    out: dict[str, dict] = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            try:
                rec = json.loads(line)
            except ValueError:
                continue
            p = out.setdefault(str(rec.get("model")), {"done": 0, "errors": 0, "upstreams": Counter()})
            p["done"] += 1
            p["errors"] += int(rec.get("error") is not None or rec.get("status") != 200)
            p["upstreams"][str(rec.get("x_upstream"))] += 1
    return {m: {**p, "upstreams": dict(p["upstreams"])} for m, p in out.items()}


def _empty_progress() -> dict:
    return {"done": 0, "errors": 0, "upstreams": {}}


class Gates:
    """Named holds released by POST /advance. Only the gate being waited on can be released."""

    def __init__(self):
        self.cond = threading.Condition()
        self.waiting: str | None = None
        self.since = self.until = 0.0
        self.released: list[str] = []

    def wait(self, name: str, timeout_s: float) -> bool:
        end = time.time() + timeout_s
        with self.cond:
            self.waiting, self.since, self.until = name, time.time(), end
            while name not in self.released and time.time() < end:
                self.cond.wait(min(end - time.time(), 300))
                if name not in self.released and time.time() < end:
                    log(f"gate {name}: still waiting · {(end - time.time()) / 60:.0f} min until auto-continue")
            self.waiting = None
            return name in self.released

    def advance(self, name: str | None) -> tuple[bool, str]:
        with self.cond:
            if self.waiting is None:
                return False, "no gate is waiting"
            if name and name != self.waiting:
                return False, f"waiting for gate {self.waiting!r}, not {name!r}"
            self.released.append(self.waiting)
            self.cond.notify_all()
            return True, self.waiting

    def status(self) -> dict:
        def iso(ts):
            return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        return {"waiting": self.waiting, "since_utc": iso(self.since) if self.waiting else None,
                "auto_continue_utc": iso(self.until) if self.waiting else None, "released": list(self.released)}


class Metrics:
    """Background nvidia-smi poll (2 s) and cached views of the result files for GET /metrics."""

    def __init__(self, session: "Session"):
        self.session = session
        self.gpus: list[dict] = []
        self.evidence_sha = "—"
        self._cache: dict[Path, tuple] = {}

    def start(self) -> None:
        threading.Thread(target=self._poll, daemon=True).start()

    def _poll(self) -> None:
        last_sha = 0.0
        while True:
            self.gpus = read_gpus()
            if time.time() - last_sha >= 10:
                try:
                    self.evidence_sha = output(["git", "-C", EVIDENCE_DIR, "rev-parse", "--short", "HEAD"],
                                               timeout=10).strip()
                except (StepError, OSError, subprocess.TimeoutExpired):
                    pass
                last_sha = time.time()
            time.sleep(2)

    def _cached(self, path: Path, parse, default):
        try:
            st = path.stat()
        except OSError:
            return default
        sig = (st.st_size, st.st_mtime_ns)
        hit = self._cache.get(path)
        if hit and hit[0] == sig:
            return hit[1]
        try:
            value = parse(path)
        except (OSError, ValueError, csv.Error):
            return hit[1] if hit else default
        self._cache[path] = (sig, value)
        return value

    def snapshot(self) -> dict:
        s = self.session
        baseline = self._cached(QUALITY_DIR / "baseline_predictions.jsonl", _progress, {})
        trained = self._cached(QUALITY_DIR / "predictions.jsonl", _progress, {})
        val = self._cached(TRAIN_DIR / "val_predictions.jsonl", _progress, {})
        return {
            "utc": utc_now(), "phase": read_phase(), "nonce": NONCE, "tag": TAG,
            "evidence_sha": self.evidence_sha, "gpus": self.gpus,
            "train_log": self._cached(TRAIN_DIR / "train-log.csv", lambda p: _csv_rows(p, TRAIN_LOG_ROWS), []),
            "val_log": self._cached(TRAIN_DIR / "val-log.csv", _csv_rows, []),
            "eval_progress": {"baseline": baseline.get("baseline", _empty_progress()),
                              "trained": trained.get("trained", _empty_progress()), "total": s.hidden_total},
            # M3 runs in-process on GPU 0 (validation set), shown apart from the hidden-set counters
            "val_progress": {"baseline": val.get("baseline", _empty_progress()),
                             "trained": val.get("trained", _empty_progress()), "total": SPLIT_SIZES["val"]},
            "step": s.step, "gate": s.gates.status(), "run_id": s.run_id, "instance_id": s.task_id,
        }


class _MetricsServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    session: "Session"


class _Handler(BaseHTTPRequestHandler):
    server_version = "hw-metrics/1"

    def log_message(self, *_args):  # keep the Modal log readable
        pass

    def _json(self, code: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/metrics":
            self._json(200, self.server.session.metrics.snapshot())
        elif path in ("/", "/health"):
            self._json(200, {"ok": True, "phase": read_phase(), "tag": TAG})
        else:
            self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        s = self.server.session
        url = urlparse(self.path)
        query = parse_qs(url.query)
        token = self.headers.get("X-Control-Token", "")
        if not hmac.compare_digest(token.encode(), s.token.encode()):
            return self._json(401, {"ok": False, "error": "missing or wrong X-Control-Token"})
        if "chunked" in self.headers.get("Transfer-Encoding", "").lower():
            return self._json(411, {"ok": False, "error": "send Content-Length"})
        length = int(self.headers.get("Content-Length") or 0)
        if length > FRAME_MAX_BYTES:
            return self._json(413, {"ok": False, "error": f"body over {FRAME_MAX_BYTES} bytes"})
        body = self.rfile.read(length) if length else b""
        if url.path == "/frame":
            return self._json(*s.save_frame(query.get("name", [""])[0], body))
        if url.path == "/advance":
            name = query.get("gate", [None])[0]
            if not name and body:
                try:
                    name = json.loads(body).get("gate")
                except (ValueError, AttributeError):
                    return self._json(400, {"ok": False, "error": "body must be JSON {\"gate\": ...}"})
            ok, msg = s.gates.advance(name)
            if ok:
                log(f"gate {msg}: released via POST /advance")
            return self._json(200 if ok else 409, {"ok": ok, "gate" if ok else "error": msg, "phase": read_phase()})
        if url.path == "/notes":
            return self._json(*s.save_notes(body))
        return self._json(404, {"ok": False, "error": "not found"})


class Session:
    def __init__(self, run_id: str, gate_timeout_min: float):
        self.run_id = run_id
        self.gate_timeout_s = gate_timeout_min * 60
        self.started = time.time()
        self.task_id = os.environ.get("MODAL_TASK_ID", "")
        self.token = secrets.token_urlsafe(24)
        self.gates = Gates()
        self.metrics = Metrics(self)
        self.frame_lock = threading.Lock()
        self.step = "start"
        self.recorder: subprocess.Popen | None = None
        self.recorder_exit = None
        self.nginx_up = False
        self.torn_down = False
        self.hidden_dir = self.manifest = None
        self.hidden_total = 0
        self.imgsz = 960
        self.have_baseline = False
        self.metrics_url = f"http://127.0.0.1:{METRICS_PORT}"
        self.failures: list[str] = []

    # ---- helpers -------------------------------------------------------------------------------

    def phase(self, name: str) -> None:
        set_phase(name)
        log(f"phase → {name}")

    def attempt(self, name: str, cmd, **kw) -> bool:
        """A measurement step: a failure is recorded and the run goes on."""
        try:
            ok = run(cmd, name=name, check=False, **kw) == 0
        except (OSError, StepError) as exc:
            log(f"{name}: {exc}")
            ok = False
        if not ok:
            self.failures.append(name)
        return ok

    def serve_env(self, model: str) -> dict:
        return {"MODEL": model, "IMGSZ": str(self.imgsz), "RESULTS_DIR": str(RESULTS_DIR),
                "PID_DIR": str(PID_DIR), "HEALTH_TIMEOUT": "300"}

    def serve(self, mode: str, model: str) -> None:
        """(Re)start the FastAPI workers of `mode` with `model`. NGINX keeps running (one log file)."""
        stop_workers()
        run(["bash", AI_DIR / "serve" / "launch_2gpu.sh", mode], name=f"launch-{mode}-{Path(model).stem}",
            env=self.serve_env(model))

    def nginx_use(self, mode: str) -> None:
        text = NGINX_CONF[mode].read_text(encoding="utf-8")
        NGINX_ACTIVE.parent.mkdir(parents=True, exist_ok=True)
        NGINX_ACTIVE.write_text(text, encoding="utf-8")
        cmd = nginx_args(text)
        run(cmd + ["-t"], name="nginx-test")
        if self.nginx_up:
            run(cmd + ["-s", "reload"], name="nginx-reload")
            time.sleep(2)
        else:
            run(cmd, name="nginx-start")
            wait_port(NGINX_PORT, 15)
            self.nginx_up = True
        log(f"nginx → {mode} ({NGINX_CONF[mode].name})")

    def stop_nginx(self) -> None:
        if not self.nginx_up:
            return
        cmd = nginx_args(NGINX_ACTIVE.read_text(encoding="utf-8"))
        run(cmd + ["-s", "quit"], name="nginx-quit", check=False)
        deadline = time.time() + 30
        while (NGINX_PID.exists() or port_open(NGINX_PORT)) and time.time() < deadline:
            time.sleep(0.5)
        if port_open(NGINX_PORT):
            run(cmd + ["-s", "stop"], name="nginx-stop", check=False)
        self.nginx_up = False

    def write_nginx_confs(self) -> None:
        """The configs NGINX actually loads live in results/serving (nginx.conf · nginx_c1.conf · nginx_c2.conf)."""
        base = (AI_DIR / "serve" / "nginx.conf").read_text(encoding="utf-8")
        SERVING_DIR.mkdir(parents=True, exist_ok=True)
        NGINX_CONF["c3"].write_text(base, encoding="utf-8")
        for mode in ("c1", "c2"):
            src = AI_DIR / "serve" / f"nginx_{mode}.conf"
            text = src.read_text(encoding="utf-8") if src.is_file() else single_upstream_conf(base, mode)
            NGINX_CONF[mode].write_text(text, encoding="utf-8")

    def gate(self, name: str, what: str) -> None:
        budget = self.started + SESSION_TIMEOUT_S - TEARDOWN_RESERVE_S - GATE_RESERVE_S[name] - time.time()
        timeout = max(60.0, min(self.gate_timeout_s, budget))
        self.step = f"gate:{name}"
        log(f"GATE {name} · {what}\n    release: curl -X POST -H 'X-Control-Token: {self.token}' "
            f"'{self.metrics_url}/advance?gate={name}'  · auto-continue in {timeout / 60:.0f} min")
        if self.gates.wait(name, timeout):
            log(f"gate {name}: released")
        else:
            log(f"gate {name}: nobody released it · continuing")
            self.failures.append(f"gate-{name}-timeout")

    def save_frame(self, name: str, body: bytes) -> tuple[int, dict]:
        if not FRAME_RE.match(name):
            return 400, {"ok": False, "error": "name must be train_NNNN.jpg or eval_NNNN.jpg"}
        if self.torn_down or self.recorder is None or self.recorder.poll() is not None:
            return 409, {"ok": False, "error": "recorder is not running · frame would be outside the chain"}
        if name.split("_", 1)[0] != read_phase():  # K15: frames belong to the phase they are named after
            return 409, {"ok": False, "error": f"phase is {read_phase()!r}, not {name.split('_', 1)[0]!r}"}
        if not body.startswith(b"\xff\xd8"):
            return 400, {"ok": False, "error": "body is not a JPEG"}
        dst = FRAMES_DIR / name
        with self.frame_lock:
            if dst.exists():
                return 409, {"ok": False, "error": f"{name} already exists"}
            FRAMES_DIR.mkdir(parents=True, exist_ok=True)
            SCRATCH.mkdir(parents=True, exist_ok=True)
            tmp = SCRATCH / f"{name}.part"
            tmp.write_bytes(body)
            os.replace(tmp, dst)  # the recorder never hashes a half-written frame
        return 200, {"ok": True, "name": name, "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest(),
                     "received_utc": utc_now(), "phase": read_phase()}

    def save_notes(self, body: bytes) -> tuple[int, dict]:
        """M4b notes (Markdown); merged into COMPARE.md by val_eval.py report before teardown."""
        if self.torn_down:
            return 409, {"ok": False, "error": "teardown started"}
        if not body or len(body) > NOTES_MAX_BYTES:
            return 400, {"ok": False, "error": f"send 1–{NOTES_MAX_BYTES} bytes of Markdown"}
        NOTES_FILE.parent.mkdir(parents=True, exist_ok=True)
        NOTES_FILE.write_bytes(body)
        log(f"M4b notes received ({len(body)} bytes)")
        return 200, {"ok": True, "bytes": len(body)}

    def instance_record(self, kind: str) -> None:
        """modal_instance_<kind>.json in evidence/live: Modal's stand-in for vast_instance_<kind>.json."""
        keys = ("MODAL_TASK_ID", "MODAL_REGION", "MODAL_CLOUD_PROVIDER", "MODAL_ENVIRONMENT", "MODAL_IMAGE_ID")
        try:
            gpus = [x.strip() for x in output([NVIDIA_SMI, "-L"], timeout=20).splitlines() if x.strip()]
        except (StepError, OSError, subprocess.TimeoutExpired) as exc:
            gpus = [f"nvidia-smi -L failed: {exc}"]
        rec = {"platform": "modal", "kind": kind, "app_name": app.name, "label": TAG, "instance_id": self.task_id,
               "instance_id_source": "MODAL_TASK_ID", "gpu_request": GPU, "run_id": self.run_id,
               "utc": utc_now(), "gpus": gpus, "modal_env": {k: os.environ.get(k) for k in keys}}
        try:
            rec["function_call_id"] = modal.current_function_call_id()
        except Exception:  # noqa: BLE001 · only informative
            pass
        LIVE_DIR.mkdir(parents=True, exist_ok=True)
        (LIVE_DIR / f"modal_instance_{kind}.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")

    def backup(self, stage: str) -> None:
        """Copy results (with weights) and, from teardown on, the run dir, evidence and logs to hw-results."""
        dst = RESULTS_MOUNT / self.run_id
        if RESULTS_DIR.is_dir():
            shutil.copytree(RESULTS_DIR, dst / "results", dirs_exist_ok=True)
        if WEIGHTS_DIR.is_dir():
            shutil.copytree(WEIGHTS_DIR, dst / "weights", dirs_exist_ok=True)
        if stage != "after-train":
            for src, sub in ((WORK_DIR / "runs", "runs"), (LIVE_DIR, "evidence-live"), (LOG_DIR, "logs")):
                if src.is_dir():
                    shutil.copytree(src, dst / sub, dirs_exist_ok=True)
            for f in (RECORDER_LOG, SESSION_LOG):
                if f.is_file():
                    shutil.copy2(f, dst / "logs" / f.name)
        (dst / "SESSION.json").write_text(json.dumps(self.summary(stage), indent=2) + "\n", encoding="utf-8")
        results_volume.commit()
        log(f"backup[{stage}] → volume hw-results:/{self.run_id}")

    def summary(self, stage: str) -> dict:
        return {"run_id": self.run_id, "tag": TAG, "instance_id": self.task_id, "stage": stage,
                "started_utc": datetime.fromtimestamp(self.started, timezone.utc).isoformat(timespec="seconds"),
                "utc": utc_now(), "phase": read_phase(), "failures": self.failures,
                "gates_released": self.gates.released, "recorder_exit": self.recorder_exit}

    # ---- 1) setup: evidence repo + recorder first, then metrics, tunnels, data ------------------

    def start(self) -> None:
        RESULTS_DIR.mkdir(parents=True, exist_ok=True)
        self.phase("setup")
        self.step = "setup:recorder"
        if not self.task_id:
            raise StepError("MODAL_TASK_ID is not set · the recorder needs it as --instance-id")
        if SEED != int(hashlib.sha256(NONCE.encode()).hexdigest()[:8], 16):
            raise StepError("common.SEED does not match int(sha256(NONCE)[:8], 16)")
        self.setup_evidence()
        self.instance_record("start")
        self.start_recorder()

    def setup_evidence(self) -> None:
        """Clone evidence-live into ~/evidence; create it as an orphan branch if the remote lacks it."""
        if not os.environ.get("GH_EVIDENCE_TOKEN"):
            raise StepError("Modal Secret gh-evidence does not provide GH_EVIDENCE_TOKEN")
        if git("ls-remote", "--heads", REPO_URL, EVIDENCE_BRANCH).strip():
            git("clone", "-q", "--branch", EVIDENCE_BRANCH, "--single-branch", REPO_URL, EVIDENCE_DIR)
            how = "cloned"
        else:
            LIVE_DIR.mkdir(parents=True, exist_ok=True)
            git("init", "-q", "-b", EVIDENCE_BRANCH, cwd=EVIDENCE_DIR)  # new repo: no history shared with main
            git("remote", "add", "origin", REPO_URL, cwd=EVIDENCE_DIR)
            (LIVE_DIR / "TAG").write_text(TAG + "\n", encoding="utf-8")
            git("add", "evidence/live/TAG", cwd=EVIDENCE_DIR)
            git(*GIT_IDENTITY, "commit", "-q", "-m", "evidence-live: init", cwd=EVIDENCE_DIR)
            git("push", "-q", "-u", "origin", EVIDENCE_BRANCH, cwd=EVIDENCE_DIR)
            how = "created as an orphan branch and pushed"
        git("config", "credential.helper", GIT_CRED_HELPER, cwd=EVIDENCE_DIR)  # the recorder's pushes
        LIVE_DIR.mkdir(parents=True, exist_ok=True)
        if not (LIVE_DIR / "TAG").is_file():
            (LIVE_DIR / "TAG").write_text(TAG + "\n", encoding="utf-8")
        head = git("rev-parse", "--short", "HEAD", cwd=EVIDENCE_DIR).strip()
        log(f"evidence-live {how} → {EVIDENCE_DIR} @ {head}")

    def start_recorder(self) -> None:
        if not RECORDER_SRC.is_file():
            raise StepError(f"{RECORDER_SRC} not found on volume hw-data")
        shutil.copy2(RECORDER_SRC, RECORDER)
        digest = sha256_file(RECORDER)
        if digest != RECORDER_SHA256:
            raise StepError(f"recorder.py sha256 {digest} != {RECORDER_SHA256} · the file must not be modified")
        cmd = [PY, RECORDER, "--nonce", NONCE, "--examinee", EXAMINEE, "--repo", EVIDENCE_DIR,
               "--watch", RESULTS_DIR, "--phase-file", PHASE_FILE, "--instance-id", self.task_id]
        log(f"recorder sha256 ok · $ nohup {' '.join(map(str, cmd))} > {RECORDER_LOG} 2>&1 &")
        with open(RECORDER_LOG, "ab") as logf:
            # own session: signals aimed at the session's process group never reach the recorder
            self.recorder = subprocess.Popen([str(c) for c in cmd], cwd=HOME, stdin=subprocess.DEVNULL,
                                             stdout=logf, stderr=subprocess.STDOUT, start_new_session=True,
                                             env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
        deadline = time.time() + 60
        text = ""
        while "recorder 1.0-rc1" not in text:
            if self.recorder.poll() is not None or time.time() > deadline:
                raise StepError(f"recorder did not start: {text[-500:]}")
            time.sleep(0.5)
            text = RECORDER_LOG.read_text(errors="replace")
        if f"instance_id={self.task_id} (arg)" not in text or f"recorder_sha256={RECORDER_SHA256}" not in text:
            raise StepError(f"unexpected recorder start line: {text.strip().splitlines()[-1]}")
        deadline = time.time() + 180  # recorder pushes right after its first heartbeat, retries every 60 s
        while "push: ok" not in text:
            if self.recorder.poll() is not None or time.time() > deadline:
                pushes = [x for x in text.splitlines() if "push:" in x]
                raise StepError(f"recorder could not push evidence-live: {pushes[-1:] or text[-300:]}")
            time.sleep(2)
            text = RECORDER_LOG.read_text(errors="replace")
        log(f"recorder running (pid {self.recorder.pid}) · first heartbeat pushed")

    def start_metrics_server(self) -> None:
        server = _MetricsServer(("0.0.0.0", METRICS_PORT), _Handler)
        server.session = self
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.metrics.start()
        log(f"metrics server on :{METRICS_PORT}")

    def announce(self, metrics_url: str, nginx_url: str) -> None:
        self.metrics_url = metrics_url.rstrip("/")
        bar = "=" * 96
        log("\n".join([
            bar,
            f"  app {TAG} · instance (MODAL_TASK_ID) {self.task_id} · run {self.run_id}",
            f"  METRICS_URL   {self.metrics_url}        (GET /metrics → dashboard_server.mjs)",
            f"  AI_BASE_URL   {nginx_url.rstrip('/')}        (NGINX :8080 · web in AI_MODE=gpu for C1)",
            f"  CONTROL TOKEN {self.token}        (header X-Control-Token on every POST)",
            f"  frame    curl -X POST -H 'X-Control-Token: {self.token}' -H 'Content-Type: image/jpeg' "
            f"--data-binary @train_0001.jpg '{self.metrics_url}/frame?name=train_0001.jpg'",
            f"  advance  curl -X POST -H 'X-Control-Token: {self.token}' '{self.metrics_url}/advance?gate=<c1|c3|c4>'",
            f"  M4b      curl -X POST -H 'X-Control-Token: {self.token}' --data-binary @hidden_notes.md "
            f"'{self.metrics_url}/notes'   (optional · before teardown)",
            bar]))

    def setup_data(self) -> None:
        self.step = "setup:data"
        out = output([PY, "-c", "import torch; print(torch.cuda.is_available(), torch.cuda.device_count())"])
        if out.split()[-2:] != ["True", "2"]:
            raise StepError(f"torch sees {out.strip()!r}, need 'True 2'")
        log("torch: cuda available · 2 GPUs · " + " | ".join(output([NVIDIA_SMI, "-L"]).strip().splitlines()))
        self.hidden_dir, self.manifest = find_hidden()
        with self.manifest.open(newline="", encoding="utf-8") as f:
            self.hidden_total = sum(1 for _ in csv.DictReader(f))
        QUALITY_DIR.mkdir(parents=True, exist_ok=True)
        shutil.copy2(self.manifest, QUALITY_DIR / "manifest.csv")  # only id,sha256 · never the images
        copy_dataset()
        script = AI_DIR / "train" / "make_split.py"
        if script.is_file():
            run([PY, script, "--dataset", DATASET, "--hidden-manifest", self.manifest, "--out", TRAIN_DIR],
                name="make_split")
        else:
            log("ai/train/make_split.py not found · built-in M1 split")
            builtin_split(DATASET, self.manifest, TRAIN_DIR)
        if not (TRAIN_DIR / "data.yaml").is_file():
            write_data_yaml(DATASET, TRAIN_DIR / "data.yaml")
        if not (TRAIN_DIR / "split.json").is_file():
            raise StepError("M1 did not write train/split.json")
        WORK_DIR.mkdir(parents=True, exist_ok=True)
        run([PY, "-c", "from ultralytics import YOLO; YOLO('yolo11s.pt')"], name="prefetch-yolo11s",
            cwd=WORK_DIR, check=False)

    # ---- 2–3) train → eval (M3) ----------------------------------------------------------------

    def train(self) -> None:
        self.phase("train")
        self.step = "train"
        t0 = time.time()
        rc = run([PY, AI_DIR / "train" / "train_yolo.py", "--nonce", NONCE, "--tag", TAG,
                  "--data", TRAIN_DIR / "data.yaml", "--out-dir", TRAIN_DIR, "--runs-dir", WORK_DIR / "runs",
                  "--split", TRAIN_DIR / "split.json", "--phase-file", PHASE_FILE, "--t0", f"{t0:.3f}",
                  "--device", "0"],
                 name="train", cwd=WORK_DIR, env={"TRAIN_T0": f"{t0:.3f}", "HW_PHASE_FILE": PHASE_FILE},
                 check=False, deadline=t0 + TRAIN_KILL_S)
        self.phase("eval")  # at once: no train-log row may fall outside `train`, which stays < 60 min (K5)
        log(f"train: exit {rc} · phase train lasted {(time.time() - t0) / 60:.1f} min")
        missing = [p.name for p in (WEIGHTS_DIR / "best.pt", TRAIN_DIR / "train-config.json") if not p.is_file()]
        if missing:
            raise StepError(f"training left no {missing}")
        if rc != 0:
            self.failures.append(f"train-exit-{rc}")
        cfg = json.loads((TRAIN_DIR / "train-config.json").read_text(encoding="utf-8"))
        self.imgsz = int(cfg.get("imgsz") or cfg.get("image_size") or 960)
        self.have_baseline = (WEIGHTS_DIR / "baseline.pt").is_file()
        if not self.have_baseline:
            log("WARN baseline.pt missing · baseline runs are skipped")
            self.failures.append("baseline.pt-missing")
        self.backup("after-train")

    def eval_validation(self) -> None:
        """M3 (phase eval). The c3 workers start first so both GPUs hold a model during eval (K4) and
        NGINX is ready for C1; validation itself runs in-process on GPU 0 (val_eval.py)."""
        self.step = "eval:M3"
        self.write_nginx_confs()
        self.serve("c3", "best.pt")
        self.nginx_use("c3")
        models = "baseline,trained" if self.have_baseline else "trained"
        self.attempt("val_eval", [PY, AI_DIR / "eval" / "val_eval.py", "run", "--results", RESULTS_DIR,
                                  "--data", DATASET, "--device", "0", "--models", models])

    # ---- 5) eval (C2) · 6) load (C3) · 7) failover (C4) ----------------------------------------

    def eval_hidden(self) -> None:
        self.phase("eval")
        for model, weights, out in (("baseline", "baseline.pt", "baseline_predictions.jsonl"),
                                    ("trained", "best.pt", "predictions.jsonl")):
            if model == "baseline" and not self.have_baseline:
                continue
            self.step = f"eval:C2-{model}"
            self.serve("c3", weights)  # swap weights by restarting the upstreams
            self.attempt(f"run_eval-{model}", [PY, AI_DIR / "eval" / "run_eval.py", "--nonce", NONCE, "--tag", TAG,
                                               "--model", model, "--manifest", self.manifest,
                                               "--img-dir", self.hidden_dir, "--out", QUALITY_DIR / out])

    def load(self) -> None:
        self.phase("load")
        for mode in ("c1", "c2", "c3"):
            self.step = f"load:{mode}"
            self.serve(mode, "best.pt")
            self.nginx_use(mode)
            self.attempt(f"loadgen-{mode}", [PY, AI_DIR / "loadgen" / "run_loadgen.py", "--mode", mode,
                                             "--nonce", NONCE, "--tag", TAG, "--manifest", self.manifest,
                                             "--img-dir", self.hidden_dir, "--out-dir", SERVING_DIR,
                                             "--slo-p95-ms", SLO_P95_MS])

    def failover(self) -> None:
        if not all(port_open(p) for p in WORKER_PORTS):
            self.serve("c3", "best.pt")
            self.nginx_use("c3")
        self.phase("failover")
        self.step = "failover"
        log("failover: second 0 is the next line · GPU 1 workers stop at second 30")
        self.attempt("failover", [PY, AI_DIR / "loadgen" / "run_failover.py", "--nonce", NONCE, "--tag", TAG,
                                  "--manifest", self.manifest, "--img-dir", self.hidden_dir,
                                  "--out-dir", SERVING_DIR], env=self.serve_env("best.pt"))
        try:
            self.bridge_failover()
        except (OSError, ValueError, KeyError, TypeError) as exc:
            log(f"failover bridge: {exc!r}")
            self.failures.append("failover-bridge")

    def bridge_failover(self) -> None:
        """run_failover.py keeps its per-request records only in failover_timeline.json. Copy them as
        config=failover rows to loadgen_raw.jsonl and the window counts to summary.json (both read by
        hw_checker), unless the script already wrote them. Values are copied, never changed."""
        tl_path = SERVING_DIR / "failover_timeline.json"
        raw_path = SERVING_DIR / "loadgen_raw.jsonl"
        sum_path = SERVING_DIR / "summary.json"
        if not tl_path.is_file():
            return
        tl = json.loads(tl_path.read_text(encoding="utf-8"))
        has_rows = False
        if raw_path.is_file():
            with open(raw_path, encoding="utf-8") as f:
                for line in f:
                    try:
                        has_rows = has_rows or json.loads(line).get("config") == "failover"
                    except ValueError:
                        continue
        if not has_rows and tl.get("requests"):
            with open(raw_path, "a", encoding="utf-8") as f:
                for r in tl["requests"]:
                    ok = r.get("status") == 200 and r.get("error") is None
                    f.write(json.dumps({
                        "tag": tl.get("tag", TAG), "config": "failover", "n": tl["n_users"], "run": 1,
                        "user": r["user"], "item_id": r["item_id"], "level_start": tl["t0_utc"],
                        "t_start": r["t_start"], "t_first": r["t_end"] if ok else None, "t_end": r["t_end"],
                        "status": r["status"], "request_id": r.get("request_id"),
                        "x_upstream": r.get("x_upstream"), "error": r.get("error")}) + "\n")
            log(f"failover: {len(tl['requests'])} rows appended to loadgen_raw.jsonl (config=failover)")
        summary = json.loads(sum_path.read_text(encoding="utf-8")) if sum_path.is_file() else {}
        if "failover" not in summary and "windows" in tl:
            w = tl["windows"]
            summary["failover"] = {"n_users": tl["n_users"], "errors_0_30": w["0_30"]["errors"],
                                   "errors_30_40": w["30_40"]["errors"], "errors_40_90": w["40_90"]["errors"],
                                   "pass": w["40_90"]["errors"] == 0}
            sum_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
        if "restart_utc" not in tl and "restarted_utc" in tl:
            tl["restart_utc"] = tl["restarted_utc"]  # README field name
            tl_path.write_text(json.dumps(tl, indent=2) + "\n", encoding="utf-8")

    def before_teardown(self) -> None:
        """M4b notes into COMPARE.md and the timelapse videos: both must exist before `teardown`."""
        self.step = "finish"
        if NOTES_FILE.is_file() and (TRAIN_DIR / "val_predictions.jsonl").is_file():
            self.attempt("compare-m4b", [PY, AI_DIR / "eval" / "val_eval.py", "report",
                                         "--pred", TRAIN_DIR / "val_predictions.jsonl", "--hidden-notes", NOTES_FILE])
        SCRATCH.mkdir(parents=True, exist_ok=True)
        for ph in ("train", "eval"):
            if not any(FRAMES_DIR.glob(f"{ph}_*.jpg")):
                log(f"timelapse: no {ph}_*.jpg frames")
                continue
            tmp, rc = SCRATCH / f"{ph}.mp4", 1
            try:
                for crf, width in ((28, 1280), (32, 1280), (32, 960)):  # ≤ 10 MB per video
                    rc = run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "1", "-pattern_type", "glob",
                              "-i", FRAMES_DIR / f"{ph}_*.jpg", "-vf", f"scale={width}:-2", "-c:v", "libx264",
                              "-crf", crf, "-preset", "slow", "-pix_fmt", "yuv420p", tmp],
                             name=f"ffmpeg-{ph}", check=False)
                    if rc == 0 and tmp.stat().st_size <= 10 << 20:
                        break
                if rc == 0:
                    os.replace(tmp, FRAMES_DIR.parent / f"{ph}.mp4")  # written whole, never half-hashed
            except OSError as exc:
                log(f"timelapse {ph}: {exc!r}")
                rc = 1
            if rc != 0:
                self.failures.append(f"timelapse-{ph}")

    # ---- 8) teardown ---------------------------------------------------------------------------

    def _safe(self, what: str, fn, *args) -> None:
        try:
            fn(*args)
        except Exception as exc:  # noqa: BLE001 · teardown must reach the recorder whatever fails
            log(f"teardown: {what} failed: {exc!r}")
            self.failures.append(f"teardown-{what}")

    def teardown(self) -> None:
        if self.torn_down:
            return
        self.torn_down = True
        self.step = "teardown"
        self._safe("phase", self.phase, "teardown")
        # NGINX and the workers stop first, so the logs under results/serving are final for the last heartbeat
        self._safe("nginx", self.stop_nginx)
        self._safe("workers", stop_workers)
        self._safe("instance-end", self.instance_record, "end")
        self._safe("backup", self.backup, "teardown")
        time.sleep(15)  # a few 5-second teardown heartbeats hash the final files and push them
        self._safe("recorder", self.stop_recorder)
        self._safe("verify-push", self.verify_push)
        self._safe("backup-final", self.backup, "final")

    def stop_recorder(self, timeout: float = 300) -> None:
        if self.recorder is None:
            return
        if self.recorder.poll() is None:
            self.recorder.send_signal(signal.SIGTERM)  # never SIGKILL: it writes a last line and pushes
            log(f"recorder: SIGTERM sent to pid {self.recorder.pid}")
        deadline = time.time() + timeout
        line = None
        while line is None and time.time() < deadline:
            lines = [x for x in RECORDER_LOG.read_text(errors="replace").splitlines() if "exit on signal" in x]
            line = lines[-1] if lines else None
            if line is None and self.recorder.poll() is not None:
                break
            time.sleep(1)
        self.recorder_exit = line or f"no 'exit on signal' line (returncode {self.recorder.poll()})"
        log(f"recorder: {self.recorder_exit}")
        if not line or "final_push=ok" not in line:
            self.failures.append("recorder-final-push")

    def verify_push(self) -> None:
        local = git("rev-parse", "HEAD", cwd=EVIDENCE_DIR).strip()
        remote = git("ls-remote", "origin", EVIDENCE_BRANCH, cwd=EVIDENCE_DIR).split()[:1]
        log(f"evidence-live HEAD {local[:12]} · origin {remote[0][:12] if remote else '—'}"
            f" · {'in sync' if remote == [local] else 'NOT in sync'}")
        if remote != [local]:
            self.failures.append("evidence-live-not-pushed")

    # ---- pipeline ------------------------------------------------------------------------------

    def pipeline(self) -> None:
        self.setup_data()                    # 1) setup (after the recorder) · M1
        self.train()                         # 2–3) train → eval
        self.eval_validation()               #      M3 · serving up on both GPUs
        self.phase("serve")                  # 4) serve · C1 through the web
        self.step = "serve:C1"
        self.gate("c1", "C1: send the first 10 ORDER items through the web (AI_BASE_URL above), "
                        "record gpu-e2e.gif, then advance")
        self.eval_hidden()                   # 5) eval · C2 baseline then trained
        self.gate("c3", "C3: get /telemetry recording ready (the c3 run comes last, gpu-load.gif), then advance")
        self.load()                          # 6) load · c1 → c2 → c3
        self.gate("c4", "C4: start recording /telemetry (seconds 25–45 · gpu-failover.gif), then advance")
        self.failover()                      # 7) failover
        self.before_teardown()


@app.function(
    image=image,
    gpu=GPU,  # "L4:2": the whole run, both GPUs, one container
    timeout=SESSION_TIMEOUT_S,
    volumes={**volumes, str(RESULTS_MOUNT): results_volume},
    secrets=[secret],  # gh-evidence → GH_EVIDENCE_TOKEN
    cpu=8.0,
    memory=32768,
)
def run_session(run_id: str, gate_timeout_min: float = 60.0) -> dict:
    marker = RESULTS_MOUNT / run_id / "SESSION.json"
    if marker.exists():  # a restarted container (preemption) must not start a second evidence run
        raise StepError(f"hw-results:/{run_id} already exists · refusing to run the session twice")
    session = Session(run_id, gate_timeout_min)
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(json.dumps(session.summary("start")) + "\n", encoding="utf-8")
    results_volume.commit()
    try:
        session.start()                      # 1) setup · evidence-live · recorder (first job)
        session.start_metrics_server()
        with modal.forward(METRICS_PORT) as metrics_tunnel, modal.forward(NGINX_PORT) as nginx_tunnel:
            session.announce(metrics_tunnel.url, nginx_tunnel.url)
            session.pipeline()
    except BaseException as exc:
        log(f"session stopped early: {exc!r}")
        session.failures.append(f"aborted: {exc!r}")
        raise
    finally:
        session.teardown()                   # 8) teardown · recorder SIGTERM → exit on signal
        log(f"done · failures: {session.failures or 'none'}")
    return session.summary("final")


@app.local_entrypoint()
def main(gate_timeout_min: float = 60.0, wait: bool = True):
    run_id = datetime.now(timezone.utc).strftime("run-%Y%m%dT%H%M%SZ")
    call = run_session.spawn(run_id, gate_timeout_min)
    print(f"""
spawned {call.object_id} · app {TAG} ({app.app_id}) · run_id {run_id}
The control token and tunnel URLs appear in the function log within a few minutes:
    modal app logs {app.app_id}
Fetch the results after teardown (copy files unchanged: their sha256 must match heartbeat.jsonl):
    modal volume ls  hw-results {run_id}
    modal volume get hw-results {run_id} ./_modal_{run_id}
        results/        → hw/results/ (results/train/weights is not committed)
        weights/        → best.pt · baseline.pt for Release hw-final
        evidence-live/  → backup only · GitHub branch evidence-live is the record
        logs/           → recorder.log · session.log · per-step logs
""", flush=True)
    if wait:
        print(json.dumps(call.get(), indent=2))
