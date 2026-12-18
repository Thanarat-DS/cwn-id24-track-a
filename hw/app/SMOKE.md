# SMOKE · B11 · รวมระบบและทดสอบ static/CPU · `hw-24a-l278mu`

run `coolercheck-20261218-212605` · ทดสอบเมื่อ 2026-12-18 (UTC+7) บนเครื่องสร้าง (WSL2 · Python 3.12.3 · Node 22.23.3 · modal 1.7.1 · docker `nginx:1.27-alpine`)

**ไม่ได้รัน GPU หรือ Modal จริง** ไม่มีการสั่ง `modal run` / `deploy` / `serve` เครื่องนี้ไม่มี torch และ ultralytics การทดสอบทั้งหมดเป็นแบบ static หรือ CPU · ตัวที่เกี่ยวกับโมเดลใช้ `ultralytics` ปลอมใน `.smoke/fake/`
ไม่ได้แก้ `/workspace/t0_kit/recorder.py` (sha256 ยังเป็น `954d3c36115e00a9f0d90f5f1024283e3d6addc6126e3ac0ead50517545d4f3a`) · ไม่ได้เปิดภาพใน hidden_eval · make_split อ่านเฉพาะ `manifest.csv` (id,sha256)

## ผลตามเกณฑ์เสร็จ

| เกณฑ์ | คำสั่ง (รันจาก `app/`) | ผล |
|---|---|---|
| py_compile ทุกไฟล์ใน `ai/` (12 ไฟล์) | `for f in $(find ai -name '*.py'); do python3 -m py_compile $f; done` | ✅ ผ่านครบ 12 ไฟล์ · `bash -n ai/serve/launch_2gpu.sh` ✅ |
| unittest status_rules | `python3 -m unittest discover -s ai/common -p 'test_*.py' -v` | ✅ 10 tests OK: ตารางค่าขอบ TC-R1/R2/R3/R4/PRI/MOCK · ตัวอย่างคำนวณมือ §6 = 50.0 · `null` นับเป็นไม่ตรงเสมอ · นับกรอบจากชื่อคลาสหรือเลขคลาส · label YOLO |
| node --check dashboard | `node --check dashboard/*.mjs mock-ai/server.js` | ✅ `dashboard_server.mjs` · `capture_timelapse.mjs` · `record_modal_backcheck.mjs` · `record_vast_backcheck.mjs` · `mock-ai/server.js` |
| nginx -t ทุก conf | `docker run --rm -v $PWD/<conf>:/etc/nginx/t.conf:ro nginx:1.27-alpine sh -c 'mkdir -p /root/hw/results/serving; nginx -t -c /etc/nginx/t.conf'` | ✅ `ai/serve/nginx.conf` · `nginx_c1.conf` · `nginx_c2.conf` · `nginx/nginx.conf` (โหมดจำลอง ใช้ `--add-host mock-ai-0/1:127.0.0.1`) |
| make_split กับ dataset จริง + K6 | `python3 ai/train/make_split.py --dataset /workspace/datasets/soda-bottles-4 --hidden-manifest /workspace/t0_kit/p10/hidden_eval/manifest.csv --out <tmp>` | ✅ train 1547 · val 486 · ตรงกับ hidden 0/200 · ตรงกับ Test 0 · train∩val 0 · id ไม่ซ้ำ 2033 · ค่าเฉลี่ย 27.6 / 19.2 ขวดต่อภาพ ตรงกับโจทย์ §2 · ตรวจซ้ำด้วยสคริปต์อิสระก็ได้ 0 · **กรณีลบ:** ใส่ sha256 ของภาพ val ลงใน manifest ปลอม → exit 1 `FAIL K6` ✅ |
| import `ai/modal/session.py` โดยไม่เรียก Modal | `python3 .smoke/session_smoke.py` (บล็อก socket ระหว่าง import) | ✅ app `hw-24a-l278mu` · `gpu="L4:2"` · timeout 6 ชม. · SEED 1494100040 ตรงสูตร · phase file `/root/hw/PHASE` |
| ไม่มี secret ในไฟล์ | `grep -rnIE '(ghp_\|github_pat_\|gho_\|sk-…\|AKIA…\|xox[bp]-\|PRIVATE KEY\|rf_…)' .` และ `grep` หาค่า `token/secret/password/api_key = "…"` | ✅ ไม่พบ · พบเฉพาะค่าของโหมดจำลองที่ README ประกาศไว้: `Hw-test-pass` (README บรรทัด 764) และ `mock-dev-key` / `hw-test-key` ใน `.env.example` · `GH_EVIDENCE_TOKEN` อ่านจาก env (Modal Secret `gh-evidence`) เท่านั้น |
| ไม่ได้รัน GPU/Modal จริง | — | ✅ |

## ทดสอบเพิ่ม: เส้นทาง serving แบบ CPU (worker จริงหลัง NGINX จริง)

