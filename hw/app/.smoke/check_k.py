"""Offline K7/K8/K9 checks of the smoke outputs, written independently of the scripts under test."""
import csv, hashlib, json, sys
from datetime import datetime
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai"))
from common.status_rules import counts_from_boxes

R = Path("results")
log = {}
for line in (R / "serving/nginx_access.log").read_text().splitlines():
    f = line.split("|")
    assert len(f) == 9 and f[8] == "hw-24a-l278mu", line
    assert f[0] not in log, "duplicate request_id in log"
    log[f[0]] = f
def ts(s): return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
ids = [r["id"] for r in csv.DictReader(open("imgs/manifest.csv"))]
order = sorted(ids, key=lambda i: hashlib.sha256(f"l278muwx838i:{i}".encode()).hexdigest())
seen = set()
for name in ("baseline_predictions.jsonl", "predictions.jsonl"):
    rows = [json.loads(l) for l in (R / "quality" / name).read_text().splitlines()]
    assert [r["id"] for r in rows] == order, "not complete / not in ORDER"
    groups = {"81": 0, "82": 0}
    for r in rows:
        assert set(r) == {"tag", "id", "model", "request_id", "x_upstream", "t_send", "t_recv", "status", "raw", "answer", "error"}
        assert r["status"] == 200 and r["error"] is None, r
        assert len(r["request_id"]) == 32 and r["request_id"] in log and r["request_id"] not in seen
        seen.add(r["request_id"])
        f = log[r["request_id"]]
        assert f[2] == r["x_upstream"], (f[2], r["x_upstream"])                      # K7 upstream
        assert abs(ts(r["t_recv"]) - float(f[1])) <= 2.0                              # K7 time
        assert f[2].startswith("127.0.0.1:8") and f[2][-4:-2] in groups               # K8 ports
        groups[f[2][-4:-2]] += 1
        raw = r["raw"]
        assert raw["imgsz"] == 960 and raw["conf_threshold"] == 0.37
        assert all(b["conf"] >= 0.10 and b["cls"] in ("coca-cola", "fanta", "sprite") for b in raw["boxes"])
        assert counts_from_boxes(raw["boxes"], raw["conf_threshold"]) == r["answer"], r["id"]  # K9 recompute
        assert set(r["answer"]) == {"cola", "fanta", "sprite"}
    share = {g: c / len(rows) for g, c in groups.items()}
    assert min(share.values()) >= 0.20, share                                          # K8 ≥ 20 % per GPU group
    print(f"{name}: {len(rows)} rows · ORDER ok · request_id 1:1 in nginx log · x_upstream/time ok · answer==raw · GPU groups {share}")
