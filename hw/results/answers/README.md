# คำตอบของ AI แต่ละขั้น

ไฟล์ `B2-Bxx.md` คือคำตอบสุดท้ายของ agent ในบล็อกนั้น คัดลอกจาก `agent-team/out/` โดยไม่แก้ข้อความ (ฉบับร่างและผลตรวจแต่ละรอบอยู่ในโฟลเดอร์เดิม) พรอมต์ของแต่ละขั้นอยู่ใน [`PROMPTS.md`](../../PROMPTS.md)

| ไฟล์ | ขั้น | งาน |
|---|---|---|
| [`B2-B01.md`](B2-B01.md) | B2 | โครง Modal + คัดลอกฐานโค้ด |
| [`B2-B02.md`](B2-B02.md) | B2 | ตัดสินค่าเทรนให้จบใน 60 นาที |
| [`B2-B03.md`](B2-B03.md) | B2 | กติกา R1–R4 (Python) + M1 split/DATA-CARD |
| [`B2-B04.md`](B2-B04.md) | B2 | แก้สคริปต์เทรน: baseline.pt · conf · train-config |
| [`B2-B05.md`](B2-B05.md) | B2 | M3/M4: วัด validation baseline vs trained |
| [`B2-B06.md`](B2-B06.md) | B2 | Serving 2 GPU: FastAPI micro-batching + NGINX |
| [`B2-B07.md`](B2-B07.md) | B2 | C2–C4: วัดชุดลับ · loadgen · failover |
| [`B2-B08.md`](B2-B08.md) | B2 | Modal session: recorder + phase + ทุกขั้นในเครื่องเดียว |
| [`B2-B09.md`](B2-B09.md) | B2 | Dashboard + timelapse + วิดีโอย้อนตรวจ สำหรับ Modal |
| [`B2-B10.md`](B2-B10.md) | B2 | RUNBOOK การรันบน Modal |
| [`B2-B11.md`](B2-B11.md) | B2 | รวม + ทดสอบ static/CPU |
| [`PLAN-REVIEW.md`](../../test/PLAN-REVIEW.md) | D3 | ผลตรวจไขว้ Test Plan โดย Codex พร้อมผลการแก้ |
