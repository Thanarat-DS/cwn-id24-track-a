# PROMPTS LOG — ข้อ 10 · CoolerCheck (Track A)

> เอกสารรวม Prompt จริงที่ใช้สร้างและตรวจสอบงานทุกขั้นของ **CoolerCheck** (เลขผู้สอบ: 24 · ชื่อ-นามสกุล: ธนรัฐ ศรีหาผล · รหัสพนักงาน: 33634)

---

## Phase A · วิเคราะห์โจทย์และออกแบบระบบ (`A1–A4`)

### A1 · User Stories (`hw/docs/USER-STORIES.md`)
```text
อ่านบทสัมภาษณ์ลูกค้าของโจทย์ข้อ 10 (CoolerCheck) แล้วเขียน User Stories อย่างน้อย 15 เรื่อง
ครอบคลุมทั้ง 3 บทบาท (ผู้ส่งงาน staff, ผู้ตรวจทาน reviewer, ผู้ดูแลระบบ admin)
ระบุลำดับความสำคัญ (Must / Should / Could), เกณฑ์การยอมรับ (Acceptance Criteria)
และอ้างอิงคำพูดจากบทสัมภาษณ์ที่เป็นที่มาของแต่ละเรื่อง บันทึกลง hw/docs/USER-STORIES.md
```

### A2 · Requirements (`hw/docs/REQUIREMENTS.md`)
```text
เขียนข้อกำหนดระบบของ CoolerCheck ครบทั้ง Functional Requirements (FR),
Business Rules ครบ 16 ข้อ (G1–G12 และ R1–R4: R1 สต็อกรวมต่ำ · R2 ยี่ห้อหมด (=0 ALERT) · R3 ยี่ห้อใกล้หมด (WARN) · R4 ภาพใช้ไม่ได้ (INVALID))
พร้อมตารางค่าขอบ 3 จุด (ต่ำกว่าขอบ / ตรงขอบ / เกินขอบ) ทุกข้อที่มีตัวเลข
และ Non-Functional Requirements (NFR) อย่างน้อย 6 ข้อ (รวม SLO p95, throughput, เกณฑ์คุณภาพโมเดล)
พร้อมตาราง Traceability เชื่อม User Story -> Requirement บันทึกลง hw/docs/REQUIREMENTS.md
```

### A3 · Architecture & Design (`hw/docs/DESIGN.md`)
```text
ออกแบบสถาปัตยกรรมระบบ CoolerCheck ใช้ Next.js 15 + PostgreSQL Outbox Pattern +
Dispatcher (ลัดคิวงานด่วน 4:1, ลองซ้ำสูงสุด 3 ครั้ง, คิวปกติสูงสุด 200) +
NGINX least_conn โหลดบาลานซ์ 2 upstream พร้อม failover และ log_format hw
วาดแผนภาพสถาปัตยกรรม, ERD ฐานข้อมูล, API Contract และลำดับการทำงานลง hw/docs/DESIGN.md
```

### A4 · Test Data & Seeded Bugs (`hw/docs/TEST-DATA.md`, `hw/docs/BUGS-SECRET.md`)
```text
ออกแบบชุดข้อมูลทดสอบค่าขอบ 3 จุดสำหรับกติกา R1–R4 และ G1–G12 ของ CoolerCheck ลง hw/docs/TEST-DATA.md
และออกแบบบั๊กที่ฝังไว้ทดสอบเมื่อเปิด BUG_MODE=1 จำนวน 3 บั๊ก (อยู่ในกลุ่ม R1–R4 / G3–G6)
ที่สามารถทำซ้ำและตรวจจับได้ด้วยชุดทดสอบอัตโนมัติ บันทึกลง hw/docs/BUGS-SECRET.md
```

---

## Phase W · พัฒนาเว็บแอป Full-Stack (`hw/app/`)

### W1 · Backend, Rules Engine & Dispatcher
```text
สร้าง PostgreSQL Outbox, กติกาประเมินผล R1–R4 + G7 (R1 สต็อกรวมต่ำ · R2 ยี่ห้อหมด (=0 ALERT) · R3 ยี่ห้อใกล้หมด (WARN) · R4 ภาพใช้ไม่ได้ (INVALID)) ใน hw/app/web/lib/rules.js
พร้อมฟังก์ชัน explainStatus() อธิบายเหตุผลการติดกฎ, computeOkRate() และเกณฑ์สีแดง < 60.0%
เขียน Unit Test ครอบคลุมค่าขอบ 3 จุดทุกข้อใน hw/test/rules-explain.test.mjs แล้วรัน node --test ให้ผ่าน 100%
```

### W2 · Frontend UX/UI & RBAC (`G12`)
```text
สร้างหน้า /login (รองรับ 4 บัญชี 3 บทบาท staff1/staff2/reviewer1/admin1), /submit (พร้อมสวิตช์งานด่วน G3),
/results (แสดงแบบ Swiss Card Grid เฉพาะกลุ่มงานของ CoolerCheck + กรอบ Mark ตำแหน่ง + แอนิเมชัน Mark ตอนกำลังประมวลผล + แก้ผล G8),
/report (รายงานรายวัน + Export CSV) และ /telemetry (เฉพาะ admin)
คง data-testid ครบทุกตัวตามสเปก V1–V17 และเก็บ .env.example เป็น AI_MODE=mock
```

