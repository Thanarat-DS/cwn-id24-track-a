# CoolerCheck Track A — Modal runbook

สำหรับผู้รันจริงของ `hw-24a-l278mu` (ผู้สอบ `24a`, nonce `l278muwx838i`, seed `1494100040`) ใช้ Modal app `hw-24a-l278mu` และ GPU `L4:2` ใน session เดียว ขั้นตอนนี้เช่า GPU จริงและทำให้เกิดค่าใช้จ่าย ใช้บัญชี Modal ที่ผู้สอนอนุมัติแล้ว

## 1. เตรียมเครื่องและ Modal

ทำจากโฟลเดอร์ `app/` ของ checkout `cwn-id24-track-a` ที่มีชุดข้อมูลและ `t0_kit` อยู่บนเครื่อง:

```bash
cd /path/to/cwn-id24-track-a/hw/app
python3 -m pip install modal
npm --prefix dashboard install && (cd dashboard && npx playwright install chromium)     # ใช้กับทุกสคริปต์ใน dashboard/ (GIF ต้องมี ffmpeg และ gifsicle ด้วย)
modal setup
modal app list
```

`modal setup` ผูก CLI กับ workspace ของผู้รัน (สถานะล็อกอินเก็บโดย Modal CLI ไม่ใส่ใน repo) เปิด Dashboard ของ Modal ใน workspace เดียวกันไว้ด้วย; แท็บ Apps ใช้แทนหน้า Instances

สร้าง Secret โดยให้ CLI รับค่าจาก prompt ของ shell เพื่อไม่ฝังค่าไว้ในคำสั่งที่เก็บใน shell history:

```bash
read -rsp 'GitHub token for evidence-live: ' GH_EVIDENCE_TOKEN; echo
modal secret create gh-evidence GH_EVIDENCE_TOKEN="$GH_EVIDENCE_TOKEN"
unset GH_EVIDENCE_TOKEN
modal secret list
```

Token ต้องมีสิทธิ์ push ไปยัง branch `evidence-live` ของ repo ที่ session ใช้ ตรวจว่าชื่อ Secret คือ `gh-evidence` และ key คือ `GH_EVIDENCE_TOKEN`; อย่าเขียนค่าลงไฟล์หรือ commit

สร้าง volume และอัปโหลดข้อมูลที่อนุญาตเท่านั้น (ไฟล์ hidden ใช้ runtime ภายใน Modal; ห้ามดาวน์โหลดหรือเปิดดูภาพ):

```bash
modal volume create hw-data
modal volume put hw-data /workspace/datasets/soda-bottles-4 /soda-bottles-4
modal volume put hw-data /workspace/t0_kit/p10/hidden_eval /hidden_eval_p10   # manifest.csv + ภาพ อยู่ใน Modal เท่านั้น
modal volume put hw-data /workspace/t0_kit/recorder.py /t0_kit/recorder.py
modal volume ls hw-data
```

ตรวจว่ามี `manifest.csv` ที่มีเฉพาะ `id,sha256` ใน hidden directory ก่อนเริ่ม; ห้ามคัดลอกภาพ hidden ออกจาก volume หรือแสดงภาพเหล่านั้นบนเครื่องผู้รัน. `hw-results` ถูกสร้างโดย session เองและใช้เก็บสำเนาผล

Playwright storage state ของ modal.com สำหรับแผงหน้า Apps และวิดีโอ backcheck: ล็อกอินเองหนึ่งครั้งบนเครื่องที่มีหน้าจอ (ใน container ไม่มี) แล้วปิดหน้าต่างเพื่อบันทึก จากนั้นคัดลอกไฟล์ไปไว้ที่ `/workspace/secrets/modal_state.json` ซึ่งอยู่นอก repo (หรือกำหนด `MODAL_STATE`) ห้าม commit และห้ามคัดลอกขึ้น Modal:

```bash
npx -y playwright codegen --channel=msedge --save-storage=modal_state.json https://modal.com/login   # รันนอก repo
```

## 2. เริ่ม session หนึ่งครั้ง

รันจาก `app/`; อย่าสั่ง `modal deploy` หรือ `modal serve`:

```bash
modal run --detach ai/modal/session.py --gate-timeout-min 60
```

คำสั่งจะพิมพ์ `app_id` และ `run_id` ฝั่ง local. รอ function เริ่ม แล้วเปิด log ตาม app id:

```bash
modal app logs <APP_ID>
```

คัดลอกค่า `METRICS_URL`, `AI_BASE_URL` และ `CONTROL TOKEN` ที่ session พิมพ์ไว้ไปยัง terminal ที่ใช้ระหว่างรันเท่านั้น (อย่าบันทึก token ลงไฟล์/ภาพ/หลักฐาน). ทุก POST ต้องมี `X-Control-Token`. ตรวจสถานะด้วย:

