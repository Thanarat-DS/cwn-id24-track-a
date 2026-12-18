#!/usr/bin/env python3
"""
Track A: Closed-loop Load Generator & Failover Tester (hw_checker K7, K8, K10, K11 compliant).
- Levels: [1, 2, 4, 8, 16, 32, 48, 64, 96, 128, 192, 256]
- Warm-up 10s + Measure 60s per level; stops after 2 consecutive SLO failures.
- Exact nearest-rank p95 calculation matching README.md.
- Supports --mode load (c1/c2/c3) and --mode failover (90s, stops GPU 1 at t=30s).
"""
import argparse
import base64
import csv
import hashlib
import json
import math
import os
import subprocess
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

LEVELS_A = [1, 2, 4, 8, 16, 32, 48, 64, 96, 128, 192, 256]


def utc_from_ts(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def parse_utc(value: str) -> float:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def nearest_rank(xs: list[float], q: float) -> float:
    if not xs:
        return 0.0
    s = sorted(xs)
    idx = max(0, min(len(s) - 1, math.ceil(q * len(s)) - 1))
    return s[idx]


def compute_order(nonce: str, ids: list[str]) -> list[str]:
    return sorted(ids, key=lambda i: hashlib.sha256(f"{nonce}:{i}".encode()).hexdigest())


def load_images(manifest_path: str, img_dir: str, nonce: str) -> list[tuple[str, bytes]]:
    with open(manifest_path) as f:
        ids = [r["id"] for r in csv.DictReader(f)]
    ordered = compute_order(nonce, ids)
    items = []
    for item_id in ordered:
        for ext in ["", ".jpg", ".jpeg", ".png"]:
            p = os.path.join(img_dir, item_id + ext)
            if os.path.isfile(p):
                b64 = base64.b64encode(open(p, "rb").read()).decode()
                payload = json.dumps({"item_id": item_id, "filename": os.path.basename(p), "image_b64": b64}).encode()
                items.append((item_id, payload))
                break
    return items


def run_level(config: str, n: int, run_idx: int, duration_s: float, warmup_s: float,
              items: list[tuple[str, bytes]], url: str, api_key: str, tag: str, out_path: str) -> list[dict]:
    level_start_ts = time.time()
    level_start_iso = utc_from_ts(level_start_ts)
    end_ts = level_start_ts + warmup_s + duration_s
    lock = threading.Lock()
    records = []

    def worker(u: int):
        j = 0
        while time.time() < end_ts:
            item_id, payload = items[(u + j) % len(items)]
            j += 1
            t0 = time.time()
            req_id = None
            up = None
            status = 0
            err = None
            try:
                req = urllib.request.Request(
                    url, data=payload,
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
                )
                with urllib.request.urlopen(req, timeout=60) as resp:
                    _ = resp.read()
                    status = resp.status
                    req_id = resp.headers.get("X-Request-Id")
                    up = resp.headers.get("X-Upstream")
            except urllib.error.HTTPError as e:
                status = e.code
                err = f"HTTP {e.code}"
                if e.headers:
                    req_id = e.headers.get("X-Request-Id")
                    up = e.headers.get("X-Upstream")
            except Exception as e:
                err = str(e)
            t1 = time.time()
            rec = {
                "tag": tag, "config": config, "n": n, "run": run_idx,
                "user": u, "item_id": item_id, "level_start": level_start_iso,
                "t_start": utc_from_ts(t0), "t_first": utc_from_ts(t1) if status == 200 else None,
                "t_end": utc_from_ts(t1), "status": status,
                "request_id": req_id, "x_upstream": up, "error": err,
                # Millisecond values as written above, so a recomputation from raw matches (K10).
                "_t0": parse_utc(utc_from_ts(t0)), "_t1": parse_utc(utc_from_ts(t1)),
            }
            with lock:
                records.append(rec)

    threads = [threading.Thread(target=worker, args=(u,), daemon=True) for u in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    with open(out_path, "a") as f:
        for r in records:
            clean = {k: v for k, v in r.items() if not k.startswith("_")}
            f.write(json.dumps(clean) + "\n")
    return records


def summarize_level(records: list[dict], level_start_ts: float, warmup_s: float, duration_s: float, p95_slo_ms: float) -> dict:
    if records:
        level_start_ts = parse_utc(records[0]["level_start"])
    w0 = level_start_ts + warmup_s
    w1 = w0 + duration_s
    counted = [r for r in records if w0 <= r["_t0"] < w1]
    errs = [r for r in counted if r["status"] != 200 or r["error"]]
    ok = [r for r in counted if r["status"] == 200 and not r["error"]]
    lats = [(r["_t1"] - r["_t0"]) * 1000.0 for r in ok]
    err_pct = (len(errs) / len(counted) * 100.0) if counted else 100.0
    p95 = nearest_rank(lats, 0.95)
    passed = (len(ok) > 0) and (p95 <= p95_slo_ms) and (err_pct < 1.0)
    return {
        "requests": len(counted),
        "error_rate_pct": round(err_pct, 4),
        "p95_ms": round(p95, 2),
        "throughput_rps": round(len(ok) / duration_s, 3),
        "pass": passed,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", required=True, choices=["c1", "c2", "c3", "failover"])
    ap.add_argument("--nonce", required=True)
    ap.add_argument("--tag", required=True)
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--img-dir", required=True)
    ap.add_argument("--out-dir", default=os.path.expanduser("~/hw/results/serving"))
    ap.add_argument("--url", default="http://127.0.0.1:8080/v1/detect")
    ap.add_argument("--api-key", default=os.environ.get("AI_API_KEY", "mock-dev-key"))
    ap.add_argument("--slo-p95-ms", type=float, default=500.0)
    ap.add_argument("--failover-n", type=int, default=8)
    args = ap.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    raw_path = os.path.join(args.out_dir, "loadgen_raw.jsonl")
    sum_path = os.path.join(args.out_dir, "summary.json")
    summary = json.load(open(sum_path)) if os.path.isfile(sum_path) else {"slo": {"p95_ms": args.slo_p95_ms, "error_rate_pct": 1.0}}

    items = load_images(args.manifest, args.img_dir, args.nonce)

    if args.mode in ("c1", "c2", "c3"):
        levels_out = []
        consec_fail = 0
        cap = 0
        for n in LEVELS_A:
            t_lvl = time.time()
            recs = run_level(args.mode, n, 1, 60.0, 10.0, items, args.url, args.api_key, args.tag, raw_path)
            st = summarize_level(recs, t_lvl, 10.0, 60.0, args.slo_p95_ms)
            st.update({"n": n, "run": 1})
            levels_out.append(st)
            print(f"[{args.mode}] N={n} -> p95={st['p95_ms']}ms err={st['error_rate_pct']}% rps={st['throughput_rps']} pass={st['pass']}", flush=True)
            if st["pass"]:
                cap = n
                consec_fail = 0
            else:
                consec_fail += 1
                if consec_fail >= 2:
                    break
        summary[args.mode] = {"capacity": cap, "levels": levels_out}
    else:
        # Failover: 90s total, kill GPU 1 (82xx) at t=30s
        t0 = time.time()
        stop_ts_holder = {}

        def killer():
            time.sleep(30.0)
            stop_ts_holder["stop"] = time.time()
            subprocess.run(["bash", "-c", "pkill -f 'PORT=820' || fuser -k 8201/tcp 8202/tcp 8203/tcp 8204/tcp || true"])

        threading.Thread(target=killer, daemon=True).start()
        recs = run_level("failover", args.failover_n, 1, 90.0, 0.0, items, args.url, args.api_key, args.tag, raw_path)
        stop_ts = stop_ts_holder.get("stop", t0 + 30.0)
        e0 = sum(1 for r in recs if t0 <= r["_t0"] < t0 + 30 and (r["status"] != 200 or r["error"]))
        e1 = sum(1 for r in recs if t0 + 30 <= r["_t0"] < t0 + 40 and (r["status"] != 200 or r["error"]))
        e2 = sum(1 for r in recs if t0 + 40 <= r["_t0"] < t0 + 90 and (r["status"] != 200 or r["error"]))
        summary["failover"] = {
            "n_users": args.failover_n,
            "errors_0_30": e0, "errors_30_40": e1, "errors_40_90": e2,
            "pass": e2 == 0,
        }
        timeline = {
            "tag": args.tag,
            "t0_utc": utc_from_ts(t0),
            "stop_utc": utc_from_ts(stop_ts),
            "restart_utc": utc_from_ts(time.time()),
            "stopped_upstreams": ["127.0.0.1:8201", "127.0.0.1:8202", "127.0.0.1:8203", "127.0.0.1:8204"],
            "n_users": args.failover_n,
        }
        json.dump(timeline, open(os.path.join(args.out_dir, "failover_timeline.json"), "w"), indent=2)

    json.dump(summary, open(sum_path, "w"), indent=2)
    print(f"Updated {sum_path}")


if __name__ == "__main__":
    main()
