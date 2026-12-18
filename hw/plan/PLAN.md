# PLAN · coolercheck

**โจทย์:** ทำ pipeline ฝั่ง GPU ของ CoolerCheck (การบ้าน CWN ข้อ 10 · แทร็ก A · ผู้สอบ 24 · ป้าย hw-24a-l278mu · nonce l278muwx838i · SEED 1494100040) ให้รันบน Modal (ผู้สอนอนุมัติให้ใช้แทน Vast.ai) ใน container เดียว gpu="L4:2" ต่อเนื่องครั้งเดียว: recorder → M1 split → เทรน YOLO11s ≤ 60 นาที (baseline.pt = checkpoint จบ epoch 3) → วัด validation → serve 2 GPU หลัง NGINX → วัดชุดวัดผลลับ/โหลด/failover → teardown · ฐานโค้ดเดิม (เว็บ Next.js + mock ใช้ได้แล้ว) อยู่ที่ /workspace/cwn-id24-track-a/hw/app · กติกาเต็มอ่านที่ /workspace/_course/05_Final_Homework/README.md (หัวข้อ ระบบหลักฐาน · การวัดคุณภาพบนชุดวัดผลลับ · การวัด Serving · รูปแบบล็อก NGINX · schema ของ predictions.jsonl · รูปแบบของไฟล์ผล · K1–K15) และ /workspace/_course/05_Final_Homework/problems/10_coolercheck.md · ของ Modal แทน Vast: ป้ายเครื่อง = ชื่อ Modal app 'hw-24a-l278mu' · instance id = MODAL_TASK_ID · หน้า Instances = หน้า Apps ของ Modal · billing = Modal Usage · กติการ่วมทุกบล็อก: ห้ามแก้ /workspace/t0_kit/recorder.py (sha256 954d3c36115e00a9f0d90f5f1024283e3d6addc6126e3ac0ead50517545d4f3a) · ห้ามเปิดดู/อ่านเนื้อภาพ hidden_eval หรือส่งออกนอก Modal (ใช้ได้เฉพาะ manifest.csv: id,sha256) · ห้ามใส่ token/key/รหัสผ่านในไฟล์ (ใช้ Modal Secret 'gh-evidence' ตัวแปร GH_EVIDENCE_TOKEN) · ห้ามสั่ง modal run/deploy/serve หรือใช้ GPU จริงระหว่างสร้าง (ทดสอบแบบ static/CPU เท่านั้น) · dataset อยู่ที่ /workspace/datasets/soda-bottles-4 (train 1,547 · valid 486 · ห้ามใช้ test) · บน Modal: volume 'hw-data' mount ที่ /data (/data/soda-bottles-4 · /data/hidden_eval_p10 · /data/t0_kit) และผลทั้งหมดเขียนลง ~/hw/results/ ขณะรัน · สัญญา metrics server (พอร์ต 9000 ใน container เปิดออกด้วย modal.forward): GET /metrics → JSON {utc, phase, nonce, tag, evidence_sha, gpus:[{index,util,mem_used,mem_total,temp,power}], train_log:[แถวล่าสุด], val_log:[...], eval_progress:{baseline:{done,errors,upstreams}, trained:{done,errors,upstreams}, total}} · POST /frame?name=<phase>_NNNN.jpg (body JPEG) → บันทึกที่ ~/evidence/evidence/live/timelapse/frames/<name> · POST /advance → ปล่อย gate ถัดไป · POST ทุกตัวต้องมี header X-Control-Token ที่ session พิมพ์ตอนเริ่ม

วางแผนเมื่อ 18/12/2026 21:25 · MAX_AGENTS 6 · บัญชี cyolo1, yolo1, yolo2 · ตัวปรับเวลา k (ยังไม่มี calib.json → k=1)

> แผนนี้ยังไม่ได้รันจริง — KC-QUEST เลือกบัญชีจากโควตา แล้วจำลองเวลาตาม dependency

## 1) โควตาของแต่ละบัญชี

| บัญชี | แพลน | ใช้ไป 5 ชม. | ใช้ไปสัปดาห์ | headroom | รีเซ็ต/หมดอายุ (ชม.) | U | slot | ที่มา |
|---|---|---|---|---|---|---|---|---|
| cyolo1 | go | 0% | 0% | **100%** | 720.0 | 0.032 | 3 | team.py quota |
| yolo1 | default | 1% | 82% | **18%** | 76.6 | 0.239 | 2 | team.py quota |
| yolo2 | default | 1% | 82% | **18%** | 76.6 | 0.239 | 2 | team.py quota |


## 2) DAG + สกิล + บัญชี

![DAG](dag.png)

**สายวิกฤต:** B01 → B03 → B04 → B08 → B10 → B11 · ยาว 8.7M tok

## 3) ตารางแจกงาน (เหตุผล KC-QUEST ทุกบล็อก)

