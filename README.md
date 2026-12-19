```text
แบบทดสอบจบการศึกษา Teaching CWN

ชื่อ-นามสกุล: ธนรัฐ ศรีหาผล
รหัสพนักงาน: 33634
เลขผู้สอบ: 24
repository นี้: แทร็ก A ข้อ 10 CoolerCheck

แทร็ก A: ข้อ 10 CoolerCheck
github.com/Thanarat-DS/cwn-id24-track-a

แทร็ก B: ข้อ 5 SupportTriage
github.com/Thanarat-DS/cwn-id24-track-b
```

# ข้อ 10 · CoolerCheck (Track A) — Teaching CWN Final Homework

- **ชื่อ-นามสกุล:** ธนรัฐ ศรีหาผล
- **รหัสพนักงาน:** 33634
- **เลขผู้สอบ:** 24
- **แทร็ก / ข้อ:** Track A · ข้อ 10 (`CoolerCheck`)
- **GitHub Repo / Branch:** [github.com/Thanarat-DS/cwn-id24-track-a](https://github.com/Thanarat-DS/cwn-id24-track-a) · `main`
- **ประเภทอินพุต:** ภาพชั้นตู้แช่เครื่องดื่ม
- **โมเดลหลัก:** YOLO11s (Fine-tune 3 คลาส: cola / fanta / sprite)
- **Dataset:** Roboflow soda bottles v4 (train 1,547 · validation 486 · ไม่ใช้โฟลเดอร์ `test/`)

---

## ผลจากการรันจริงบน GPU (19 ธ.ค. 2569)

รันครั้งเดียวต่อเนื่องบน Modal `L4:2` · tag `hw-24a-l278mu` · รายละเอียดใน [`hw/DELIVERY.md`](hw/DELIVERY.md)

| เรื่อง | ผล | หลักฐาน |
|---|---|---|
| สถานะตรงบน validation 486 ภาพ | **96.3%** (Baseline 59.5%) | [COMPARE](hw/results/train/COMPARE.md) |
| ชุดวัดผลลับ 200 ภาพ | ตอบครบ ไม่มี error | [predictions.jsonl](hw/results/quality/predictions.jsonl) |
| ความจุภายใต้ SLO | **96 คนพร้อมกัน** บน 2 GPU | [SERVING](hw/results/serving/SERVING.md) |
| Failover | หยุด GPU 1 กลางทาง ไม่มี error | [SERVING](hw/results/serving/SERVING.md#failover) |
| ค่าเครื่อง | $3.37 | [cost](hw/results/cost.md) |

---

## 1. โครงสร้างโฟลเดอร์

```text
cwn-id24-track-a/
├── README.md                    # คู่มือติดตั้งและรันข้อ 10 (CoolerCheck)
├── submission.json              # ข้อมูลผู้สอบ (ตรงกับหัว README นี้)
└── hw/
    ├── PROMPTS.md               # รวมพรอมต์ทุกขั้น (Phase A → B → W → D → M → C → E)
    ├── docs/                    # เอกสารระยะ A (A1–A4)
    │   ├── USER-STORIES.md      # ≥ 15 User Stories (Must / Should / Could)
    │   ├── REQUIREMENTS.md      # FR + BR (G1–G12, R1–R4 ค่าขอบ 3 จุด) + NFR
    │   ├── DESIGN.md            # สถาปัตยกรรม PostgreSQL Outbox + NGINX + 2-GPU Serving
    │   ├── TEST-DATA.md         # ตารางชุดข้อมูลทดสอบค่าขอบ
    │   └── BUGS-SECRET.md       # รายการ 3 บั๊กสำหรับ BUG_MODE=1 (V17)
    ├── app/                     # เว็บแอป Full-Stack + สคริปต์ฝั่ง GPU
    │   ├── docker-compose.yml   # db (PostgreSQL) + web (Next.js :3430) + nginx + mock-ai-0/1
    │   ├── .env.example         # ค่าเริ่มต้น AI_MODE=mock (สำหรับตรวจ V1–V17)
    │   ├── nginx/nginx.conf     # least_conn + failover + log_format hw
    │   ├── mock-ai/             # โมเดลจำลอง 2 ตัวสำหรับทดสอบ V1–V17
    │   ├── web/                 # Next.js 15 App (/login, /submit, /results, /report, /telemetry)
    │   └── ai/                  # สคริปต์ฝั่ง GPU (train / serve / eval / loadgen)
    ├── test/                    # Charter · Test Plan · Test Report · Bug Hunt · ชุดทดสอบ Playwright (e2e/)
    ├── evidence/gif/            # GIF 1 ไฟล์ต่อ 1 Test Case
    ├── plan/ · agent-team/      # แผน DAG และบันทึกการทำงานของทีม AI
    └── results/                 # ผลเทรน คุณภาพ Serving และค่าใช้จ่ายจากการรันจริง
```

---

## 2. กติกาธุรกิจสำคัญ (Business Rules)

- **กติกาเฉพาะข้อ (R1–R4):** R1 สต็อกรวมต่ำ · R2 ยี่ห้อหมด (=0 ALERT) · R3 ยี่ห้อใกล้หมด (WARN) · R4 ภาพใช้ไม่ได้ (INVALID)
- **ลำดับความสำคัญสถานะ (G7):** `INVALID > ALERT > WARN > OK`
- **เกณฑ์สีแดงรายงานรายวัน (G10):** อัตราปกติ `OK ÷ (OK + WARN + ALERT)` ต่ำกว่า **`60.0%`**
- **กติกากลาง (G1–G12):** ชุดปกติ ≤ 30 รายการ · งานด่วน ≤ 5 รายการ (ลัดคิว 4:1) · ลองซ้ำสูงสุด 3 ครั้ง · คิวปกติสูงสุด 200 (เกินตอบ `429 Retry-After: 60`) · แก้ผลต้องกรอกเหตุผล ≥ 10 ตัวอักษร · แยกสิทธิ์ 3 บทบาท (`staff / reviewer / admin`)

---

## 3. สิ่งที่ต้องติดตั้ง (Prerequisites & Libraries)

### 3.1 เครื่องมือพื้นฐาน
- **Docker Desktop** (สำหรับรัน PostgreSQL + NGINX + Next.js + Mock AI)
- **Node.js ≥ 20** (สำหรับรัน Unit Test, Playwright E2E และพัฒนาเว็บ)
- **Python 3.11 / 3.12** (สำหรับเทรน/ประเมินผล AI และรัน Modal CLI)
- **ffmpeg** และ **gifsicle** (แปลงวิดีโอของ Playwright เป็น GIF)

### 3.2 ติดตั้งชุดทดสอบ Playwright
```bash
cd hw/test/e2e
npm install
npx playwright install chromium
```

### 3.3 ติดตั้งฝั่ง GPU
ไลบรารีเทรนและ Serving อยู่ใน image ที่ Modal สร้างจาก `hw/app/ai/modal/common.py` บนเครื่องผู้รันติดตั้งเฉพาะ CLI
```bash
python3 -m pip install modal
modal setup
```

---

## 4. ขั้นตอนการรันระบบ (Run Guide)

### 4.1 รันทั้งระบบด้วย Docker Compose (โหมดตรวจคะแนน `AI_MODE=mock`)
```bash
cd hw/app
cp .env.example .env
docker compose up -d --build

# เช็คสถานะระบบ (ต้องได้ {"status":"ok"})
curl http://localhost:3430/api/health
# เปิดเว็บ: http://localhost:3430
```
- ปิดระบบเมื่อใช้งานเสร็จ:
```bash
docker compose down -v
```

### 4.2 รันทดสอบ `BUG_MODE=1` (สำหรับข้อ `V17`)
```bash
cd hw/app
BUG_MODE=1 docker compose up -d --build
```

### 4.3 รันชุดทดสอบ
```bash
# กติกา R1–R4
node --test hw/test/rules-explain.test.mjs
# Playwright ทุก Test Case พร้อมอัด GIF (ต้องเปิดเว็บตามข้อ 4.1 ก่อน)
cd hw/test/e2e && node run.mjs --gif
```

### 4.4 ต่อเว็บกับโมเดลบนเครื่อง GPU
ตั้งค่าใน `hw/app/.env` แล้วสั่ง `docker compose up -d web` ใหม่ ห้าม commit ไฟล์ `.env`
```env
AI_MODE=gpu
AI_BASE_URL=<ที่อยู่ NGINX ที่ session พิมพ์ออกมา>
AI_API_KEY=<กุญแจของ session>
```

### 4.5 เทรน วัดผล และเปิด Serving บน 2 GPU
ใช้ Modal แทน Vast.ai ตามที่ผู้สอนอนุญาต ทุกขั้นรันต่อเนื่องในเครื่องเดียว (`L4:2`) ขั้นตอนเต็มอยู่ใน [`hw/app/RUNBOOK-MODAL.md`](hw/app/RUNBOOK-MODAL.md)
```bash
cd hw/app
modal run --detach ai/modal/session.py --gate-timeout-min 60
```

---

## 5. บัญชีทดสอบ (รหัสผ่านทุกบัญชี: `Hw-test-pass`)
| บัญชี | บทบาท (Role) | หน่วยงาน | หน้าที่มีสิทธิ์เข้าถึง |
|---|---|---|---|
| `staff1` | ผู้ส่งงาน (`staff`) | `U1` | `/submit`, `/results` (เห็นเฉพาะ `U1`) |
| `staff2` | ผู้ส่งงาน (`staff`) | `U2` | `/submit`, `/results` (เห็นเฉพาะ `U2`) |
| `reviewer1` | ผู้ตรวจทาน (`reviewer`) | ทุกหน่วย | `/results` (แก้ผลได้), `/report` (+ Export CSV) |
| `admin1` | ผู้ดูแลระบบ (`admin`) | — | `/telemetry` อย่างเดียว |

---

## 6. เอกสารในโปรเจกต์

| ส่วน | ที่อยู่ |
|---|---|
| พรอมต์ทุกขั้น | [`hw/PROMPTS.md`](hw/PROMPTS.md) |
| Requirement และ Design (ระยะ A) | [`hw/docs/`](hw/docs/) |
| แผนงานและรายงานทีม AI (ระยะ B) | [`hw/plan/`](hw/plan/) · [`hw/agent-team/`](hw/agent-team/) |
| เว็บ + สคริปต์ฝั่ง GPU | [`hw/app/`](hw/app/) |
| ผลเทรน คุณภาพ และ Serving | [`hw/results/`](hw/results/) |
| การทดสอบ (ระยะ D) | [`hw/test/`](hw/test/) |
| รายงานส่งมอบ | [`hw/DELIVERY.md`](hw/DELIVERY.md) |

หลักฐานสดอยู่บน branch `evidence-live` · weights อยู่ใน Release `hw-final`