---

## คำสั่งของผู้สอบถึง Claude Code

ผู้สอบสั่งงานระยะ B ถึง E ด้วยข้อความต่อไปนี้ Claude Code อ่านข้อกำหนดของแต่ละขั้นจากโจทย์กลางและไฟล์โจทย์เอง

| เรื่อง | ข้อความที่พิมพ์จริง |
|---|---|
| ตั้งค่าเลขผู้สอบ | CWN ID จาก 15 เปลี่ยนให้เป็น 24 ให้หมดทุกจุดหน่อย |
| ที่อยู่เริ่มต้นของไฟล์ | อยากให้ค่าเริ่มต้นชี้ไปในโฟลเดอร์ของ repo |
| เครื่อง GPU | สรุปแล้ว จะใช้ modal แทน vast.ai ได้ · อาจารย์ comfirm ให้แล้ว · ใช้แทนได้หมดเลย |
| เริ่มระยะ B | nonce track a: l278muwx838i · ทำขั้นตอนที่เหลือเลย |
| วิธีทำงานของทีม | ทาง ก (วางแผนด้วย dag-planner แล้วรันด้วย agent-team) |
| เพดานโควตาของบัญชี Claude | Raise cutoff to 95% |
| ทำต่อจนครบระยะ D | login yolo3 ให้แล้ว ทำต่อเลย · continue ต่อเลย |
| เปลี่ยนหน้าตาเว็บ (19 ธ.ค. เย็น) | งั้นระหว่างรอ ช่วยเปลี่ยน UI หน่อย ให้ไม่เหมือนกับ template เอาแบบง่ายๆ |

---

## Phase B · วางแผนและรันทีม AI (`B1–B2`)

คำสั่งของแผนอยู่ใน [`plan/blocks.json`](plan/blocks.json) และผลการรันอยู่ใน [`agent-team/board.md`](agent-team/board.md) พรอมต์ด้านล่างคัดจาก [`agent-team/state.json`](agent-team/state.json) ของรอบ `coolercheck-20261218-212605`

| บล็อก | ชนิด | บัญชี | รุ่น |
|---|---|---|---|
| B01 | เขียนงาน | cyolo1 | gpt-6-luna |
| B02 | โต้แย้งสองฝ่าย | yolo1 | opus |
| B03 | เขียนงาน | cyolo1 | gpt-6-luna |
| B04 | เขียนงาน | yolo1 | opus |
| B05 | เขียนงาน | yolo2 | opus |
| B06 | เขียนงาน | cyolo1 | gpt-6-luna |
| B07 | เขียนงาน | cyolo1 | gpt-6-luna |
| B08 | ตรวจงาน | cyolo1 | gpt-6-luna |
| B09 | เขียนงาน | cyolo1 | gpt-6-luna |
| B10 | เขียนงาน | cyolo1 | gpt-6-luna |
| B11 | เขียนงาน | yolo1 | opus |

### ส่วนที่ทุกบล็อกได้รับเหมือนกัน

```text
เป้าหมายรวมของโปรเจกต์: ทำ pipeline ฝั่ง GPU ของ CoolerCheck (การบ้าน CWN ข้อ 10 · แทร็ก A · ผู้สอบ 24 · ป้าย hw-24a-l278mu · nonce l278muwx838i · SEED 1494100040) ให้รันบน Modal (ผู้สอนอนุมัติให้ใช้แทน Vast.ai) ใน container เดียว gpu="L4:2" ต่อเนื่องครั้งเดียว: recorder → M1 split → เทรน YOLO11s ≤ 60 นาที (baseline.pt = checkpoint จบ epoch 3) → วัด validation → serve 2 GPU หลัง NGINX → วัดชุดวัดผลลับ/โหลด/failover → teardown · ฐานโค้ดเดิม (เว็บ Next.js + mock ใช้ได้แล้ว) อยู่ที่ /workspace/cwn-id24-track-a/hw/app · กติกาเต็มอ่านที่ /workspace/_course/05_Final_Homework/README.md (หัวข้อ ระบบหลักฐาน · การวัดคุณภาพบนชุดวัดผลลับ · การวัด Serving · รูปแบบล็อก NGINX · schema ของ predictions.jsonl · รูปแบบของไฟล์ผล · K1–K15) และ /workspace/_course/05_Final_Homework/problems/10_coolercheck.md · ของ Modal แทน Vast: ป้ายเครื่อง = ชื่อ Modal app 'hw-24a-l278mu' · instance id = MODAL_TASK_ID · หน้า Instances = หน้า Apps ของ Modal · billing = Modal Usage · กติการ่วมทุกบล็อก: ห้ามแก้ /workspace/t0_kit/recorder.py (sha256 954d3c36115e00a9f0d90f5f1024283e3d6addc6126e3ac0ead50517545d4f3a) · ห้ามเปิดดู/อ่านเนื้อภาพ hidden_eval หรือส่งออกนอก Modal (ใช้ได้เฉพาะ manifest.csv: id,sha256) · ห้ามใส่ token/key/รหัสผ่านในไฟล์ (ใช้ Modal Secret 'gh-evidence' ตัวแปร GH_EVIDENCE_TOKEN) · ห้ามสั่ง modal run/deploy/serve หรือใช้ GPU จริงระหว่างสร้าง (ทดสอบแบบ static/CPU เท่านั้น) · dataset อยู่ที่ /workspace/datasets/soda-bottles-4 (train 1,547 · valid 486 · ห้ามใช้ test) · บน Modal: volume 'hw-data' mount ที่ /data (/data/soda-bottles-4 · /data/hidden_eval_p10 · /data/t0_kit) และผลทั้งหมดเขียนลง ~/hw/results/ ขณะรัน · สัญญา metrics server (พอร์ต 9000 ใน container เปิดออกด้วย modal.forward): GET /metrics → JSON {utc, phase, nonce, tag, evidence_sha, gpus:[{index,util,mem_used,mem_total,temp,power}], train_log:[แถวล่าสุด], val_log:[...], eval_progress:{baseline:{done,errors,upstreams}, trained:{done,errors,upstreams}, total}} · POST /frame?name=<phase>_NNNN.jpg (body JPEG) → บันทึกที่ ~/evidence/evidence/live/timelapse/frames/<name> · POST /advance → ปล่อย gate ถัดไป · POST ทุกตัวต้องมี header X-Control-Token ที่ session พิมพ์ตอนเริ่ม
```
### B01

