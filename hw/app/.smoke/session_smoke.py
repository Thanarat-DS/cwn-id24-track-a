"""Import ai/modal/session.py without contacting Modal and exercise its CPU-only helpers."""
import importlib.util, json, os, socket, sys, tempfile, threading, time, urllib.request
from pathlib import Path

real_socket = socket.socket
class NoNet(real_socket):  # any outbound connection during import = fail
    def connect(self, addr):
        raise RuntimeError(f"network used during import: {addr}")
socket.socket = NoNet
for k in ("MODAL_TOKEN_ID", "MODAL_TOKEN_SECRET"):
    os.environ.pop(k, None)
spec = importlib.util.spec_from_file_location("session", "ai/modal/session.py")
S = importlib.util.module_from_spec(spec); spec.loader.exec_module(S)
socket.socket = real_socket
print("import ok · app", S.app.name, "· gpu", S.GPU, "· phase file", S.PHASE_FILE, "· tag", S.TAG)
assert S.app.name == "hw-24a-l278mu" and S.GPU == "L4:2" and S.PHASE_FILE == "/root/hw/PHASE"
assert S.SEED == int(__import__("hashlib").sha256(S.NONCE.encode()).hexdigest()[:8], 16) == 1494100040
fn = S.run_session
print("function:", type(fn).__name__, "· timeout", S.SESSION_TIMEOUT_S)

# nginx confs: session prefers ai/serve/nginx_c1/c2.conf; generated fallback must match the shipped files
base = Path("ai/serve/nginx.conf").read_text()
for m in ("c1", "c2"):
    gen = S.single_upstream_conf(base, m)
    assert "127.0.0.1:8101" in gen and "820" not in gen and f"proxy_pass http://track_a_{m};" in gen
    shipped = Path(f"ai/serve/nginx_{m}.conf").read_text()
    assert "client_max_body_size 32m" in shipped and "hw-24a-l278mu'" in shipped
print("nginx conf helpers ok · args", S.nginx_args(base)[3:])

# status_rules via the session loader
R = S.load_status_rules()
assert R.status_agreement([None], [{"cola": 0, "fanta": 0, "sprite": 0}]) == 0.0

# /metrics contract with dashboard_server.mjs + POST auth / frame / advance
tmp = Path(tempfile.mkdtemp(prefix="sess-", dir=".smoke"))
S.TRAIN_DIR = tmp / "train"; S.QUALITY_DIR = tmp / "quality"; S.FRAMES_DIR = tmp / "frames"; S.SCRATCH = tmp / "scratch"
S.TRAIN_DIR.mkdir(); S.QUALITY_DIR.mkdir()
(S.TRAIN_DIR / "train-log.csv").write_text("tag,ts_utc,step,epoch,train_loss,lr,gpu_mem_mb\n" +
    "".join(f"hw-24a-l278mu,2026-12-18T00:00:{i:02d}Z,{i},1,{3 - i / 100},0.001,5000\n" for i in range(50)))
(S.TRAIN_DIR / "val-log.csv").write_text("tag,ts_utc,epoch,step,val_loss,val_metric\nhw-24a-l278mu,2026-12-18T00:01:00Z,1,49,2.5,0.41\n")
(S.QUALITY_DIR / "predictions.jsonl").write_text(
    json.dumps({"model": "trained", "status": 200, "error": None, "x_upstream": "127.0.0.1:8101"}) + "\n" +
    json.dumps({"model": "trained", "status": 0, "error": "timeout", "x_upstream": None}) + "\n")
phase_file = tmp / "PHASE"; phase_file.write_text("train\n")
S.PHASE_FILE = str(phase_file)
S.read_gpus = lambda: [{"index": 0, "util": 97.0, "mem_used": 9000.0, "mem_total": 23034.0, "temp": 61.0, "power": 70.1, "name": "NVIDIA L4"}]
S.METRICS_PORT = 19000
S.SESSION_LOG = tmp / "session.log"  # keep the smoke test inside app/.smoke
sess = S.Session("run-smoke", 1)
sess.hidden_total = 200
class FakeRec:  # recorder "running"
    def poll(self): return None
sess.recorder = FakeRec()
sess.metrics.start = lambda: None
sess.metrics.gpus = S.read_gpus()
sess.start_metrics_server()
time.sleep(0.3)
base_url = "http://127.0.0.1:19000"
m = json.load(urllib.request.urlopen(base_url + "/metrics"))
need = {"utc", "phase", "nonce", "tag", "evidence_sha", "gpus", "train_log", "val_log", "eval_progress"}
assert need <= set(m), need - set(m)
assert set(m["gpus"][0]) >= {"index", "util", "mem_used", "mem_total", "temp", "power", "name"}
assert m["phase"] == "train" and m["nonce"] == "l278muwx838i" and m["tag"] == "hw-24a-l278mu"
assert len(m["train_log"]) == 50 and m["val_log"][0]["val_metric"] == "0.41"
assert m["eval_progress"]["trained"] == {"done": 2, "errors": 1, "upstreams": {"127.0.0.1:8101": 1, "None": 1}}
assert m["eval_progress"]["total"] == 200 and set(m["eval_progress"]["baseline"]) == {"done", "errors", "upstreams"}
print("GET /metrics contract ok:", sorted(m))

def post(path, body=b"", token=None, ctype="image/jpeg"):
    req = urllib.request.Request(base_url + path, data=body, method="POST",
                                 headers={"Content-Type": ctype, **({"X-Control-Token": token} if token else {})})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.load(r)
    except urllib.error.HTTPError as e: return e.code, json.load(e)
jpeg = b"\xff\xd8\xff\xe0" + b"0" * 100 + b"\xff\xd9"
assert post("/frame?name=train_0001.jpg", jpeg)[0] == 401
assert post("/frame?name=train_0001.jpg", jpeg, "wrong")[0] == 401
st, js = post("/frame?name=train_0001.jpg", jpeg, sess.token); assert st == 200 and (S.FRAMES_DIR / "train_0001.jpg").read_bytes() == jpeg, js
assert post("/frame?name=train_0001.jpg", jpeg, sess.token)[0] == 409          # duplicate
assert post("/frame?name=eval_0001.jpg", jpeg, sess.token)[0] == 409           # phase mismatch (K15)
assert post("/frame?name=../x.jpg", jpeg, sess.token)[0] == 400                # bad name
assert post("/frame?name=train_0002.jpg", b"notjpeg", sess.token)[0] == 400    # not a JPEG
assert post("/advance", b"", sess.token)[0] == 409                             # nothing waiting
th = threading.Thread(target=sess.gates.wait, args=("c1", 30)); th.start(); time.sleep(0.2)
assert post("/advance?gate=c3", b"", sess.token)[0] == 409
st, js = post("/advance?gate=c1", b"", sess.token); th.join(5)
assert st == 200 and js["gate"] == "c1" and sess.gates.released == ["c1"] and not th.is_alive()
print("POST /frame · /advance · X-Control-Token ok")
