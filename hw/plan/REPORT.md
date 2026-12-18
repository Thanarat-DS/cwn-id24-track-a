# REPORT · coolercheck

**run:** `coolercheck-20261218-212605` · `/workspace/.agent-team/coolercheck-20261218-212605` · โจทย์: ทำ pipeline ฝั่ง GPU ของ CoolerCheck (การบ้าน CWN ข้อ 10 · แทร็ก A · ผู้สอบ 24 · ป้าย hw-24a-l278mu · nonce l278muwx838i · SEED 1494100040) ให้รันบน Modal (ผู้สอนอนุมัติให้ใช้แทน Vast.ai) ใน container เดียว gpu="L4:2" ต่อเนื่องครั้งเดียว: recorder → M1 split → เทรน YOLO11s ≤ 60 นาที (baseline.pt = checkpoint จบ epoch 3) → วัด validation → serve 2 GPU หลัง NGINX → วัดชุดวัดผลลับ/โหลด/failover → teardown · ฐานโค้ดเดิม (เว็บ Next.js + mock ใช้ได้แล้ว) อยู่ที่ /workspace/cwn-id24-track-a/hw/app · กติกาเต็มอ่านที่ /workspace/_course/05_Final_Homework/README.md (หัวข้อ ระบบหลักฐาน · การวัดคุณภาพบนชุดวัดผลลับ · การวัด Serving · รูปแบบล็อก NGINX · schema ของ predictions.jsonl · รูปแบบของไฟล์ผล · K1–K15) และ /workspace/_course/05_Final_Homework/problems/10_coolercheck.md · ของ Modal แทน Vast: ป้ายเครื่อง = ชื่อ Modal app 'hw-24a-l278mu' · instance id = MODAL_TASK_ID · หน้า Instances = หน้า Apps ของ Modal · billing = Modal Usage · กติการ่วมทุกบล็อก: ห้ามแก้ /workspace/t0_kit/recorder.py (sha256 954d3c36115e00a9f0d90f5f1024283e3d6addc6126e3ac0ead50517545d4f3a) · ห้ามเปิดดู/อ่านเนื้อภาพ hidden_eval หรือส่งออกนอก Modal (ใช้ได้เฉพาะ manifest.csv: id,sha256) · ห้ามใส่ token/key/รหัสผ่านในไฟล์ (ใช้ Modal Secret 'gh-evidence' ตัวแปร GH_EVIDENCE_TOKEN) · ห้ามสั่ง modal run/deploy/serve หรือใช้ GPU จริงระหว่างสร้าง (ทดสอบแบบ static/CPU เท่านั้น) · dataset อยู่ที่ /workspace/datasets/soda-bottles-4 (train 1,547 · valid 486 · ห้ามใช้ test) · บน Modal: volume 'hw-data' mount ที่ /data (/data/soda-bottles-4 · /data/hidden_eval_p10 · /data/t0_kit) และผลทั้งหมดเขียนลง ~/hw/results/ ขณะรัน · สัญญา metrics server (พอร์ต 9000 ใน container เปิดออกด้วย modal.forward): GET /metrics → JSON {utc, phase, nonce, tag, evidence_sha, gpus:[{index,util,mem_used,mem_total,temp,power}], train_log:[แถวล่าสุด], val_log:[...], eval_progress:{baseline:{done,errors,upstreams}, trained:{done,errors,upstreams}, total}} · POST /frame?name=<phase>_NNNN.jpg (body JPEG) → บันทึกที่ ~/evidence/evidence/live/timelapse/frames/<name> · POST /advance → ปล่อย gate ถัดไป · POST ทุกตัวต้องมี header X-Control-Token ที่ session พิมพ์ตอนเริ่ม

## ตารางบล็อก (แผน vs จริง)