```bash
curl "$METRICS_URL/metrics"
```

## 3. Dashboard, หลักฐานภาพ และ C1

เปิด dashboard บนเครื่องผู้รัน โดย `METRICS_URL` เป็น URL tunnel :9000 จาก log:

```bash
NONCE=l278muwx838i TAG=hw-24a-l278mu METRICS_URL="$METRICS_URL" \
  node dashboard/dashboard_server.mjs
```

เปิด `http://127.0.0.1:3499` และ Apps ใน Modal Dashboard แยกอีกแท็บ. จับ timelapse ทุก 20 วินาทีด้วย `dashboard/capture_timelapse.mjs` (ภาพ dashboard 1280×720 · เก็บภาพหน้า Apps ของ Modal ให้แผง 1) ซึ่ง POST แต่ละเฟรมเข้า session ทันที และส่งเฉพาะตอนที่ `GET /metrics` บอก phase ตรงกับ `PHASE`. `storageState` ของ Modal เก็บนอก repo ที่ `/workspace/secrets/modal_state.json` (หรือกำหนด `MODAL_STATE`; วิธีสร้างอยู่ท้ายหัวข้อ 1):

```bash
PHASE=train METRICS_URL="$METRICS_URL" CONTROL_TOKEN="$CONTROL_TOKEN" STOP_WHEN_PHASE_ENDS=1 \
  node dashboard/capture_timelapse.mjs
# ช่วง eval (M3 แล้วต่อด้วย C2): PHASE=eval … และใส่ START_INDEX=<เลขถัดไป> ถ้าเริ่มสคริปต์ใหม่
```

ถ้าต้องส่งเฟรมเองด้วย curl ให้ใช้รูปแบบเดียวกับที่สคริปต์ใช้:

```bash
curl -fsS -X POST -H "X-Control-Token: $CONTROL_TOKEN" \
  -H 'Content-Type: image/jpeg' --data-binary @./train_0001.jpg \
  "$METRICS_URL/frame?name=train_0001.jpg"
```

ระหว่าง `train`/`eval` ใช้ชื่อ `train_NNNN.jpg`/`eval_NNNN.jpg` ตาม phase ปัจจุบัน; session ปฏิเสธชื่อซ้ำ, phase ไม่ตรง และภาพที่ไม่ใช่ JPEG. เก็บสำเนาเฟรมใน `.evidence_tools/` ที่ gitignore แล้ว. อย่าส่งเฟรมของ phase อื่นหรืออัปโหลดเข้า GitHub เอง

เมื่อ log แสดง `GATE c1` ให้เปิดเว็บโหมด GPU (`AI_BASE_URL_GPU` = ค่า `AI_BASE_URL` จาก session, `INSTANCE_ID` = `MODAL_TASK_ID`) ค่าที่ session พิมพ์เก็บในไฟล์นอก repo `/workspace/secrets/gpu-a.env` (สิทธิ์ 0600):

```bash
umask 077; cat > /workspace/secrets/gpu-a.env <<ENV
AI_MODE=gpu
AI_BASE_URL=$AI_BASE_URL_GPU
STUDENT_TAG=hw-24a-l278mu
VAST_INSTANCE_ID=$INSTANCE_ID
GIT_COMMIT_SHORT=$(git -C /workspace/cwn-id24-track-a rev-parse --short HEAD 2>/dev/null || echo "$COMMIT")
ENABLE_TEST_API=0
BUG_MODE=0
ENV
GPU_WEB_PORT=3450 docker compose -p gpua -f docker-compose.yml -f docker-compose.gpu.yml \
  --env-file /workspace/secrets/gpu-a.env up -d --build db web     # เว็บ + ฐานข้อมูลของตัวเอง ไม่ปนกับโหมดจำลอง
curl -fsS http://127.0.0.1:3450/api/health
```

`VAST_INSTANCE_ID` คือ `MODAL_TASK_ID` ที่ session พิมพ์ (แสดงเป็น `instance=` ใน build-stamp) · ใช้ project ใหม่ที่ฐานข้อมูลว่าง เพื่อให้หน้าผลลัพธ์มีเฉพาะ 10 รายการของ C1

จากนั้นทำ C1 ด้วยคำสั่งเดียว:

```bash
BASE_URL=http://127.0.0.1:3450 node dashboard/run_c1.mjs --manifest /workspace/t0_kit/p10/hidden_eval/manifest.csv \
  --e2e ../results/deploy/E2E.md --gif ../evidence/gif/gpu-e2e.gif
```