```text
คุณรับผิดชอบบล็อก B01 (1 ใน 11 บล็อก): โครง Modal + คัดลอกฐานโค้ด
รายละเอียดงาน: 1) คัดลอก /workspace/cwn-id24-track-a/hw/app/ ทั้งหมดมาไว้ใน app/ (ไม่เอา .env · logs/*.log · node_modules · .next · __pycache__) 2) สร้าง ai/modal/common.py: app = modal.App('hw-24a-l278mu') · image: debian_slim python 3.11 + apt nginx git ffmpeg libgl1 libglib2.0-0 + pip ultralytics torch torchvision fastapi uvicorn[standard] pillow numpy pyyaml requests + add_local_dir ของ ai/ ไปที่ /root/hwapp/ai · volume_data = modal.Volume.from_name('hw-data', create_if_missing=True) mount '/data' · secret = modal.Secret.from_name('gh-evidence') · ค่าคงที่ TAG='hw-24a-l278mu' NONCE='l278muwx838i' SEED=1494100040 EXAMINEE='24a' GPU='L4:2' RESULTS='/root/hw/results' EVIDENCE='/root/evidence' PHASE_FILE='/root/hw/phase' · ฟังก์ชันช่วย set_phase(name) เขียนชื่อ phase ลง PHASE_FILE
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/ai/modal/common.py (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): app/ มีสำเนาฐานโค้ดจาก repo ครบ และ python3 -m py_compile ai/modal/common.py ผ่าน โดยกำหนด modal.App('hw-24a-l278mu') image volume secret และค่าคงที่ TAG NONCE SEED EXAMINEE GPU
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ ai/modal/common.py
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

### B02

```text
คุณรับผิดชอบบล็อก B02 (1 ใน 11 บล็อก): ตัดสินค่าเทรนให้จบใน 60 นาที
รายละเอียดงาน: ข้อมูล: YOLO11s fine-tune 3 คลาส (coca-cola · fanta · sprite) · train 1,547 ภาพ (เฉลี่ย 27.6 ขวด/ภาพ ตู้เต็มเป็นส่วนใหญ่) · validation 486 ภาพ (19.2 ขวด/ภาพ ตู้ของน้อยมากกว่า → distribution ต่างกัน) · ภาพต้นฉบับ 1920×1080 · แทร็ก A เทรนบน GPU 1 ใบ (L4 24 GB) · baseline = checkpoint จบ epoch 3 ของรอบเดียวกัน · ตัวชี้วัดหลัก status_agreement (สถานะ R1–R4 + G7 จากจำนวนกรอบต่อคลาสที่ conf ≥ conf_threshold) ต้อง ≥ 80 บนชุดวัดผลลับและดีกว่า baseline ≥ 5 · ช่วง train นับเวลาจริงทั้งหมดรวม val ทุก epoch ต้องไม่เกิน 60 นาที (เกิน = ได้ 0) · ขวดเล็กและเรียงชิดกัน → imgsz มีผลมาก
ผลของบล็อกนี้คือเนื้อหาของไฟล์ /workspace/plans/coolercheck/app/ai/train/TRAIN-DECISION.md — ตอบเป็นเนื้อหาไฟล์ฉบับเต็มในคำตอบ ไม่ต้องเขียนไฟล์เอง (ระบบบันทึกคำตอบที่ถูกลงไฟล์นี้ให้)
เกณฑ์เสร็จ (ต้องตรวจได้): ระบุ epochs (≥ 10) imgsz batch patience วิธีเลือก conf_threshold 1 ค่าบน validation และเวลาประมาณบน NVIDIA L4 1 ใบ ≤ 55 นาที พร้อมเหตุผลอย่างน้อย 3 ข้อ
ห้ามแก้หรือลบไฟล์ใด ๆ ใน app/
ตอบเนื้อหาไฟล์ฉบับเต็มเท่านั้น
```

### B03

```text
คุณรับผิดชอบบล็อก B03 (1 ใน 11 บล็อก): กติกา R1–R4 (Python) + M1 split/DATA-CARD
รายละเอียดงาน: 1) ai/common/status_rules.py: status(answer)->'OK|WARN|ALERT|INVALID' ตาม R1–R4 + G7 ของ problems/10 (T = รวม · N = ค่าน้อยสุด) · counts_from_boxes(boxes, conf_threshold) · status_agreement(pred_answers, truth_answers) ปัดทศนิยม 1 · truth_answer_from_yolo_label(label_path) (class id ตาม data.yaml: 0 coca-cola→cola · 1 fanta · 2 sprite) 2) ai/common/test_status_rules.py: unittest ครบตารางค่าขอบ 3) ai/train/make_split.py (phase setup): อ่าน train/valid ของ dataset (ปฏิเสธถ้ามีการใช้ test) → split.json {nonce, seed, dataset:'roboflow-100/soda-bottles v4', train:[{file, sha256}], val:[{file, sha256}]} · DATA-CARD.md (จำนวนภาพ · กรอบต่อคลาส · ขวดต่อภาพ min/mean/max · การกระจายสถานะ R1–R4 จาก label ของแต่ละ split) · ตรวจ K6: sha256 ของภาพ train/val ต้องไม่ซ้ำกับ manifest.csv ของ hidden_eval (คอลัมน์ id,sha256) ถ้าซ้ำให้ exit 1 · คัดลอก data.yaml (แก้ path เป็นที่อยู่จริง) ไปที่ <out>/data.yaml
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/ai/common/status_rules.py (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): python3 -m unittest ai/common/test_status_rules.py ผ่านครบทุกแถวของตารางค่าขอบ R1–R4 และ TC-PRI-1/2 ในไฟล์โจทย์ และ python3 ai/train/make_split.py --dataset /workspace/datasets/soda-bottles-4 --hidden-manifest <manifest.csv> --out /tmp/m1 สร้าง split.json DATA-CARD.md data.yaml ได้
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/coolercheck/app/ai/modal/common.py (ผลของ B01: โครง Modal + คัดลอกฐานโค้ด)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ ai/common/status_rules.py
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

