#!/usr/bin/env python3
"""Run the Track A C4 failover measurement through the local NGINX listener."""
from __future__ import annotations

import argparse
import base64
import csv
import hashlib
import json
import math
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

URL = "http://127.0.0.1:8080/v1/detect"
GPU1_PORTS = (8201, 8202, 8203, 8204)
PID_DIR = Path(os.environ.get("PID_DIR", "/tmp/coolercheck-serving-pids"))


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def ordered_items(manifest: Path, image_dir: Path, nonce: str) -> list[tuple[str, bytes]]:
    with manifest.open(newline="", encoding="utf-8") as f:
        ids = [row["id"] for row in csv.DictReader(f)]
    ids = sorted(ids, key=lambda item_id: hashlib.sha256(f"{nonce}:{item_id}".encode()).hexdigest())
    items = []
    for item_id in ids:
        path = next((p for p in (image_dir / item_id, image_dir / f"{item_id}.jpg",
                                 image_dir / f"{item_id}.jpeg", image_dir / f"{item_id}.png") if p.is_file()), None)
        if path is None:
            raise FileNotFoundError(f"No image file for manifest id {item_id}")
        # Image bytes are only encoded into the request body; never print or persist them.
        payload = json.dumps({"item_id": item_id, "filename": path.name,
                              "image_b64": base64.b64encode(path.read_bytes()).decode("ascii")}).encode()
        items.append((item_id, payload))
    if not items:
        raise ValueError("manifest.csv has no rows")
    return items


def stop_gpu1() -> dict:
    stopped = []
    for port in GPU1_PORTS:
        pidfile = PID_DIR / f"{port}.pid"
        try:
            pid = int(pidfile.read_text(encoding="ascii").strip())
        except (OSError, ValueError):
            continue
        try:
            os.kill(pid, signal.SIGTERM)
            stopped.append({"port": port, "pid": pid})
        except ProcessLookupError:
            pass
        finally:
            pidfile.unlink(missing_ok=True)
    # Allow NGINX to observe closed upstream sockets before requests continue.
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        alive = []
        for item in stopped:
            try:
                os.kill(item["pid"], 0)
                alive.append(item["pid"])
            except ProcessLookupError:
                pass
        if not alive:
            break
        time.sleep(0.1)
    return {"processes": stopped}