`server.py` ตัวจริง 8 worker ใช้ fastapi/uvicorn ใน venv ชั่วคราวและ `ultralytics` ปลอม เปิดด้วย `launch_2gpu.sh c3` อยู่หลัง `nginx:1.27-alpine` (`--network host`) ที่ใช้ `ai/serve/nginx.conf` · ภาพเป็นภาพสังเคราะห์ 24 ภาพจาก `.smoke/make_fixtures.py` ไม่ใช่ hidden_eval

| ส่วน | สคริปต์ | ผล |
|---|---|---|
| C2 `run_eval.py` baseline + trained (concurrency 4) | `.smoke/check_k.py` | ✅ ครบตาม ORDER · schema 11 ช่อง · `request_id` พบใน `nginx_access.log` แบบ 1:1 · `x_upstream` = `$upstream_addr` · \|t_recv − $msec\| ≤ 2 s (K7) · พอร์ต 81xx/82xx ได้กลุ่มละ ≥ 20% (K8) · `answer` คำนวณซ้ำจาก `raw.boxes` ได้ตรง · คีย์ `cola/fanta/sprite` (K9) |
| C3 `run_loadgen.py` (`run_level` + `summarize_level` · ย่อเป็น warm-up 2 s + วัด 6 s · N = 1, 2, 4, 8) | `.smoke/loadgen_short.py` | ✅ requests และ error เท่ากับค่าที่คำนวณซ้ำจาก `loadgen_raw.jsonl` · p95 และ throughput ต่างไม่เกิน 1% (K10) |
| C4 `run_failover.py` ตัวจริง 90 s (หยุด worker 82xx ที่วินาทีที่ 30) | `.smoke/check_failover.py` | ✅ หลังแก้ (ดูข้อ 1 ด้านล่าง): error ในช่วง [0,30) / [30,40) / [40,90) = 0 / 0 / 0 → pass · มีแถว `config=failover` 10,115 แถว พบใน access log ทุกแถว · `summary.failover` ตรงกับค่าคำนวณซ้ำ · `nginx_error.log` มี `connect() failed` ของ 82xx ที่ −0.1 s จาก `stop_utc` (K11) |
| สัญญา metrics server :9000 ↔ dashboard | `.smoke/session_smoke.py` | ✅ `GET /metrics` มี `utc, phase, nonce, tag, evidence_sha, gpus[{index,util,mem_used,mem_total,temp,power,name}], train_log, val_log, eval_progress{baseline,trained,total}` · POST ที่ไม่มี token หรือ token ผิดได้ 401 · `/frame` ได้ 200 ไฟล์ถูกบันทึก · ชื่อซ้ำ / phase ไม่ตรง ได้ 409 · ชื่อผิดหรือไม่ใช่ JPEG ได้ 400 · `/advance?gate=` ปล่อยได้เฉพาะ gate ที่กำลังรอ |

## สิ่งที่แก้เพื่อให้ทุกส่วนเข้ากัน