### B04

```text
คุณรับผิดชอบบล็อก B04 (1 ใน 11 บล็อก): แก้สคริปต์เทรน: baseline.pt · conf · train-config
รายละเอียดงาน: แก้ไฟล์เดิม app/ai/train/train_yolo.py (มี seed จาก nonce · เขียน csv · model-card อยู่แล้ว ให้คงไว้) · ใช้ค่าจากคำตัดสินของ B02 · device=0 (GPU 1 ใบตามกติกาแทร็ก A) · callback ตอนจบแต่ละ epoch: เมื่อจบ epoch ที่ 3 (นับ epoch แรกเป็น 1) คัดลอก weights ของ epoch นั้นเป็น baseline.pt หลังจาก Ultralytics บันทึกไฟล์แล้ว (ห้ามใช้ time= ของ Ultralytics เพราะจะไม่หยุดตาม epochs) · หลังเทรน: เลือก conf_threshold 1 ค่า (เช่น 0.10–0.60 ทีละ 0.05) ที่ทำให้ status_agreement บน validation สูงสุด โดยใช้ ai/common/status_rules.py แล้วใช้ค่าเดียวกันกับ baseline · out-dir ค่าเริ่มต้น ~/hw/results/train · ไฟล์ผลตามรายการในหัวข้อ ระยะ M ของ README
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/ai/train/train_yolo.py (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): py_compile ผ่าน และโค้ดบันทึก baseline.pt ตอนจบ epoch 3 · best.pt · เลือก conf_threshold บน validation · train-config.json (seed epochs imgsz batch conf_threshold data device) · train-log.csv ทุก step และ val-log.csv ทุก epoch พร้อม ts_utc · curves.png · model-card.json (sha256 ของ best.pt และ baseline.pt) · หยุดก่อน --max-minutes
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/coolercheck/app/ai/modal/common.py (ผลของ B01: โครง Modal + คัดลอกฐานโค้ด)
- {{file:B02}} (ผลของ B02: ตัดสินค่าเทรนให้จบใน 60 นาที)
- /workspace/plans/coolercheck/app/ai/common/status_rules.py (ผลของ B03: กติกา R1–R4 (Python) + M1 split/DATA-CARD)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ ai/train/train_yolo.py
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

### B05

```text
คุณรับผิดชอบบล็อก B05 (1 ใน 11 บล็อก): M3/M4: วัด validation baseline vs trained
รายละเอียดงาน: อ่าน train-config.json (conf_threshold · imgsz) → รัน baseline.pt และ best.pt บนภาพ validation ทั้ง 486 ภาพ (GPU 0) → ~/hw/results/train/val_predictions.jsonl ตาม schema ของ predictions.jsonl ใน README (id · model baseline/trained · raw boxes cls conf xyxy เป็นพิกเซลภาพต้นฉบับ · answer {cola,fanta,sprite} · truth จาก label) → COMPARE.md: status_agreement ของ baseline vs trained · ตาราง confusion ของสถานะ · MAE จำนวนต่อคลาส · ข้อสังเกต overfitting จาก train-log/val-log · ใช้ ai/common/status_rules.py
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/ai/eval/val_eval.py (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): py_compile ผ่าน · สร้าง val_predictions.jsonl ของทั้ง baseline และ trained ตาม schema กลางแทร็ก A (มี truth) และ COMPARE.md ที่คำนวณ status_agreement ซ้ำได้จากไฟล์ predictions
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/coolercheck/app/ai/common/status_rules.py (ผลของ B03: กติกา R1–R4 (Python) + M1 split/DATA-CARD)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ ai/eval/val_eval.py
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

