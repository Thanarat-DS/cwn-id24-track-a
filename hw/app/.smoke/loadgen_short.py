"""Short-level run of ai/loadgen/run_loadgen.py (warm-up 2 s + 6 s instead of 10 + 60) and an independent K10 recompute."""
import importlib.util, json, math, sys, time
from datetime import datetime
from pathlib import Path
spec = importlib.util.spec_from_file_location("lg", "../ai/loadgen/run_loadgen.py")
lg = importlib.util.module_from_spec(spec); spec.loader.exec_module(lg)
W, D = 2.0, 6.0
items = lg.load_images("imgs/manifest.csv", "imgs", "l278muwx838i")
raw = "results/serving/loadgen_raw.jsonl"
summary = {"slo": {"p95_ms": 1000, "error_rate_pct": 1.0}}
for cfg in ("c3",):
    levels, cap = [], 0
    for n in (1, 2, 4, 8):
        t = time.time()
        recs = lg.run_level(cfg, n, 1, D, W, items, "http://127.0.0.1:8080/v1/detect", "x", "hw-24a-l278mu", raw)
        st = lg.summarize_level(recs, t, W, D, 1000); st.update(n=n, run=1); levels.append(st)
        cap = n if st["pass"] else cap
    summary[cfg] = {"capacity": cap, "levels": levels}
json.dump(summary, open("results/serving/summary.json", "w"), indent=2)

def ts(s): return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
rows = [json.loads(l) for l in open(raw)]
for lv in summary["c3"]["levels"]:
    rs = [r for r in rows if r["config"] == "c3" and r["n"] == lv["n"] and r["run"] == 1]
    w0 = ts(rs[0]["level_start"]) + W
    counted = [r for r in rs if w0 <= ts(r["t_start"]) < w0 + D]
    ok = [r for r in counted if r["status"] == 200 and r["error"] is None]
    xs = sorted((ts(r["t_end"]) - ts(r["t_start"])) * 1000 for r in ok)
    p95 = xs[math.ceil(0.95 * len(xs)) - 1]
    err = (len(counted) - len(ok)) / len(counted) * 100
    thr = len(ok) / D
    assert lv["requests"] == len(counted) and abs(lv["error_rate_pct"] - err) < 1e-6, (lv, len(counted), err)
    assert abs(lv["p95_ms"] - p95) <= 0.01 * p95 + 1.0 and abs(lv["throughput_rps"] - thr) <= 0.01 * thr, (lv, p95, thr)
    print(f"K10 c3 N={lv['n']}: requests={len(counted)} p95 {lv['p95_ms']} vs recomputed {p95:.1f} ms · rps {lv['throughput_rps']} vs {thr:.3f} · err {err}% · pass={lv['pass']}")
print("capacity c3 =", summary["c3"]["capacity"])
