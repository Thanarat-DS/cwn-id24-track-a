import json
from datetime import datetime, timezone
def ts(s): return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
tl = json.load(open("results/serving/failover_timeline.json"))
sm = json.load(open("results/serving/summary.json"))
rows = [r for r in map(json.loads, open("results/serving/loadgen_raw.jsonl")) if r["config"] == "failover"]
assert {"tag", "t0_utc", "stop_utc", "restart_utc", "stopped_upstreams", "n_users"} <= set(tl)
t0, stop = ts(tl["t0_utc"]), ts(tl["stop_utc"])
assert len(rows) == len(tl["requests"]) and all(r["n"] == tl["n_users"] for r in rows)
err = lambda r: r["status"] != 200 or r["error"] is not None
w = {"0_30": 0, "30_40": 0, "40_90": 0}
for r in rows:
    s = ts(r["t_start"]) - t0
    key = "30_40" if (s < 30 and err(r) and ts(r["t_end"]) >= stop) else "0_30" if s < 30 else "30_40" if s < 40 else "40_90"
    w[key] += err(r)
f = sm["failover"]
assert (f["errors_0_30"], f["errors_30_40"], f["errors_40_90"]) == (w["0_30"], w["30_40"], w["40_90"]) and f["pass"] == (w["40_90"] == 0)
log = {l.split("|")[0]: l.split("|") for l in open("results/serving/nginx_access.log").read().splitlines()}
miss = [r for r in rows if r["request_id"] not in log or log[r["request_id"]][2] != r["x_upstream"]]
assert not miss, miss[:2]
late = max(abs(ts(r["t_end"]) - float(log[r["request_id"]][1])) for r in rows)
errlines = [l for l in open("results/serving/nginx_error.log") if "connect() failed" in l and ":82" in l]
first = datetime.strptime(errlines[0][:19], "%Y/%m/%d %H:%M:%S").replace(tzinfo=timezone.utc).timestamp()
print(f"failover: stop at s={stop - t0:.2f} · n_users={tl['n_users']} · rows={len(rows)} · errors {w} · pass={f['pass']}")
print(f"K7: all {len(rows)} failover request_ids in nginx_access.log with same upstream · max |t_end-msec|={late:.3f}s")
print(f"K11: first GPU-1 connect() failed in nginx_error.log {first - stop:+.1f}s after stop_utc (need ≤ 10 s)")
assert -1 <= first - stop <= 10