| บล็อก | สกิล | ชื่อ | ขนาด · c | รอ | rank | บัญชี (บทบาท) | เริ่ม–จบ (นาที) | เหตุผล KC-QUEST |
|---|---|---|---|---|---|---|---|---|
| **B01** | ⚙️ cyolo | โครง Modal + คัดลอกฐานโค้ด | S · 0.6 | – | 8.7 | cyolo1 (ทำ) | 0.0–7.5 | ทำ: cyolo1 26.6 (U=0.032 F=0.002 S=0.984 S=0.7 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| B02 | ⚖️ debate | ตัดสินค่าเทรนให้จบใน 60 นาที | M · 1.5 | – | 8.1 | yolo1 (ตอบ), cyolo1 (ตอบ), yolo2 (ตัดสิน) | 0.0–22.5 | ตอบ: yolo1 38.3 (U=0.239 F=0.027 S=0.951 S=0.931 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 38.3 <br> ตอบ: cyolo1 22.0 (U=0.032 F=0.005 S=0.945 S=0.652 L=0.333) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% <br> ตัดสิน: yolo2 38.4 (U=0.239 F=0.008 S=0.978 S=0.931 L=0.0) · 0.45M ≈ 5ชม. 1.17% / สัปดาห์ 0.15% |
| **B03** | ⚙️ cyolo | กติกา R1–R4 (Python) + M1 split/DATA-CARD | M · 1.5 | B01 | 8.1 | cyolo1 (ทำ) | 7.5–26.2 | ทำ: cyolo1 21.4 (U=0.032 F=0.005 S=0.906 S=0.652 L=0.333) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| B06 | ⚙️ cyolo | Serving 2 GPU: FastAPI micro-batching + NGINX | M · 1.5 | B01 | 8.1 | cyolo1 (ทำ) | 7.5–26.2 | ทำ: cyolo1 17.5 (U=0.032 F=0.005 S=0.867 S=0.652 L=0.667) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| B09 | ⚙️ cyolo | Dashboard + timelapse + วิดีโอย้อนตรวจ สำหรับ Modal | M · 1.5 | B01 | 3 | cyolo1 (ทำ) | 22.5–41.2 | ทำ: cyolo1 10.7 (U=0.032 F=0.005 S=0.828 S=0.241 L=0.667) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| **B04** | 🧠 yolo | แก้สคริปต์เทรน: baseline.pt · conf · train-config | M · 1.5 | B01, B02, B03 | 6.6 | yolo2 (ทำ) | 26.2–38.7 | ทำ: yolo2 35.6 (U=0.239 F=0.027 S=0.939 S=0.759 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo1 35.2 |
| B05 | 🧠 yolo | M3/M4: วัด validation baseline vs trained | M · 1.5 | B03 | 6.6 | yolo1 (ทำ) | 26.2–38.7 | ทำ: yolo1 35.2 (U=0.239 F=0.028 S=0.912 S=0.759 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 30.0 |
| B07 | ⚙️ cyolo | C2–C4: วัดชุดลับ · loadgen · failover | M · 1.5 | B06 | 6.6 | cyolo1 (ทำ) | 26.2–45.0 | ทำ: cyolo1 17.8 (U=0.032 F=0.005 S=0.789 S=0.531 L=0.333) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| **B08** | 🔍 review | Modal session: recorder + phase + ทุกขั้นในเครื่องเดียว | L · 3 | B04, B05, B07 | 5.1 | yolo2 (ทำ), cyolo1 (ตรวจ) | 45.0–81.2 | ทำ: yolo2 32.4 (U=0.239 F=0.056 S=0.861 S=0.586 L=0.0) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo1 32.0 <br> ตรวจ: cyolo1 19.0 (U=0.032 F=0.003 S=0.766 S=0.41 L=0.0) · 0.90M ≈ 5ชม. 2.34% / สัปดาห์ 0.29% |
| **B10** | ⚙️ cyolo | RUNBOOK การรันบน Modal | S · 0.6 | B08 | 2.1 | cyolo1 (ทำ) | 81.2–88.7 | ทำ: cyolo1 15.1 (U=0.032 F=0.002 S=0.75 S=0.169 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| **B11** | 🧠 yolo | รวม + ทดสอบ static/CPU | M · 1.5 | B09, B10 | 1.5 | yolo1 (ทำ) | 88.7–101.2 | ทำ: yolo1 25.8 (U=0.239 F=0.029 S=0.873 S=0.172 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 25.1 |

## 4) Gantt แผน

![Gantt](gantt-plan.png)

## 5) รอบแจกงาน

| นาทีที่ | บล็อกที่เริ่ม |
|---|---|
| 0 | B01→cyolo1, B02→yolo1+cyolo1+yolo2 |
| 7.5 | B03→cyolo1, B06→cyolo1 |
| 22.5 | B09→cyolo1 |
| 26.2 | B07→cyolo1, B04→yolo2, B05→yolo1 |
| 45 | B08→yolo2+cyolo1 |
| 81.2 | B10→cyolo1 |
| 88.7 | B11→yolo1 |

## 6) สรุป

- บล็อก 11 · แจกได้ 11 · agent พร้อมกันสูงสุด 5/6
- เวลาประมาณ 101.2 นาที (แท่ง Gantt) · ไฟล์ผลของทีม: `/workspace/plans/coolercheck/app/`

ต่อไป: `dagplan.py export coolercheck` → `dagplan.py run coolercheck` → `dagplan.py report coolercheck`

## 7) บล็อกที่เสี่ยงที่สุด

**B08 · Modal session** เป็นบล็อกที่เสี่ยงที่สุด ด้วยเหตุผล 4 ข้อ:

1. อยู่บนสายวิกฤต (B01 → B03 → B04 → B08 → B10 → B11) และเป็นบล็อกขนาด L ความยาก 4 ซึ่งสูงที่สุดของแผน
2. เป็นจุดที่ทุกส่วนมาบรรจบกัน: recorder · phase · metrics server · gate · สคริปต์เทรน · วัดผล · serving · loadgen · failover ถ้าสัญญาระหว่างไฟล์ไม่ตรงกันจุดเดียว session จะล้มกลางทาง
3. ทดสอบจริงไม่ได้จนกว่าจะเปิด GPU และการเช่าต้องต่อเนื่อง 1 ครั้ง ข้อผิดพลาดที่หลุดไปถึงตอนรันจริงจึงมีราคาเป็นทั้งเงินและหลักฐาน (K3 · K5)
4. ถ้าเขียนผิดที่ลำดับ phase หรือการปิด recorder จะเสียคะแนนหลายข้อพร้อมกัน (M2a · C1–C4 · E)

การลดความเสี่ยงในแผน: ใช้สกิล `review` ให้ CLI อีกค่ายตรวจ (ผู้ทำ Claude · ผู้ตรวจ Codex) แก้ได้ 2 รอบ และให้ B11 ทดสอบ import + สัญญา metrics แบบไม่เรียก Modal

บล็อกเสี่ยงอันดับ 2 คือ **B04 · สคริปต์เทรน** เพราะช่วง `train` เกิน 60 นาทีได้ 0 คะแนน และ `baseline.pt` ต้องเป็น checkpoint จบ epoch 3 จริง จึงให้ B02 (debate) ตัดสินค่าเทรนก่อน

## 8) What-if: บัญชีหนึ่งโควตาหมดกลางทาง

**กรณี:** `yolo1` (Claude) ใช้โควตาถึงเกณฑ์หยุดรับงานของ agent-team (ค่าเริ่มต้น 80%) ระหว่างที่ B04 รันอยู่

| เรื่อง | ผล |
|---|---|
| บล็อกที่รันอยู่ | รันต่อจนจบรอบนั้น (agent-team ไม่ตัดงานกลางคัน) |
| บล็อก yolo ที่ยังไม่เริ่ม (B05 · B11 · ผู้ทำของ B08) | export ส่งเป็น "ฝั่ง yolo" ไม่ผูกบัญชี → agent-team ย้ายไป `yolo2` เอง |
| ถ้า `yolo2` ถึงเกณฑ์ด้วย | ไม่มีบัญชีฝั่ง Claude → บล็อก yolo เป็น `failed` และบล็อกที่รอมันเป็น `blocked` (agent-team ไม่ retry งานที่เสียโทเค็นไปแล้ว) |
| debate (B02) · review (B08) | ต้องมีทั้ง 2 ฝั่ง ถ้าฝั่ง Claude หมดทั้งหมดจะทำต่อไม่ได้ |
| เวลารวม | งานฝั่ง Claude ไปรวมที่บัญชีเดียว สายวิกฤตยาวขึ้นราว 10–15 นาที |

**วิธีกู้:** (1) รอรอบรีเซ็ตของโควตาแล้ว `team.py run <graph> --resume <run_id>` ซึ่งรันใหม่เฉพาะบล็อกที่ `failed`/`blocked` (2) ถ้ารอไม่ได้ ย้ายบล็อก yolo ไปฝั่ง Codex ด้วย `--set <บล็อก>.<field>=…` ตอน resume (3) ถ้ายอมใช้โควตาเพิ่ม ยกเกณฑ์ด้วย `--threshold`

> กรณีนี้เกิดขึ้นจริงตั้งแต่เริ่ม run (โควตารายสัปดาห์ของฝั่ง Claude อยู่ที่ 82% ≥ 80%) · ดูสิ่งที่เกิดและวิธีที่ใช้กู้ใน `REPORT.md`