def restore_gpu1() -> list[dict]:
    script_dir = Path(__file__).resolve().parents[1] / "serve"
    server = script_dir / "server.py"
    results = Path(os.environ.get("RESULTS_DIR", str(Path.home() / "hw/results")))
    weights = results / "train/weights"
    train_config = Path(os.environ.get("TRAIN_CONFIG", str(results / "train/train-config.json")))
    model_spec = os.environ.get("MODEL", os.environ.get("MODEL_PATH", "best.pt"))
    model_path = str(weights / model_spec) if model_spec in ("best.pt", "baseline.pt") else model_spec
    if not Path(model_path).is_file():
        raise FileNotFoundError(f"Cannot restore GPU 1 workers: model not found: {model_path}")
    with train_config.open(encoding="utf-8") as f:
        cfg = json.load(f)
    conf = float(cfg["conf_threshold"])
    imgsz = os.environ.get("IMGSZ") or str(int(cfg.get("imgsz") or cfg.get("image_size") or 960))
    max_batch = os.environ.get("MAX_BATCH", "32")
    wait_ms = os.environ.get("BATCH_WAIT_MS", "5")
    logs = results / "serving"
    logs.mkdir(parents=True, exist_ok=True)
    PID_DIR.mkdir(parents=True, exist_ok=True)
    launched = []
    processes = []
    for port in GPU1_PORTS:
        env = os.environ.copy()
        env.update({"CUDA_VISIBLE_DEVICES": "1", "PORT": str(port), "MODEL_PATH": model_path,
                    "CONF_THRESHOLD": str(conf), "IMGSZ": imgsz, "MAX_BATCH": max_batch, "BATCH_WAIT_MS": wait_ms})
        log = (logs / f"worker_{port}.log").open("ab")
        proc = subprocess.Popen([sys.executable, str(server)], stdin=subprocess.DEVNULL,
                                stdout=log, stderr=subprocess.STDOUT, env=env,
                                start_new_session=True, close_fds=True)
        PID_DIR.joinpath(f"{port}.pid").write_text(f"{proc.pid}\n", encoding="ascii")
        launched.append({"port": port, "pid": proc.pid})
        processes.append(proc)
    # Give the workers time to start without sending probe requests around NGINX.
    time.sleep(2.0)
    failed = [item["port"] for item, proc in zip(launched, processes) if proc.poll() is not None]
    if failed:
        raise RuntimeError(f"GPU 1 workers exited during restart: {failed}")
    return launched


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--nonce", required=True)
    ap.add_argument("--tag", required=True)
    ap.add_argument("--manifest", default="/data/hidden_eval_p10/manifest.csv")
    ap.add_argument("--img-dir", default="/data/hidden_eval_p10")
    ap.add_argument("--out-dir", default=str(Path.home() / "hw/results/serving"))
    ap.add_argument("--summary", default=None, help="C3 summary.json (defaults to <out-dir>/summary.json)")
    ap.add_argument("--timeout", type=float, default=60.0)
    args = ap.parse_args()

    summary_path = Path(args.summary) if args.summary else Path(args.out_dir) / "summary.json"
    with summary_path.open(encoding="utf-8") as f:
        summary = json.load(f)
    capacity = int(summary["c3"]["capacity"])
    n_users = max(1, math.floor(capacity * 0.5))
    items = ordered_items(Path(args.manifest), Path(args.img_dir), args.nonce)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    t0_wall, t0_mono = time.time(), time.monotonic()
    end_mono = t0_mono + 90.0
    lock = threading.Lock()
    records: list[dict] = []

    def user_loop(user: int) -> None:
        j = 0
        while time.monotonic() < end_mono:
            item_id, payload = items[(user + j) % len(items)]
            j += 1
            start_mono, start_wall = time.monotonic(), time.time()
            status, request_id, upstream, error = 0, None, None, None
            try:
                req = urllib.request.Request(URL, data=payload, method="POST", headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {os.environ.get('AI_API_KEY', 'mock-dev-key')}",
                })
                with urllib.request.urlopen(req, timeout=args.timeout) as resp:
                    resp.read()
                    status = resp.status
                    request_id = resp.headers.get("X-Request-Id")
                    upstream = resp.headers.get("X-Upstream")
            except urllib.error.HTTPError as exc:
                status = exc.code
                error = f"HTTP {exc.code}"
                request_id = exc.headers.get("X-Request-Id") if exc.headers else None
                upstream = exc.headers.get("X-Upstream") if exc.headers else None
            except Exception as exc:
                error = type(exc).__name__
            end_wall = time.time()
            rec = {"user": user, "item_id": item_id, "t_start": iso(start_wall),
                   "t_end": iso(end_wall), "status": status, "request_id": request_id,
                   "x_upstream": upstream, "error": error,
                   "_start": start_mono - t0_mono, "_end": time.monotonic() - t0_mono}
            with lock:
                records.append(rec)

    threads = [threading.Thread(target=user_loop, args=(u,), daemon=True) for u in range(n_users)]
    for thread in threads:
        thread.start()
    stop_delay = max(0.0, t0_mono + 30.0 - time.monotonic())
    time.sleep(stop_delay)
    stop_wall = time.time()
    stopped = stop_gpu1()
    time.sleep(max(0.0, end_mono - time.monotonic()))
    for thread in threads:
        thread.join()
    recovery_started = time.time()
    try:  # the measurement is over; a failed restart must not lose the timeline and raw rows
        restarted = restore_gpu1()
    except Exception as exc:  # noqa: BLE001
        restarted = [{"error": f"{type(exc).__name__}: {exc}"}]
        print(f"WARN GPU 1 restart failed: {exc}", file=sys.stderr)

    # A request started before the stop but failed because it was in flight is charged to [30, 40).
    def interval(rec: dict) -> str:
        start = rec["_start"]
        failed = rec["status"] != 200 or rec["error"] is not None
        if start < 30 and failed and rec["_end"] >= (stop_wall - t0_wall):
            return "30_40"
        if start < 30:
            return "0_30"
        if start < 40:
            return "30_40"
        return "40_90"

    windows = {}
    for key, lo, hi in (("0_30", 0, 30), ("30_40", 30, 40), ("40_90", 40, 90)):
        group = [r for r in records if lo <= r["_start"] < hi]
        errors = sum(1 for r in records if interval(r) == key and
                     (r["status"] != 200 or r["error"] is not None))
        windows[key] = {"requests": len(group), "errors": errors}

    timeline = {
        "tag": args.tag, "nonce": args.nonce, "n_users": n_users,
        "duration_s": 90, "t0_utc": iso(t0_wall), "stop_utc": iso(stop_wall),
        "recovery_started_utc": iso(recovery_started), "restart_utc": iso(time.time()),
        "stopped_upstreams": [f"127.0.0.1:{port}" for port in GPU1_PORTS],
        "stopped_processes": stopped["processes"], "restarted_processes": restarted,
        "windows": windows, "pass": windows["40_90"]["errors"] == 0,
        "requests": [{k: v for k, v in r.items() if not k.startswith("_")} for r in records],
    }
    path = out_dir / "failover_timeline.json"
    path.write_text(json.dumps(timeline, indent=2) + "\n", encoding="utf-8")

    # hw_checker recomputes K10/K11 from loadgen_raw.jsonl: every failover request is one config=failover row.
    with (out_dir / "loadgen_raw.jsonl").open("a", encoding="utf-8") as f:
        for r in sorted(records, key=lambda x: x["_start"]):
            ok = r["status"] == 200 and r["error"] is None
            f.write(json.dumps({
                "tag": args.tag, "config": "failover", "n": n_users, "run": 1,
                "user": r["user"], "item_id": r["item_id"], "level_start": timeline["t0_utc"],
                "t_start": r["t_start"], "t_first": r["t_end"] if ok else None, "t_end": r["t_end"],
                "status": r["status"], "request_id": r["request_id"], "x_upstream": r["x_upstream"],
                "error": r["error"]}) + "\n")
    summary["failover"] = {"n_users": n_users, "errors_0_30": windows["0_30"]["errors"],
                           "errors_30_40": windows["30_40"]["errors"],
                           "errors_40_90": windows["40_90"]["errors"],
                           "pass": windows["40_90"]["errors"] == 0}
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {path}; errors [0,30)={windows['0_30']['errors']} "
          f"[30,40)={windows['30_40']['errors']} [40,90)={windows['40_90']['errors']}")


if __name__ == "__main__":
    main()