สคริปต์ดึงเฉพาะ 10 รายการแรกของ `ORDER` ลงโฟลเดอร์ชั่วคราวสิทธิ์ 0700 (ลบเมื่อจบ) ส่งผ่านหน้า `/submit` รอจนได้สถานะครบ เปิด `/telemetry` ด้วย `admin1` แล้วเขียน GIF กับ `E2E.md` · เนื้อของชุดลับถูกเบลอ และถ้ายังอ่านได้บนหน้าใด สคริปต์จะหยุดโดยไม่สร้าง GIF · บรรทัดสุดท้ายต้องเป็น `C1 OK` · ฉาก `gpu-load` และ `gpu-failover` ใช้ `BASE_URL` เดียวกัน

ปล่อย gate หลังได้ `C1 OK`:

```bash
curl -fsS -X POST -H "X-Control-Token: $CONTROL_TOKEN" \
  "$METRICS_URL/advance?gate=c1"
```

## 4. C2, C3 และ C4

ปล่อย C1 แล้ว session ทำ C2 (baseline/trained hidden evaluation ภายใน container) โดยอัตโนมัติ. ห้ามอ่าน hidden images หรือย้ายข้อมูลออกจาก Modal. รอ log `GATE c3`; เตรียมหน้า `/telemetry` ให้พร้อมบันทึก, แล้วปล่อย gate:

```bash
curl -fsS -X POST -H "X-Control-Token: $CONTROL_TOKEN" \
  "$METRICS_URL/advance?gate=c3"
```

หลังจากนั้น session ทำ C3 load ตามลำดับ c1, c2, c3 เอง. ตัวนับใน `/telemetry` นับเฉพาะคำตอบของงานที่ส่งผ่านเว็บ ส่วน loadgen ยิงเข้า NGINX บนเครื่อง GPU โดยตรง สคริปต์ `dashboard/record_gpu_scene.mjs` จึงส่งงานตัวอย่าง (ไม่ใช่ชุดลับ) ผ่านเว็บไปพร้อมกับอัดหน้า `/telemetry`

อัด `gpu-load.gif` ตอน c3 เริ่มขั้นแรก ๆ (N ≤ 8) เพื่อให้งานที่ส่งเพิ่มไม่กระทบขั้นที่ใกล้เพดาน SLO:

```bash
node dashboard/record_gpu_scene.mjs record --name gpu-load --seconds 25 --feed 4
node dashboard/record_gpu_scene.mjs cut --name gpu-load --from 3 --seconds 20 --out ../evidence/gif/gpu-load.gif
```

รอ log `GATE c4` แล้วให้สคริปต์เริ่มอัดและปล่อย gate เอง (อ่าน `METRICS_URL` และ `CONTROL_TOKEN` จาก environment):

```bash
node dashboard/record_gpu_scene.mjs record --name gpu-failover --seconds 110 --advance c4
# หลังได้ failover_timeline.json: ตัดวินาทีที่ 25–45 นับจาก t0_utc
node dashboard/record_gpu_scene.mjs cut --name gpu-failover --from 25 --seconds 20 \
  --timeline <results>/serving/failover_timeline.json --out ../evidence/gif/gpu-failover.gif
```

ถ้าต้องปล่อย gate ด้วยมือ ให้เริ่มอัดก่อนแล้วใช้:

```bash
curl -fsS -X POST -H "X-Control-Token: $CONTROL_TOKEN" \
  "$METRICS_URL/advance?gate=c4"
```

บันทึก `evidence/gif/gpu-failover.gif`. หลัง gate C4 session ทำ failover และ teardown ต่อเอง. Gate มี timeout 60 นาที; ถ้าฐานควบคุมขาด session จะเดินหน้าต่อเองและบันทึก gate timeout

## 5. ตรวจผล, ปิด app และบันทึกค่าใช้จ่าย

รอ function จบและ `recorder.log` ยืนยัน final push สำเร็จ จากนั้นดาวน์โหลดผลจาก volume โดยใช้ `run_id` ที่พิมพ์ตอนเริ่ม:

```bash
modal volume ls hw-results
modal volume get hw-results/<RUN_ID> ./_modal_<RUN_ID>
```

สำเนา `results/`, `weights/`, `runs/`, `evidence-live/`, `logs/` และ `SESSION.json` อยู่ใต้โฟลเดอร์นั้น; ใช้ `evidence-live/` เป็นสำเนาสำรองเท่านั้น หลักฐานหลักถูก recorder push ไป branch `evidence-live`. ตรวจ `SESSION.json`, `logs/recorder.log`, `logs/session.log`, ไฟล์ผล C1–C4 และว่า `evidence/gif/` มี GIF ทั้งสามไฟล์ ก่อนหยุด app:

```bash
modal app list
modal app stop hw-24a-l278mu
modal app list
```