| บล็อก | สกิล | บัญชีแผน | บัญชีจริง | นาทีแผน | นาทีจริง | tokens (ไม่รวม cache read) | ครั้ง | สถานะ | ไฟล์ผล |
|---|---|---|---|---|---|---|---|---|---|
| **B01** | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 7.50 | 0.80 | 9,781 | 1 | ok | ✅ ai/modal/common.py |
| B02 | ⚖️ debate | yolo1(ตอบ), cyolo1(ตอบ), yolo2(ตัดสิน) | cyolo1(ตอบ), yolo2(ตอบ), yolo1(ตัดสิน) | 22.50 | 7.33 | 200,032 | 4 | ok | ✅ ai/train/TRAIN-DECISION.md |
| **B03** | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 18.75 | 0.95 | 30,077 | 1 | ok | ✅ ai/common/status_rules.py |
| **B04** | 🧠 yolo | yolo2(ทำ) | yolo1(ทำ) | 12.50 | 4.30 | 107,359 | 1 | ok | ✅ ai/train/train_yolo.py |
| B05 | 🧠 yolo | yolo1(ทำ) | yolo2(ทำ) | 12.50 | 4.17 | 110,221 | 1 | ok | ✅ ai/eval/val_eval.py |
| B06 | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 18.75 | 2.00 | 40,270 | 1 | ok | ✅ ai/serve/launch_2gpu.sh |
| B07 | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 18.75 | 2.30 | 43,975 | 1 | ok | ✅ ai/loadgen/run_failover.py |
| **B08** | 🔍 review | yolo2(ทำ), cyolo1(ตรวจ) | yolo2(ทำ), cyolo1(ตรวจ) | 36.25 | 21.43 | 454,506 | 2 | ok | ✅ ai/modal/session.py |
| B09 | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 18.75 | 1.12 | 17,748 | 1 | ok | ✅ dashboard/dashboard_server.mjs |
| **B10** | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 7.50 | 2.00 | 38,418 | 1 | ok | ✅ RUNBOOK-MODAL.md |
| **B11** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 12.50 | 12.97 | 249,649 | 1 | ok | ✅ SMOKE.md |

- tokens รวมของบล็อก **1,302,036** = ผลรวมจาก ledger ของ run (15 การเรียก) **1,302,036** ✅ ตรงกัน
- การเรียกที่ไม่ใช่บล็อก (ตรวจความพร้อม ฯลฯ): 0 ครั้ง · 0 tokens (ไม่นับในตาราง)
- เวลารวม: แผน 101.2 นาที · จริง 55.6 นาที
- บล็อกเสร็จ 11/11

## ภาพ

![Gantt จริง](gantt-actual.png)

![แผน vs จริง](compare.png)

## ความต่างระหว่างแผนกับของจริง

- B04: แผน yolo2(ทำ) → จริง yolo1(ทำ)
- B05: แผน yolo1(ทำ) → จริง yolo2(ทำ)
- (export ส่งเป็นฝั่ง yolo/cyolo ไม่ผูกบัญชี เพื่อให้ failover ของ agent-team ทำงาน → agent-team เลือกบัญชีในฝั่งเองตามโหลด/โควตา ดู references/run.md)

## ตัวปรับเวลา k (calib.json)

`/workspace/plans/calib.json`: {"cyolo": 0.1019, "debate": 0.3259, "yolo": 0.5716, "review": 0.5912}

k = นาทีจริง ÷ นาทีแผน (ก่อนคูณ k) แยกตามสกิล · `plan` ครั้งถัดไปคูณเวลาแต่ละบล็อกด้วย k ของสกิลนั้น

## บล็อกที่คลาดจากแผนมากที่สุด

**B03** คลาดมากที่สุดเมื่อเทียบสัดส่วน: แผน 18.75 นาที · จริง 0.95 นาที (เร็วกว่าแผน 95%) และ B06 · B07 · B09 คลาดแบบเดียวกัน (แผน 18.75 นาที · จริง 1.1–2.3 นาที)

**สาเหตุ:** prompt ที่ `dagplan.py export` สร้างให้แต่ละบล็อกจบด้วยบรรทัด "ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ `<output>`" แต่ `detail` ของบล็อกเหล่านี้สั่งให้สร้างหลายไฟล์ บล็อกที่ Codex ทำจึงเขียนเฉพาะไฟล์ `output` ไฟล์เดียวแล้วรายงานว่าเกณฑ์ยังไม่ครบ:

| บล็อก | ไฟล์ที่เขียน | ไฟล์ที่ข้ามไป |
|---|---|---|
| B03 | `ai/common/status_rules.py` | `ai/common/test_status_rules.py` · `ai/train/make_split.py` |
| B06 | `ai/serve/launch_2gpu.sh` | `ai/serve/nginx_c1.conf` · `ai/serve/nginx_c2.conf` |
| B09 | `dashboard/dashboard_server.mjs` | `dashboard/capture_timelapse.mjs` · `dashboard/record_modal_backcheck.mjs` |

agent-team นับบล็อกเหล่านี้เป็น `ok` เพราะไฟล์ `output` มีอยู่จริง · บล็อกรวม **B11** (exclusive แก้ไฟล์ของบล็อกอื่นได้) จึงต้องสร้างไฟล์ที่ขาดทั้งหมดเองและแก้จุดที่ไม่เข้ากันอีก 12 จุด (ดู `app/SMOKE.md`) B11 ใช้เวลา 12.97 นาที (ใกล้แผน 12.50) แต่ใช้ token 249,649 ซึ่งมากเป็นอันดับ 2 รองจาก B08

**สิ่งที่ปรับในแทร็ก B:** ให้ `output` ของบล็อกที่สร้างหลายไฟล์เป็นโฟลเดอร์ที่ไม่ทับกัน (`ai/common/` · `ai/serve/` ฯลฯ) และคัดลอกฐานโค้ดเข้า `app/` ก่อนรัน

ส่วนต่างอีกส่วนมาจากตัวปรับเวลา k = 1 (ยังไม่มี `calib.json`) ทำให้แผนประเมินเวลาไว้สูงเกินจริงทุกสกิล · หลัง run นี้ได้ k ของ cyolo 0.10 · debate 0.33 · yolo 0.57 · review 0.59

## เหตุการณ์ระหว่างรัน

| เวลา (UTC+7) | เหตุการณ์ | สิ่งที่ทำ |
|---|---|---|
| 21:12 | `team.py check` ล้ม (`KeyError: 'cyolo1'`) เพราะบัญชี Codex ที่เพิ่งล็อกอินยังไม่มี `models_cache.json` จึงส่ง `-m None` | รัน `cyolo1 exec` 1 ครั้ง (ตอบ "OK") ให้สร้างไฟล์ แล้ว check ผ่านครบ 3 บัญชี |
| 21:26 | เริ่ม run · โควตารายสัปดาห์ของ `yolo1`/`yolo2` อยู่ที่ 82% ≥ เกณฑ์ 80% → agent-team หยุดให้งานฝั่ง Claude · B02 และ B05 `failed` · B04 · B08 · B10 · B11 `blocked` | ปล่อยให้บล็อก Codex (B01 · B03 · B06 · B07 · B09) รันจนจบ |
| 21:32 | ผู้ใช้ตัดสินใจยกเกณฑ์เป็น 95% · `run --resume --threshold 95` ไม่มีผล เพราะตอน resume `team.py` ใช้ค่า `options` เดิมใน `state.json` | หยุด process ของ resume ครั้งนั้น · แก้ `options.threshold` ใน `state.json` ของ run เป็น 95 (สำรองไฟล์เดิมไว้) แล้ว resume |
| 21:33–22:21 | B02 · B04 · B05 · B08 (review ผ่านในรอบที่ 1) · B10 · B11 รันจนจบ | — |

- จำนวนรอบ: บล็อก task ทุกบล็อกเรียก 1 ครั้ง · B08 เรียก 2 ครั้ง (ผู้ทำ 1 + ผู้ตรวจ 1) แล้ว APPROVED ในรอบแรก · B02 เรียก 4 ครั้ง: ผู้ตอบฝั่ง Codex ใน run แรก (21:26 ต้องทิ้งเพราะฝั่ง Claude ไม่พร้อม) + หลัง resume ผู้ตอบ 2 และผู้ตัดสิน 1
- โควตาหลังจบ: `yolo1` session 76% · week 90% · `yolo2` session 55% · week 87% · `cyolo1` week 0%