### B06

```text
คุณรับผิดชอบบล็อก B06 (1 ใน 11 บล็อก): Serving 2 GPU: FastAPI micro-batching + NGINX
รายละเอียดงาน: แก้ไฟล์เดิมใน app/ai/serve/ (server.py · launch_2gpu.sh · nginx.conf) ให้รันใน container ของ Modal: GPU 0 พอร์ต 8101–8104 (CUDA_VISIBLE_DEVICES=0) · GPU 1 พอร์ต 8201–8204 (CUDA_VISIBLE_DEVICES=1) จำนวน process เท่ากันทั้ง 2 ใบ · FastAPI micro-batching MAX_BATCH=32 รอ 5 ms (ปรับได้ผ่าน env) · MODEL=best.pt หรือ baseline.pt · CONF_THRESHOLD จาก train-config.json · response มี answer + raw + upstream ตาม schema · NGINX listen 127.0.0.1:8080 · upstream ทั้งหมดเป็น 127.0.0.1 · least_conn · proxy_next_upstream error timeout non_idempotent · max_fails=1 fail_timeout=10s · log_format hw ตามหัวข้อ รูปแบบล็อก NGINX ของ README ลงท้ายด้วย hw-24a-l278mu · access_log/error_log เขียนตรงที่ ~/hw/results/serving/ ขณะรัน · สร้าง nginx_c1.conf / nginx_c2.conf ตามแบบที่ 1–2 ของหัวข้อ การวัด Serving · launch_2gpu.sh รับ MODEL และรอ /health ทุกพอร์ตก่อนจบ
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/ai/serve/launch_2gpu.sh (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): bash -n launch_2gpu.sh ผ่าน · nginx.conf nginx_c1.conf nginx_c2.conf ผ่าน nginx -t (ทดสอบด้วย docker run nginx:1.27-alpine) · server.py py_compile ผ่าน และตอบ schema ตาม README
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/coolercheck/app/ai/modal/common.py (ผลของ B01: โครง Modal + คัดลอกฐานโค้ด)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ ai/serve/launch_2gpu.sh
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

### B07

```text
คุณรับผิดชอบบล็อก B07 (1 ใน 11 บล็อก): C2–C4: วัดชุดลับ · loadgen · failover
รายละเอียดงาน: แก้ app/ai/eval/run_eval.py และ app/ai/loadgen/run_loadgen.py ของเดิม และเขียน app/ai/loadgen/run_failover.py · ทุกคำขอยิงไปที่ http://127.0.0.1:8080 เท่านั้น · ORDER = sorted(ids, key=sha256(f'{NONCE}:{id}')) จาก /data/hidden_eval_p10/manifest.csv · C2: baseline แล้ว trained → ~/hw/results/quality/baseline_predictions.jsonl · predictions.jsonl (จำนวนบรรทัด = manifest · ไม่มี id ซ้ำ · request_id ตรงกับ nginx_access.log 1:1) และคัดลอก manifest.csv ไป results/quality/ · C3: 3 แบบตามหัวข้อ การวัด Serving → loadgen_raw.jsonl + summary.json ตามนิยาม (ผู้ใช้จำลองคนที่ u ครั้งที่ j ใช้ ORDER[(u+j) % len]) · C4: ยิงโหลดแล้วหยุด process กลุ่ม GPU 1 กลางทาง จากนั้นเปิดคืน → failover_timeline.json · สคริปต์อ่านเนื้อภาพเพื่อส่งเท่านั้น ห้ามพิมพ์/บันทึกเนื้อภาพ
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/ai/loadgen/run_failover.py (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): py_compile ผ่านทั้ง run_eval.py run_loadgen.py run_failover.py · ORDER คำนวณตามสูตร nonce ของ README · ไฟล์ผลชื่อและ schema ตรงกับ README
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/coolercheck/app/ai/serve/launch_2gpu.sh (ผลของ B06: Serving 2 GPU: FastAPI micro-batching + NGINX)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ ai/loadgen/run_failover.py
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

### B08