1. **`ai/serve/nginx.conf` · `nginx_c1.conf` · `nginx_c2.conf`**: ใน smoke ครั้งแรก failover ไม่ผ่าน (error ช่วง [40,90) = 67) เพราะใช้ `proxy_next_upstream_tries 2` และ worker ของ NGINX แต่ละตัวเก็บสถานะ fail แยกกัน เมื่อ `fail_timeout` หมด คำขอจึงลองโดนพอร์ต 82xx ที่ตายแล้วทั้ง 2 ครั้ง · แก้เป็น `proxy_next_upstream_tries 0` + `proxy_next_upstream_timeout 60s` + `zone <upstream> 64k` แล้วรันใหม่ได้ error 0 · ปรับ `client_max_body_size` จาก 15m เป็น **32m** ตาม README · สร้าง `nginx_c1.conf` และ `nginx_c2.conf` ไว้เป็นไฟล์ (upstream เดียวคือ `127.0.0.1:8101`) ซึ่ง session.py จะเลือกใช้ไฟล์นี้ก่อน
2. **`ai/serve/server.py`**: `answer` เปลี่ยนเป็นคีย์ `cola/fanta/sprite` (เดิมเป็น `coca-cola` เสี่ยง K9 และเว็บอ่านไม่ได้) · `raw.boxes[].cls` ยังเป็นชื่อดิบ · ค่าเริ่มต้น `IMGSZ` เป็น 960 · ใส่ `iou=0.7` ชัดเจน · JSON หรือภาพเสียตอบ 400
3. **`ai/serve/launch_2gpu.sh`** และ **`run_failover.py`**: ส่ง `IMGSZ` จาก `train-config.json` ให้ worker (รวม worker ที่เปิดกลับหลัง failover)
4. **`ai/common/status_rules.py`**: `status_agreement` นับ `null` เป็นไม่ตรงเสมอ (โจทย์ §6) · `counts_from_boxes` รับชื่อคลาส (`coca-cola`…) ได้ผ่าน `brand_of()` · เพิ่ม `ai/common/test_status_rules.py`
5. **`ai/train/make_split.py`** (ใหม่): `--dataset --hidden-manifest --out [--check]` ตามที่ session.py เรียก · ตรวจ K6 กับ hidden และ test (ถ้ามี) · เขียน `split.json`, `data.yaml` (ไม่มี `test`) และ `DATA-CARD.md`
6. **`ai/eval/run_eval.py`**: คำตอบที่ HTTP 200 แต่แปลงไม่ได้ (ไม่มี `raw.boxes` หรือ `answer` ไม่ใช่ int 0–999 ครบ 3 คีย์) บันทึก `answer=null` พร้อม `error` (README ข้อ 5)
7. **`ai/loadgen/run_failover.py`**: เขียนแถว `config=failover` ลง `loadgen_raw.jsonl` และ `summary.failover` เอง · ใช้ชื่อ `restart_utc` ตาม README · ถ้าเปิด GPU 1 กลับไม่สำเร็จจะไม่ทำให้ timeline หาย (เดิมเป็น exception ก่อนเขียนไฟล์) · `bridge_failover` ใน session.py จึงข้ามไปเองตามเงื่อนไขเดิม
8. **`ai/modal/common.py`**: `PHASE_FILE=/root/hw/PHASE` ตาม README (ทุกส่วนอ้างค่านี้ค่าเดียว) · ตรึง `ultralytics==8.3.253` ตาม B04
9. **`ai/modal/session.py`**: `gpus[]` ใน `/metrics` มี `name` (dashboard แสดง `g.name`)
10. **`dashboard/capture_timelapse.mjs`** (เขียนใหม่สำหรับ Modal): ถ่ายหน้า Apps ของ Modal (ข้อความ email/balance/token ถูกเบลอ) ให้แผง 1 · ถ่าย dashboard แล้ว `POST ${METRICS_URL}/frame?name=<phase>_NNNN.jpg` พร้อม `X-Control-Token` · ส่งเฉพาะตอนที่ phase ใน `/metrics` ตรงกับ `PHASE` · ถ้าชื่อซ้ำจะเลื่อนเลข · ไม่มี scp แล้ว
11. **`dashboard/record_modal_backcheck.mjs`** (ใหม่): วิดีโอ ≤ 60 s ของหน้า Usage และ Apps ของ Modal พร้อมนาฬิกา UTC และ nonce → `modal_backcheck.mp4` · มี `--help`
12. **`RUNBOOK-MODAL.md`**: path ของ `modal volume put` แก้เป็น `/workspace/t0_kit/p10/hidden_eval → /hidden_eval_p10` (เดิมชี้ `/workspace/datasets/hidden_eval_p10` ซึ่งไม่มีอยู่จริง) และอัปโหลดเฉพาะ `recorder.py` · ขั้น timelapse และ backcheck ใช้สคริปต์ใหม่ · ตารางเทียบหลักฐานเพิ่มแถว `~/hw/PHASE`

## สิ่งที่ยังไม่ได้ทดสอบ / ความเสี่ยงที่เหลือ

- ยังไม่ได้รัน `train_yolo.py`, `val_eval.py run`, ultralytics จริง, recorder บน Modal และ `modal.forward` (ต้องใช้ GPU/Modal) · ส่วน `run_loadgen.py` ทดสอบด้วยช่วงเวลาที่ย่อลง ยังไม่ได้รันครบ 12 ขั้นแบบ 70 s
- `capture_timelapse.mjs` และ `record_modal_backcheck.mjs` ผ่านแค่ `node --check` ยังไม่ได้เปิด Playwright กับหน้าเว็บ Modal จริง · URL ของหน้า Usage ตั้งค่าได้ด้วย `MODAL_USAGE_URL`
- K15: phase `eval` มี 2 ช่วง (M3 → `serve` → C2) ช่วง `serve` จึงไม่มีเฟรม และเฟรม eval ไม่ได้ห่างกัน 20 s ตลอดช่วง
- `status_rules.status_agreement` ใช้ `round()` ของ Python · `val_eval.py` ใช้การปัดครึ่งขึ้นของตัวเอง (ค่าใน COMPARE.md มาจาก val_eval)
- `val_predictions.jsonl` (M3) รันตรงบน GPU 0 (`x_upstream="direct:cuda:0"`) ไม่ผ่าน NGINX ซึ่งทำได้เพราะ K7 ไม่ตรวจไฟล์นี้

## ไฟล์ smoke (`app/.smoke/` · ไม่มีภาพ hidden และไม่มี secret)

`make_fixtures.py` (ภาพสังเคราะห์ + config ปลอม) · `fake/ultralytics/` · `session_smoke.py` · `check_k.py` · `loadgen_short.py` · `check_failover.py` · รันซ้ำได้ด้วย venv ที่มี `fastapi uvicorn pillow`: `PATH=<venv>/bin:$PATH PYTHONPATH=.smoke/fake RESULTS_DIR=.smoke/results PID_DIR=.smoke/pids MODEL=best.pt bash ai/serve/launch_2gpu.sh c3` แล้วเปิด NGINX ใน docker ที่ mount `results/serving` ไปที่ `/root/hw/results/serving`