ยืนยันว่าไม่มี app/function ของ run เหลือทำงาน; บันทึกผลหน้า Apps เป็น `evidence/live/modal_apps_empty.txt` พร้อม UTC time แทน `instances_empty.txt`. ห้ามหยุด app ก่อน session จบ เพราะจะตัด recorder และ final push

ดึงรายการค่าใช้จ่ายด้วย `modal billing report --for today -r h --show-resources --csv` แล้วเก็บหัวตารางกับแถวที่ `Object ID` เป็นแอปของ run นี้ลง `evidence/live/modal_usage.csv` (workspace ใช้ร่วมกับคนอื่น จึงไม่เก็บแถวของแอปอื่น · ตัวเลขชุดเดียวกับแท็บ Usage ของแอป). เขียน `results/cost.md` โดยระบุ app/tag, `MODAL_TASK_ID`, GPU `L4:2`, UTC start/end, อัตราที่แสดงใน Usage, GPU compute, storage/volume และยอดรวม USD (แยกรายการอื่นที่เกี่ยวข้อง); อ้างอิงแถวและช่วงเวลาจาก export จริง ห้ามประมาณตัวเลข. บันทึกภาพหน้า Usage โดยปิดข้อมูลบัญชีที่ไม่เกี่ยวข้อง

หลังปิด app และ export usage แล้ว บันทึกภาพ backcheck ต่อเนื่อง ≤60 วินาทีให้เห็น Usage ของ app/run และ Apps ที่ไม่มี session ทำงาน พร้อม UTC clock และ nonce `l278muwx838i` ด้วย `dashboard/record_modal_backcheck.mjs` (ผลอยู่ที่ `.evidence_tools/modal_backcheck.mp4` แล้วนำไปไว้ที่ `evidence/live/modal_backcheck.mp4`):

```bash
node dashboard/record_modal_backcheck.mjs --help
MODAL_APP_ID=ap-... node dashboard/record_modal_backcheck.mjs
```

## ตารางเทียบหลักฐาน Vast.ai → Modal

| หลักฐาน/ชื่อเดิม | หลักฐานฝั่ง Modal | หมายเหตุ |
|---|---|---|
| `vast_instance_start.json` | `evidence/live/modal_instance_start.json` | สร้างโดย session; ระบุ app, `MODAL_TASK_ID`, GPU และเวลาเริ่ม |
| `vast_instance_end.json` | `evidence/live/modal_instance_end.json` | สร้างระหว่าง teardown; อย่าแก้หลัง recorder hash |
| หน้า Instances / `instances_empty.txt` | หน้า Apps / `evidence/live/modal_apps_empty.txt` | ยืนยัน app/function หยุดแล้ว; ไม่มี Vast instance id |
| `vast_billing.csv` | `evidence/live/modal_usage.csv` | `modal billing report` เฉพาะแถวของแอป |
| `results/cost.md` (อ้าง billing) | `results/cost.md` (อ้าง Modal Usage) | ต้นทุนตามรายการจริง รวม compute และ storage ที่แสดง |
| `vast_backcheck.mp4` | `evidence/live/modal_backcheck.mp4` | Usage + Apps ว่าง, UTC clock และ nonce; สร้างหลังหยุด app |
| phase file `~/hw/PHASE` | `/root/hw/PHASE` (`common.PHASE_FILE`) | session เขียน phase และส่ง path เดียวกันให้ recorder `--phase-file` และ train_yolo `--phase-file` |
| Vast GPU instance id | `MODAL_TASK_ID` ใน JSON/log/`SESSION.json` | เป็น instance id ของ session container |
| Vast tag | Modal app name `hw-24a-l278mu` | tag ตามข้อกำหนดของผู้สอนสำหรับการรันบน Modal |

## ห้ามทำ

- ห้ามแก้/แทนที่ `/workspace/t0_kit/recorder.py`; session ตรวจ SHA-256 ที่กำหนดและรัน recorder เป็นงานแรก
- ห้ามเปิดภาพใน hidden evaluation หรือส่งภาพ/เนื้อหาจาก hidden evaluation ออกนอก Modal; ใช้ได้เฉพาะ manifest `id,sha256`
- ห้าม push `evidence-live` จากเครื่องผู้รัน; ให้ recorder ใน session push สดและตรวจ final push
- ห้ามใส่ token, key หรือรหัสผ่านใน repo, command ที่ commit, log, GIF หรือ screenshot; ใช้ Modal Secret `gh-evidence`
- ห้ามใช้ split `test`; ใช้เฉพาะ train และ valid ตาม session
- ห้ามเริ่ม run ซ้ำด้วย `run_id` เดิม, ใช้ GPU อื่น หรือรันหลาย session แทน pipeline เดียว `L4:2`
- ห้ามสั่ง `modal deploy`/`modal serve` ระหว่าง runbook; ใช้ `modal run --detach` ตามขั้นตอนเท่านั้น