```text
คุณรับผิดชอบบล็อก B08 (1 ใน 11 บล็อก): Modal session: recorder + phase + ทุกขั้นในเครื่องเดียว
รายละเอียดงาน: เขียน app/ai/modal/session.py ใช้ common.py: @app.function(gpu='L4:2', timeout=6*3600, volumes, secrets=[gh-evidence]) · ลำดับ: 1) mkdir ~/hw/results · set_phase('setup') · git clone repo https://github.com/Thanarat-DS/cwn-id24-track-a ด้วย GH_EVIDENCE_TOKEN ไปที่ ~/evidence บน branch evidence-live (ถ้ายังไม่มีให้สร้างแบบ orphan · ไม่มีประวัติร่วมกับ main) · คัดลอก /data/t0_kit/recorder.py ตรวจ sha256 แล้วเปิด: python3 recorder.py --nonce l278muwx838i --examinee 24a --repo ~/evidence --watch ~/hw/results --phase-file ~/hw/phase --instance-id $MODAL_TASK_ID (ดู argparse และขั้นที่ 2 ของ README ระบบหลักฐาน) · เปิด metrics server พอร์ต 9000 ตามสัญญาใน goal (nvidia-smi ทุก ≤ 5 วินาที · tail train-log/val-log · eval progress) และ modal.forward(9000) กับ modal.forward(8080) แล้วพิมพ์ URL + control token 2) make_split.py (M1) 3) set_phase('train') → train_yolo.py → set_phase('eval') → val_eval.py 4) set_phase('serve') → launch_2gpu.sh MODEL=best.pt → รอ gate /advance (คนทำ C1 ผ่านเว็บ) 5) set_phase('eval') → run_eval.py baseline แล้ว trained (สลับ MODEL ด้วยการรีสตาร์ต upstream) 6) gate → set_phase('load') → run_loadgen.py 7) gate → set_phase('failover') → run_failover.py 8) set_phase('teardown') → ปิด recorder ด้วย SIGTERM รอใน ~/recorder.log ว่า exit on signal … · คัดลอก ~/hw/results และ weights ลง volume hw-results · local_entrypoint พิมพ์วิธีดึงผล · ต้องรันจบได้แม้ client หลุด (ใช้กับ modal run --detach)
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/ai/modal/session.py (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): py_compile ผ่าน · ฟังก์ชันเดียว gpu=L4:2 รันเรียง setup→train→eval→serve→eval→load→failover→teardown · recorder.py ไม่ถูกแก้ (ตรวจ sha256 ก่อนรัน) และเปิดเป็นงานแรกพร้อม --instance-id = MODAL_TASK_ID · ปิด recorder ด้วย SIGTERM แล้วรอ exit on signal · มี gate /advance ก่อน C1 C3 C4 · ไม่มี secret ในโค้ด · ทุกข้อของ K1 K2 K3 K5 K7 K8 ทำได้ตามโค้ด
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/coolercheck/app/ai/train/train_yolo.py (ผลของ B04: แก้สคริปต์เทรน: baseline.pt · conf · train-config)
- /workspace/plans/coolercheck/app/ai/eval/val_eval.py (ผลของ B05: M3/M4: วัด validation baseline vs trained)
- /workspace/plans/coolercheck/app/ai/loadgen/run_failover.py (ผลของ B07: C2–C4: วัดชุดลับ · loadgen · failover)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ ai/modal/session.py
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

### B09

```text
คุณรับผิดชอบบล็อก B09 (1 ใน 11 บล็อก): Dashboard + timelapse + วิดีโอย้อนตรวจ สำหรับ Modal
รายละเอียดงาน: แก้ app/dashboard/dashboard_server.mjs: เลิกใช้ SSH ให้ดึง GET ${METRICS_URL}/metrics ทุก ≤ 5 วินาทีแทน (ช่อง 2–4 และมุม UTC/NONCE/evidence_sha/phase คงเดิม) · ช่อง 1 = ภาพล่าสุดของหน้า Apps ของ Modal · แก้ capture_timelapse.mjs: จับหน้า https://modal.com/apps ด้วย storage state ที่ ${SECRETS_DIR}/modal_state.json (นอก repo) เบลออีเมล ยอดเงิน token แล้วจับ dashboard 1280×720 JPEG ≤ 150 KB ทุก 20 วินาที แล้ว POST ไปที่ ${METRICS_URL}/frame?name=<phase>_NNNN.jpg พร้อม header X-Control-Token แทน scp · เขียน record_modal_backcheck.mjs (≤ 60 วินาที 1280×720 ≤ 10 MB) อัดหน้า Usage/Billing ของ Modal ที่เห็นแอป hw-24a-l278mu และหน้า Apps ที่ไม่มีแอปรันอยู่ พร้อมเวลา UTC + NONCE และเบลอข้อมูลส่วนตัว · ค่าเริ่มต้นของ path ใช้ REPO_ROOT/.evidence_tools และ SECRETS_DIR = REPO_ROOT/../secrets ตามโค้ดเดิม
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/dashboard/dashboard_server.mjs (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): node --check ผ่านทั้ง dashboard_server.mjs capture_timelapse.mjs record_modal_backcheck.mjs · dashboard อ่าน METRICS_URL/metrics แทน SSH · timelapse ส่งภาพผ่าน POST /frame ภายใน 60 วินาที
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/coolercheck/app/ai/modal/common.py (ผลของ B01: โครง Modal + คัดลอกฐานโค้ด)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ dashboard/dashboard_server.mjs
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

### B10

