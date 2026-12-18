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

## Phase B · วางแผน DAG และการทำงานแบบ Agent Team (`B1–B2`)

### B1 · แตกงานเป็น DAG (`hw/plan/blocks.json`)
```text
ใช้สกิล dag-planner แตกงานสร้างระบบ CoolerCheck ออกเป็น 12 บล็อก (10–14 บล็อก)
ใช้สกิลอย่างน้อย 4 สกิล มีบล็อก review อย่างน้อย 1 บล็อก ระบุ depends_on แบบไม่มีวงจร (Acyclic DAG)
พร้อมรายการไฟล์ผลลัพธ์ของแต่ละบล็อก บันทึกลง hw/plan/blocks.json
```

### B2 · รันงานผ่าน Agent Team (`hw/agent-team/`)
```text
รันบล็อกงานตาม hw/plan/blocks.json ผ่าน agent-team (แยกบทบาท backend / frontend / devops / qa / review)
ตรวจสอบทุกบล็อก review ให้ผ่านเกณฑ์ก่อนส่งมอบ และเก็บ log การสื่อสารไว้ใน hw/agent-team/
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

## Phase D · ทดสอบเว็บโหมดจำลองและ Bug Hunt (`D1–D4`)

### D1–D4 · Exploratory Testing, E2E V1–V17 & GIF Evidence
```text
1. เขียน Test Charter อย่างน้อย 4 ใบ (Auth/RBAC, Boundary R1–R4/G7, Queue/Priority/Retry G1–G6, Override/Report/Failover) ลง hw/test/CHARTERS.md
2. เปิดระบบด้วย .env.example (AI_MODE=mock) รัน Playwright ทดสอบ V1–V16 ให้ผ่าน 100% และอัด GIF หลักฐานลง hw/evidence/gif/
3. เปิดระบบด้วย BUG_MODE=1 ทดสอบ V17 ยืนยันว่าจับบั๊กได้ครบอย่างน้อย 3 กติกา แล้วสรุปรายงานลง hw/test/BUG-HUNT.md
```

---

## Phase M · เตรียมข้อมูลและเทรนโมเดล Multi-GPU (`M1–M3`)

### M1 · เตรียม Dataset (`DATA-CARD.md`, `split.json`)
```text
ดาวน์โหลดและเตรียมชุดข้อมูล Roboflow Beverage Cooler Stock (1,547 train / 486 val) แยก train / validation ตามสเปกของข้อ 10
ตรวจสอบให้แน่ใจว่าไม่มีโฟลเดอร์ test/ ต้องห้าม สรุปจำนวนและการกระจายคลาสลง hw/results/train/DATA-CARD.md และ split.json
```

### M2–M3 · เทรน Multi-GPU (2× GPU DDP ≤ 60 นาที) & วัดผล Before vs After
```text
1. วัดผล Baseline (ก่อนเทรน) บน validation และ hidden_eval -> predictions_baseline.jsonl
2. เทรนโมเดล YOLO11s (Fine-tune 3 คลาส: cola / fanta / sprite) แบบ Multi-GPU DDP (2× NVIDIA L4) ภายในเวลาไม่เกิน 60 นาที:
   modal run _prep_id24/modal_train_track_a.py --data-yaml /data/coolercheck/data.yaml --epochs 30 --batch 32 --name coolercheck_2gpu
3. วัดผลโมเดลหลังเทรน (best.pt) -> predictions_trained.jsonl
4. สร้างตารางเปรียบเทียบ Before vs After (ยืนยันว่า trained ดีกว่า baseline) พร้อม curves.png, train-log.csv, val-log.csv และ model-card.json
```

---

## Phase C & E · Serving 2 GPU, Load Test และส่งงาน (`C1–C4`, `E1–E2`)

### C1–C4 · Deploy 2-GPU Serving หลัง NGINX & Loadgen
```text
เปิดโมเดลที่เทรนแล้ว (best.pt) บน GPU 2 ใบหลัง NGINX (least_conn + failover)
เชื่อมกับหน้าเว็บส่ง 10 รายการแรกของ ORDER เพื่ออัด hw/evidence/gif/gpu-e2e.gif และเขียน hw/results/deploy/E2E.md
รัน loadgen วัดค่า p50, p95, throughput (RPS) และทดสอบ failover เก็บผลลง hw/results/serving/
```

### E1–E2 · ปิดงาน, Precheck และส่งมอบ
```text
1. ตรวจความปลอดภัย (ห้ามมี .env, API Key, Token ใน git) และรัน hw_checker precheck -> hw/evidence/PRECHECK.txt
2. ติด tag hw-final บน main และสร้าง GitHub Release ชื่อ hw-final แนบไฟล์ best.pt
3. ส่ง GitHub URL และ commit ID ของ tag hw-final ทาง Google Form ก่อน 20 ธ.ค. 2569 18:00 น.
```