```text
คุณรับผิดชอบบล็อก B10 (1 ใน 11 บล็อก): RUNBOOK การรันบน Modal
รายละเอียดงาน: เขียนสำหรับคนรันจริง: เตรียม (modal secret create gh-evidence · modal volume put hw-data dataset/hidden_eval/t0_kit · storage state ของ modal.com) → modal run --detach ai/modal/session.py → เปิด dashboard + capture_timelapse ด้วย METRICS_URL/token ที่ session พิมพ์ → ทำ C1 ผ่านเว็บ (AI_MODE=gpu · AI_BASE_URL = URL ของ forward 8080) + อัด gpu-e2e.gif → /advance → C2 → อัด gpu-load.gif → /advance → อัด gpu-failover.gif → /advance → teardown → modal app stop / app list (แทน instances_empty.txt) → export usage ทำ cost.md → record_modal_backcheck.mjs · ตารางเทียบไฟล์หลักฐาน vast_* กับของ Modal (ผู้สอนอนุมัติ) · สิ่งที่ห้ามทำ (แก้ recorder · push evidence-live จากเครื่องเรา · secret ใน repo)
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/RUNBOOK-MODAL.md (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): มีขั้นตอนครบตั้งแต่เตรียม secret/volume จนลบแอป พร้อมคำสั่งจริงทุกขั้น และตารางเทียบหลักฐาน Vast.ai → Modal
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/coolercheck/app/ai/modal/session.py (ผลของ B08: Modal session: recorder + phase + ทุกขั้นในเครื่องเดียว)
ห้ามแก้หรือลบไฟล์ของบล็อกอื่น เขียนเฉพาะ RUNBOOK-MODAL.md
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

### B11

```text
คุณรับผิดชอบบล็อก B11 (1 ใน 11 บล็อก): รวม + ทดสอบ static/CPU
รายละเอียดงาน: แก้ไฟล์ของบล็อกอื่นได้เพื่อให้ทุกอย่างเข้ากัน (ชื่อ path · ชื่อไฟล์ผล · สัญญา metrics server ระหว่าง session.py กับ dashboard) · ทดสอบ: python3 -m py_compile ทุกไฟล์ · python3 -m unittest · node --check · docker run --rm nginx:1.27-alpine nginx -t กับทุก conf · make_split.py กับ /workspace/datasets/soda-bottles-4 และ manifest ที่ /workspace/t0_kit/p10/hidden_eval/manifest.csv (อ่านเฉพาะ manifest) · import ai/modal/session.py ได้โดยไม่เรียก Modal · grep หา token/key · ห้ามแตะ /workspace/cwn-id24-track-a (repo จริง) — ทำเฉพาะใน app/
ไฟล์ผลที่ต้องเขียน: /workspace/plans/coolercheck/app/SMOKE.md (โฟลเดอร์ทำงานร่วมของทีม = /workspace/plans/coolercheck/app)
เกณฑ์เสร็จ (ต้องตรวจได้): SMOKE.md บันทึกผล: py_compile ทุกไฟล์ใน ai/ ผ่าน · unittest status_rules ผ่าน · node --check dashboard ผ่าน · nginx -t ทุก conf ผ่าน · make_split กับ dataset จริงผ่าน K6 · ไม่มี secret ในไฟล์ · ไม่ได้รัน GPU/Modal จริง
ไฟล์ของบล็อกก่อนหน้าที่ต้องอ่านก่อนเริ่ม (อ่านเองจากไฟล์ ไม่ต้องให้ใครส่งเนื้อหามา):
- /workspace/plans/coolercheck/app/dashboard/dashboard_server.mjs (ผลของ B09: Dashboard + timelapse + วิดีโอย้อนตรวจ สำหรับ Modal)
- /workspace/plans/coolercheck/app/RUNBOOK-MODAL.md (ผลของ B10: RUNBOOK การรันบน Modal)
บล็อกนี้เป็นบล็อกรวมระบบ/ทดสอบสุดท้าย (รันคนเดียว) แก้ไฟล์ของบล็อกอื่นได้เท่าที่จำเป็นเพื่อรวมและทดสอบ
ห้ามทำงานนอกโฟลเดอร์ app/ ของแผนนี้
เมื่อเสร็จ ตอบสั้น ๆ 1–2 บรรทัดว่าเขียนไฟล์อะไร (path) และผ่านเกณฑ์เสร็จหรือไม่
```

---

## Phase D · ทดสอบเว็บโหมดจำลอง (`D1–D5`)

D1, D2, D4 และ D5 ทำในเซสชัน Claude Code เดียวกันตามข้อความ "ทำต่อเลย" ด้านบน โดยยึดข้อกำหนดของระยะ D ในโจทย์กลาง D3 ใช้พรอมต์นี้กับ Codex CLI (บัญชี `cyolo1`)

### D3 · ตรวจไขว้ Test Plan

```text
คุณเป็นผู้ตรวจไขว้ Test Plan ของ CoolerCheck โจทย์ 10 แทร็ก A (การบ้าน CWN ระยะ D3) ผู้เขียนแผนคือ Claude Code คุณเป็น Codex จึงเป็นคนละค่ายกัน

อ่านไฟล์เหล่านี้:
- แผนที่ต้องตรวจ: /workspace/cwn-id24-track-a/hw/test/TEST-PLAN.md
- สคริปต์ที่รันจริง: /workspace/cwn-id24-track-a/hw/test/e2e/cases.mjs
- ข้อกำหนด: /workspace/cwn-id24-track-a/hw/docs/REQUIREMENTS.md และ /workspace/cwn-id24-track-a/hw/docs/TEST-DATA.md
- โจทย์: /workspace/_course/05_Final_Homework/problems/10_coolercheck.md และหัวข้อ "กติกากลาง" "ระยะ D" ใน /workspace/_course/05_Final_Homework/README.md

ห้ามเปิด /workspace/cwn-id24-track-a/hw/docs/BUGS-SECRET.md และ /workspace/cwn-id24-track-a/hw/app/web/lib/rules.js เพราะจะทำให้การล่าบั๊ก (D5) ไม่เป็นกลาง ห้ามแก้ไฟล์ใด ห้ามรันชุดทดสอบ ห้ามสั่ง docker เพราะมีการรันอยู่

ตรวจว่า:
1. มี Test Case ขั้นต่ำของโจทย์ครบ และผลที่คาดตรงกับโจทย์ทุกข้อ
2. ค่าขอบของทุกกติกามีครบทั้ง 3 จุด (ต่ำกว่า เท่ากับ สูงกว่า) ถ้าขาดจุดใดให้บอก
3. ผลที่คาดวัดได้จริง และสคริปต์ตรวจตามที่แผนเขียนจริง ไม่ใช่ผ่านเสมอ
4. กติกาหรือ FR ใดถูกอ้างในตารางตรวจย้อน แต่ Test Case ที่อ้างไม่ได้ทดสอบเรื่องนั้นจริง
5. Exit Criteria เป็นตัวเลขและตัดสินได้

ตอบเป็น Markdown ภาษาไทย เริ่มด้วยตารางคอลัมน์: ข้อ | ความรุนแรง (สูง/กลาง/ต่ำ) | Test Case หรือหัวข้อ | ปัญหา | ข้อเสนอ
- รหัสข้อเป็น PR-01, PR-02, ...
- "สูง" ใช้เฉพาะข้อที่ทำให้บั๊กจริงหลุด หรือทำให้ไม่ผ่านเกณฑ์ของการบ้าน
- ใส่เฉพาะปัญหาที่ยืนยันได้จากไฟล์ อ้างบรรทัดหรือรหัสข้อ ไม่ต้องหาให้ครบจำนวน
ปิดท้ายด้วย 1–3 บรรทัดว่าส่วนใดตรวจแล้วถูกต้อง
```

---

## Phase M · C · E

รันจริง 1 ครั้งบน Modal เมื่อ 19 ธ.ค. 2569 เวลา 11:50–13:28 น. (แอป `ap-BgUxsxIAYSL7sruVU6yA1G` · 2 × NVIDIA L4) ขั้นตอนทั้งหมดอยู่ใน [`app/RUNBOOK-MODAL.md`](app/RUNBOOK-MODAL.md)

### ข้อความของผู้สอบถึง Claude Code

| เรื่อง | ข้อความที่พิมพ์จริง |
|---|---|
| อนุมัติให้เช่าเครื่องและรัน | เตรียมให้แล้ว อนุมัติ รันแทร็ก A แล้วต่อ B เลย |
| ยืนยันบัตรและการช่วยเปิดหน้า Billing | ผูกบัตรไว้ · ได้ |
| ยืนยันรุ่น GPU ของแทร็ก B และให้ทำต่อ | ใช้ L40S ตามแผนเลย ทำต่อได้เลย |
| ผลตรวจภาพด้วยตา (M4b) | ส่งรายการ 10 ภาพพร้อมจำนวนขวดที่นับเองและสาเหตุ ใช้ 5 ภาพที่สถานะผิดใน [`COMPARE.md`](results/train/COMPARE.md) ข้อ 5 |

### คำสั่งที่รันจริง

| ขั้น | คำสั่ง | ผล |
|---|---|---|
| M1–M4a · C2–C4 | `modal run --detach ai/modal/session.py --gate-timeout-min 60` | ทำทุกขั้นในเครื่องเดียวต่อเนื่อง · `failures: none` |
| M2 timelapse | `node dashboard/dashboard_server.mjs` และ `node dashboard/capture_timelapse.mjs` ทุก 20 วินาที | 114 ภาพช่วงเทรน · 16 ภาพช่วงวัดผล |
| C1 | `node dashboard/run_c1.mjs --manifest <manifest.csv> --e2e ../results/deploy/E2E.md --gif ../evidence/gif/gpu-e2e.gif` | `C1 OK` · [E2E.md](results/deploy/E2E.md) |
| ปล่อยขั้นถัดไป | `curl -X POST -H "X-Control-Token: …" "$METRICS_URL/advance?gate=c1"` (และ `c3`) | `{"ok": true}` |
| C3 ฉาก GPU | `node dashboard/record_gpu_scene.mjs record --name gpu-load --seconds 27 --feed 4` แล้ว `cut --from 5 --seconds 20` | [gpu-load.gif](evidence/gif/gpu-load.gif) |
| M4b | ผู้สอบดูภาพที่ความมั่นใจของโมเดลต่ำสุด 16 ภาพบนเครื่องตัวเองและนับขวดเอง แล้วส่งด้วย `curl --data-binary @hidden_notes.md "$METRICS_URL/notes"` ก่อน `teardown` | [COMPARE.md](results/train/COMPARE.md) ข้อ 5 |
| C4 ฉาก GPU | `node dashboard/record_gpu_scene.mjs record --name gpu-failover --seconds 110 --advance c4` แล้ว `cut --from 25 --seconds 20 --timeline …` | [gpu-failover.gif](evidence/gif/gpu-failover.gif) |
| E1 | `modal volume get hw-results …` · `modal app list` · `modal billing report --for today -r h --show-resources --csv` · `node dashboard/record_modal_backcheck.mjs` | [cost.md](results/cost.md) และไฟล์ปิดงานบน `evidence-live` |

`SERVING.md` (C5) และ `DELIVERY.md` (E3) เขียนโดย Claude Code จากไฟล์ผลดิบใน `results/` และ `test/`
