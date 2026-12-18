# System Design Document · CoolerCheck (โจทย์ 10 · แทร็ก A)

**ระบบ:** CoolerCheck — ระบบนับขวดเครื่องดื่มในตู้แช่ (`cola` · `fanta` · `sprite`)  
**แทร็ก:** A · YOLO11s Fine-tune (`soda-bottles` รุ่น 4) · FastAPI Micro-batching · NGINX `least_conn` + Passive Failover  
**ผู้สอบ:** ลำดับที่ 24 · รหัสพนักงาน `33634` · `ธนรัฐ ศรีหาผล` · **Repo:** `cwn-id24-track-a`  
**ป้ายเครื่อง (`STUDENT_TAG`):** `hw-24a-l278mu` (nonce `l278muwx838i` · SEED `1494100040`)  
**อ้างอิง:** [REQUIREMENTS.md](REQUIREMENTS.md) · [USER-STORIES.md](USER-STORIES.md) · `problems/10_coolercheck.md` · `README.md`

---

## 1. สถาปัตยกรรมระบบ (Architecture · Mermaid 1/4)

ระบบแบ่งเป็น 2 ฝั่งที่สื่อสารกันด้วย HTTP โดยตรง (**ไม่มี message broker**):
1. **เครื่องเรา (`hw/app/docker-compose.yml`)**: เว็บ Next.js (พอร์ต `3430`), PostgreSQL 16 (เก็บข้อมูลหลัก + Outbox Queue), Outbox Dispatcher, และชุดโหมดจำลอง (`nginx`, `mock-ai-0`, `mock-ai-1`)
2. **เครื่องเช่า GPU (`2 GPU` บน Vast.ai, โหมด `AI_MODE=gpu`)**: NGINX 1.27 (พอร์ต `8080`, พอร์ตเดียวที่เปิดออกอินเทอร์เน็ต) กระจายโหลดด้วย `least_conn` + Passive Failover ไปยัง FastAPI Micro-batching 8 process (`8101–8104` บน GPU 0 และ `8201–8204` บน GPU 1)

```mermaid
flowchart LR
    U["Browser / Playwright"] -->|"HTTP :3430"| WEB["Next.js Web (:3430) + Rule Engine (lib/rules.ts)"]

    subgraph LOCAL["Local Machine (docker-compose.yml)"]
        WEB <-->|"SQL + Advisory Lock"| DB["PostgreSQL 16 (Outbox + Audit Trail)"]
        WEB -->|"Save Uploads"| VOL["Volume: /data/uploads"]
        DISP["Outbox Dispatcher (G4 4:1, G5 Retry)"] <-->|"FOR UPDATE SKIP LOCKED"| DB
        DISP -->|"Read Images"| VOL
        MOCKNGX["Mock NGINX (:8080 least_conn + Failover)"]
        M0["mock-ai-0 (:8101)"]
        M1["mock-ai-1 (:8201)"]
        MOCKNGX --> M0
        MOCKNGX --> M1
        MOCKNGX -->|"access_log"| MLOG["hw/app/logs/nginx_access.log"]
    end

    subgraph GPU["Rented Node (2x GPU · Vast.ai · hw-24a-l278mu)"]
        NGX["NGINX 1.27 (:8080 least_conn + Failover)"]
        G0["GPU 0: FastAPI Micro-batch (:8101-:8104)"]
        G1["GPU 1: FastAPI Micro-batch (:8201-:8204)"]
        NGX -->|"CUDA_VISIBLE_DEVICES=0"| G0
        NGX -->|"CUDA_VISIBLE_DEVICES=1"| G1
        NGX -->|"log_format hw"| GLOG["results/serving/nginx_access.log"]
    end

    DISP -->|"AI_MODE=mock · HTTP + Bearer"| MOCKNGX
    DISP -->|"AI_MODE=gpu · HTTP + Bearer"| NGX
```

**หลักการออกแบบสำคัญ:**
- เครื่องที่เช่าไม่สามารถเรียกกลับมาหาเครื่องเราได้ → **Dispatcher เป็นฝ่ายเรียก NGINX เสมอ** (pull จาก PostgreSQL Outbox → push ผ่าน HTTP ไป NGINX)
- **กติกา R1–R4 และ G7 คิดที่ฝั่งเว็บ/Dispatcher เสมอ** (`web/lib/rules.ts` เป็น Single Source of Truth) ฝั่ง GPU/Mock คืนเฉพาะผลตรวจจับขวด 3 ยี่ห้อ (`cola`, `fanta`, `sprite`)
- สลับโหมดด้วย `.env`: `AI_MODE=mock` ชี้ `AI_BASE_URL=http://nginx:8080` · `AI_MODE=gpu` ชี้ `AI_BASE_URL=http://<VAST_IP>:<PORT>`

---

## 2. แบบจำลองข้อมูล (ER Diagram · Mermaid 2/4)

```mermaid
erDiagram
    UNITS |o--o{ USERS : assigns
    UNITS ||--o{ BATCHES : owns
    UNITS ||--o{ ITEMS : belongs_to
    USERS ||--o{ SESSIONS : holds
    USERS ||--o{ BATCHES : submits
    USERS ||--o{ OVERRIDES : performs
    BATCHES ||--|{ ITEMS : contains
    ITEMS ||--o{ DETECTIONS : produces
    ITEMS ||--o{ OVERRIDES : audited_by

    UNITS {
        text code PK
        text name
    }
    USERS {
        int id PK
        text username UK
        text password_hash
        text role
        text unit_code FK
    }
    SESSIONS {
        text token_hash PK
        int user_id FK
        timestamptz expires_at
    }
    BATCHES {
        uuid id PK
        text unit_code FK
        int submitted_by FK
        boolean urgent
        int item_count
        timestamptz created_at
    }
    ITEMS {
        uuid id PK
        uuid batch_id FK
        text unit_code FK
        date submit_date
        text original_filename
        text mime_type
        bigint size_bytes
        text storage_path
        boolean urgent
        text status
        text original_status
        bigint enqueue_order UK
        int seq
        int attempts
        int cnt_cola
        int cnt_fanta
        int cnt_sprite
        text x_upstream
        text x_request_id
        text last_error
        timestamptz created_at
        timestamptz picked_at
        timestamptz finished_at
    }
    DETECTIONS {
        bigint id PK
        uuid item_id FK
        text cls
        numeric conf
        int x1
        int y1
        int x2
        int y2
    }
    OVERRIDES {
        bigint id PK
        uuid item_id FK
        int edited_by FK
        text status_before
        text status_after
        text reason
        timestamptz edited_at
    }
    DISPATCHER_STATE {
        int id PK
        boolean paused
        int consecutive_urgent
        int next_seq
        timestamptz heartbeat_at
    }
    UPSTREAM_STATS {
        text upstream PK
        int response_count
        timestamptz last_response_at
        int fail_count
        timestamptz last_ok_at
        timestamptz last_fail_at
    }
```

**ดัชนีหลัก (Indexes) และข้อบังคับฐานข้อมูล:**
- `items_outbox_idx ON items (status, urgent DESC, created_at ASC, enqueue_order ASC) WHERE status = 'QUEUED'` — ให้ Dispatcher หยิบรายการด่วน/ปกติที่เก่าที่สุดได้แบบ `O(log N)`
- `items_unit_date_idx ON items (unit_code, submit_date, status)` — สำหรับคำนวณรายงานรายวัน G9–G11
- `items_created_desc_idx ON items (created_at DESC, id DESC)` — สำหรับหน้า `/results` แสดงรายการใหม่อยู่บน (≥ 300 แถวไม่แบ่งหน้า)
- `overrides` เป็นตาราง append-only และ `items.original_status` ถูกเขียนครั้งเดียวเมื่อได้ผลครั้งแรกจากโมเดล ไม่ถูกเขียนทับเมื่อหัวหน้าเขตขายแก้ผล (G8)
- `items.submit_date` คำนวณจาก `(now() AT TIME ZONE 'Asia/Bangkok')::date` เสมอ (G9)

---

## 3. ลำดับการทำงานของระบบ (Sequence Diagram · Mermaid 3/4)

```mermaid
sequenceDiagram
    actor S as Staff (U1/U2)
    participant W as Next.js Web (:3430)
    participant DB as PostgreSQL Outbox
    participant D as Outbox Dispatcher
    participant N as NGINX least_conn (:8080)
    participant G as FastAPI GPU 0/1 or Mock
    actor R as Reviewer

    S->>W: 1. POST /api/submit (files[], urgent)
    W->>W: 2. Validate G1 (1-30), G2 (JPG/PNG <=5MB), G3 (urgent <=5)
    W->>DB: 3. Advisory lock + Check G6 (P + n <= 200 if normal)
    alt G6 exceeded
        W-->>S: HTTP 429 + Retry-After header (0 rows saved)
    else Valid batch
        W->>DB: 4. INSERT batch + items (status=QUEUED, attempts=0, seq=NULL)
        W-->>S: HTTP 201 Created
    end

    loop Dispatcher Worker Loop (when not paused)
        D->>DB: 5. Claim next item via G4 4:1 (FOR UPDATE SKIP LOCKED)
        Note over D,DB: Assign seq on first claim only, set PROCESSING and attempts to 1
        loop While item has no result and attempts <= 3
            D->>N: 6. POST /v1/detect (Bearer AI_API_KEY, X-Attempt, file)
            N->>G: 7. least_conn forward (failover on error/timeout)
            alt HTTP 200 OK
                G-->>N: raw boxes (conf>=0.10) + answer (cola, fanta, sprite)
                N-->>D: 200 + X-Upstream + X-Request-Id
                D->>D: 8. Evaluate R1-R4 & G7 via lib/rules.ts
                D->>DB: 9. Save status, original_status, counts, detections, upstream_stats
            else Non-200 or Timeout (60s)
                N-->>D: 5xx / timeout
                D->>DB: 10. Record failure, retry same item if attempts < 3, else set ERROR
            end
        end
    end

    S->>W: 11. GET /results (own unit only)
    R->>W: 12. POST /api/results/:id/override (reason >= 10 chars)
    W->>DB: 13. INSERT overrides + UPDATE items.status (keep original_status)
    R->>W: 14. GET /report and /api/report/csv
```

---

## 4. แผนภาพสถานะของรายการ (State Diagram · Mermaid 4/4)

```mermaid
stateDiagram-v2
    [*] --> QUEUED : Batch passes G1, G2, G3, G6

    QUEUED --> PROCESSING : First claim under G4, assign seq and set attempts to 1

    PROCESSING --> PROCESSING : Failed send and attempts < 3, increment attempts and retry
    PROCESSING --> ERROR : Third send failed (G5)

    PROCESSING --> INVALID : T == 0 or T > 45 (R4, G7 highest priority)
    PROCESSING --> ALERT : 1 <= T <= 45 and (T < 10 or N == 0) (R1, R2)
    PROCESSING --> WARN : 1 <= T <= 45, no ALERT, and (10 <= T <= 19 or N in 1..2) (R1, R3)
    PROCESSING --> OK : 20 <= T <= 45 and N >= 3 (R1)

    OK --> OK : Reviewer override G8 (original_status preserved)
    OK --> WARN : Reviewer override G8
    OK --> ALERT : Reviewer override G8
    OK --> INVALID : Reviewer override G8

    WARN --> OK : Reviewer override G8
    WARN --> ALERT : Reviewer override G8
    WARN --> INVALID : Reviewer override G8

    ALERT --> OK : Reviewer override G8
    ALERT --> WARN : Reviewer override G8
    ALERT --> INVALID : Reviewer override G8

    INVALID --> OK : Reviewer override G8
    INVALID --> WARN : Reviewer override G8
    INVALID --> ALERT : Reviewer override G8

    ERROR --> [*] : Final (Staff may re-submit new item)
```

---

## 5. API Contract · Dispatcher ↔ NGINX ↔ Upstream

ใช้สัญญาเดียวกันทั้ง **โหมด GPU (`AI_MODE=gpu`)** และ **โหมดจำลอง (`AI_MODE=mock`)**

### 5.1 Endpoints

| Method & Path | ผู้ตอบ | Auth | วัตถุประสงค์ |
|---|---|---|---|
| `GET /lb/health` | NGINX เอง | ไม่ต้อง | ตรวจว่า NGINX เปิดรับที่พอร์ต `8080` → `200 {"status":"ok","service":"nginx"}` |
| `GET /health` | Upstream (`8101–8104`, `8201–8204` หรือ `mock-ai-0/1`) | ไม่ต้อง | ตรวจความพร้อมของแต่ละ process พร้อม `X-Upstream` |
| `POST /v1/detect` | NGINX → Upstream (`least_conn`) | `Authorization: Bearer <AI_API_KEY>` | รับภาพตู้แช่ 1 ไฟล์และคืนผลตรวจจับขวด 3 ยี่ห้อ |

### 5.2 Request (`POST /v1/detect`)

- **Headers:**
  - `Authorization: Bearer <AI_API_KEY>` (NGINX ตรวจค่า key ก่อนส่งต่อ ตอบ `401` เมื่อไม่มีหรือค่าไม่ตรง ส่วน Upstream ตรวจซ้ำ)
  - `Content-Type: multipart/form-data`
  - `X-Attempt: <1|2|3>` (Dispatcher ส่งเลขรอบความพยายาม เพื่อให้ `mock-ai-0` และ `mock-ai-1` ตอบกรณี `fail2` ได้สม่ำเสมอแม้โหลดบาลานซ์สลับ container)
  - `X-Item-Id: <uuid>` (สำหรับ trace ภายใน)
- **Body:** form field `file` = ไบต์ของภาพ JPG/PNG ต้นฉบับ (โหมด GPU ส่ง 1920 × 1080 โดยไม่ย่อก่อนส่ง ฝั่ง AI ย่อเป็น `imgsz` เอง) พร้อม `filename` ดั้งเดิม (เช่น `a9_f7_s5.jpg`)
- **Timeout:** ฝั่ง Dispatcher ตั้ง `60,000 ms` · ฝั่ง NGINX `proxy_connect_timeout 2s; proxy_send_timeout 30s; proxy_read_timeout 60s;`

### 5.3 Response (`200 OK`)

- **Response Headers (NGINX บังคับแนบด้วย `always`):**
  - `X-Request-Id: <32-hex-chars>` (`$request_id`)
  - `X-Upstream: <upstream_addr>` (`$upstream_addr` เช่น `127.0.0.1:8101` ในโหมด GPU หรือ `172.x.x.x:8101` ใน Docker Compose mock mode)
- **Response Body (JSON):**

```json
{
  "server": "gpu0-8101",
  "mode": "micro",
  "batch_size": 4,
  "queue_ms": 2.15,
  "model_ms": 18.42,
  "image": { "width": 1920, "height": 1080 },
  "raw": {
    "boxes": [
      { "cls": "coca-cola", "conf": 0.9134, "xyxy": [120, 240, 218, 496] },
      { "cls": "fanta", "conf": 0.8712, "xyxy": [310, 250, 412, 502] },
      { "cls": "sprite", "conf": 0.8540, "xyxy": [520, 260, 615, 510] }
    ],
    "conf_threshold": 0.25,
    "imgsz": 640
  },
  "answer": {
    "cola": 1,
    "fanta": 1,
    "sprite": 1
  }
}
```

- **ข้อกำหนด `raw` และ `answer` (แทร็ก A · CoolerCheck):**
  - `raw.boxes` เก็บทุกกรอบที่ `conf ≥ 0.10` (`conf` ทศนิยม 4 ตำแหน่ง, `cls` เป็น `"coca-cola"`, `"fanta"`, `"sprite"`, `xyxy` พิกเซลของภาพต้นฉบับ 1920 × 1080)
  - `raw.conf_threshold` อยู่ในช่วง `0.10–0.90` ใช้ค่าเดียวกันตลอดการวัด Baseline และโมเดลที่เทรน
  - `answer` นับเฉพาะกรอบที่ `conf ≥ raw.conf_threshold` แยก 3 คลาส (`cola`, `fanta`, `sprite`, จำนวนเต็ม `0–999`)
- **Error Responses:** `400` (ภาพอ่านไม่ได้), `401` (API key ขาด/ผิด), `413` (ไฟล์ใหญ่เกิน), `500` (inference ล้มเหลว หรือ mock `poison`/`fail2`), `502`/`503`/`504` (upstream ล้มหรือ timeout)

### 5.4 NGINX Configuration & Log Format (`hw-24a-l278mu`)

```nginx
log_format hw '$request_id|$msec|$upstream_addr|$upstream_response_time|$request_time|$status|$request_method|$uri|hw-24a-l278mu';
access_log /root/hw/results/serving/nginx_access.log hw;   # โหมดจำลอง: /var/log/nginx/nginx_access.log -> hw/app/logs/nginx_access.log
error_log  /root/hw/results/serving/nginx_error.log warn;

upstream detect_servers {
    zone detect_servers 64k;
    least_conn;
    server 127.0.0.1:8101 max_fails=1 fail_timeout=10s;
    server 127.0.0.1:8201 max_fails=1 fail_timeout=10s;
    server 127.0.0.1:8102 max_fails=1 fail_timeout=10s;
    server 127.0.0.1:8202 max_fails=1 fail_timeout=10s;
    server 127.0.0.1:8103 max_fails=1 fail_timeout=10s;
    server 127.0.0.1:8203 max_fails=1 fail_timeout=10s;
    server 127.0.0.1:8104 max_fails=1 fail_timeout=10s;
    server 127.0.0.1:8204 max_fails=1 fail_timeout=10s;
    keepalive 64;
}
```

- ใน `location /v1/`: ตั้ง `proxy_next_upstream error timeout non_idempotent;` + `add_header X-Request-Id $request_id always;` + `add_header X-Upstream $upstream_addr always;`
- โหมด Serving ทั้ง 3 แบบ (แทร็ก A):
  - `nginx_c1.conf`: upstream `127.0.0.1:8101` ตัวเดียว (GPU 0, `MAX_BATCH=1`)
  - `nginx_c2.conf`: upstream `127.0.0.1:8101` ตัวเดียว (GPU 0, `MAX_BATCH=32`, `MAX_WAIT_MS=5`)
  - `nginx.conf` (แบบที่ 3): 8 upstreams (`8101–8104` บน GPU 0 และ `8201–8204` บน GPU 1) + `least_conn` + Failover

---

## 6. การออกแบบ Outbox และ Dispatcher (G3 · G4 · G5 · G6)

### 6.1 G3 · ชุดงานด่วน (Urgent Batch)
- ฝั่ง `POST /api/submit` ตรวจสิทธิ์ (`staff1`/`staff2` เท่านั้น) และอ่าน flag `urgent` (boolean)
- หาก `urgent = true`: ใช้เพดาน `1 ≤ n ≤ 5` (หาก `BUG_MODE=1` ดู `BUGS-SECRET.md`) หากเกินให้ตอบ `400` ทันทีโดยไม่บันทึกแถวใด
- หาก `urgent = false`: ใช้เพดาน `1 ≤ n ≤ 30` (G1)
- ทุกไฟล์ในชุดถูกตรวจชนิดไฟล์ (magic bytes ของ JPEG `FF D8 FF` หรือ PNG `89 50 4E 47`) และขนาด `≤ 5,242,880` ไบต์ (G2) ก่อนเริ่ม `INSERT`

### 6.2 G6 · เพดานคิว 200 รายการและ HTTP 429
- ทำงานภายใน PostgreSQL transaction พร้อม `SELECT pg_advisory_xact_lock(101006)` เพื่อกัน race condition เมื่อ `staff1` และ `staff2` ส่งพร้อมกัน:
  1. หาก `urgent = true` → **ข้ามการตรวจ G6** (ไม่ถูกนับและไม่ถูกปฏิเสธ)
  2. หาก `urgent = false` → นับ `P = SELECT COUNT(*)::int FROM items WHERE urgent = false AND status IN ('QUEUED', 'PROCESSING')`
  3. ตรวจ `if (P + n > 200)`:
     - คำนวณ `excess = (P + n) - 200`
     - `retryAfter = Math.max(60, Math.ceil(excess / 8) * 60)`
     - `ROLLBACK` (ไม่บันทึกรายการใดและลบไฟล์ชั่วคราว)
     - ตอบ `HTTP 429 Too Many Requests` พร้อม header `Retry-After: <retryAfter>` และ JSON `{ "error": "คิวงานปกติเต็ม (เกิน 200 รูป)", "retry_after": retryAfter }`
  4. ชุดด่วนที่ผ่าน G1–G3 หรือชุดปกติที่ `P + n ≤ 200` → `INSERT` ลง `batches` และ `items` (สถานะ `QUEUED`) แล้ว `COMMIT`

### 6.3 G4 · การจัดลำดับคิว 4 : 1 และ `data-seq`
- ตาราง `dispatcher_state` (1 แถว `id = 1`) เก็บ `paused`, `consecutive_urgent`, `next_seq`
- ทุกรอบการหยิบงาน (claim transaction) ใช้ `SELECT ... FROM dispatcher_state WHERE id = 1 FOR UPDATE`:
  1. หาก `paused = true` → `COMMIT` และรอ 100 ms (ไม่หยิบงานใหม่)
  2. ตรวจว่ามีรายการปกติรออยู่หรือไม่: `EXISTS (SELECT 1 FROM items WHERE status = 'QUEUED' AND urgent = false)`
  3. ตัดสินใจเลือกกลุ่ม:
     - **กรณี A:** มีรายการปกติรออยู่ **และ** `consecutive_urgent >= 4` → เลือกรายการปกติที่เก่าที่สุด (`WHERE status = 'QUEUED' AND urgent = false ORDER BY created_at ASC, enqueue_order ASC FOR UPDATE SKIP LOCKED LIMIT 1`) แล้วตั้ง `consecutive_urgent = 0`
     - **กรณี B:** มิฉะนั้น ลองเลือกรายการด่วนที่เก่าที่สุดก่อน (`urgent = true`) → ถ้าเจอ เพิ่ม `consecutive_urgent = consecutive_urgent + 1` · ถ้าไม่เจอ เลือกรายการปกติที่เก่าที่สุดแล้วตั้ง `consecutive_urgent = 0`
  4. ทั้งสองกลุ่มเรียงตาม `created_at, enqueue_order` โดยกำหนด `enqueue_order` เพิ่มตามลำดับรับไฟล์ในชุด เมื่อหยิบครั้งแรกให้เพิ่ม `next_seq` ทีละ 1 ใช้ค่านั้นเป็น `seq` ตั้ง `status = 'PROCESSING'`, `attempts = 1` และ `picked_at = now()`
  5. `COMMIT` แล้วส่ง HTTP ออกไปนอก transaction (รองรับ concurrency 4–6 worker โดยลำดับ `data-seq` ถูก serialize อย่างแม่นยำใน claim transaction)

### 6.4 G5 · ลองซ้ำสูงสุด 3 ครั้ง และ Telemetry Failover
- Dispatcher ส่งคำขอ `POST /v1/detect` ไป `AI_BASE_URL` พร้อม header `Authorization: Bearer <AI_API_KEY>` และ `X-Attempt: <item.attempts>` (timeout 60 วินาที)
- เก็บ `X-Request-Id` และ `X-Upstream` ตามที่ NGINX ส่งจริงทั้งเมื่อสำเร็จและล้มเหลว (ถ้าไม่ได้รับ header ให้เว้นว่าง)
- อัปเดต `upstream_stats`: แยกที่อยู่ตามลำดับใน `X-Upstream` จับคู่สถานะรายครั้งจาก `$upstream_status` และ `$upstream_header_time` แต่ละ upstream ที่ตอบ HTTP เพิ่ม `response_count` และอัปเดต `last_response_at` ตั้ง `last_ok_at` เมื่อสำเร็จ หรือ `last_fail_at` เมื่อคำขอล้มเหลว
- **เมื่อสำเร็จ (HTTP 200 และแปลง JSON ได้):**
  - เรียก `evaluateStatus({ cola, fanta, sprite })` จาก `web/lib/rules.ts` (R1–R4 + G7)
  - บันทึก `status = computed`, `original_status = computed`, `cnt_cola`, `cnt_fanta`, `cnt_sprite`, `detections`, `finished_at = now()`
- **เมื่อล้มเหลว (HTTP ≠ 200 หรือ timeout 60s หรือ network error):**
  - หาก `attempts < 3`: บันทึก `last_error` คงสถานะ `PROCESSING` เพิ่ม `attempts` ในฐานข้อมูลก่อนส่งซ้ำ แล้วส่ง `X-Attempt` ตามเลขใหม่นั้น รอบลองซ้ำคง `seq` และตัวนับ G4 ไว้
  - หาก `attempts >= 3`: ตั้ง `status = 'ERROR'`, `original_status = 'ERROR'`, `finished_at = now()` ไม่มีการลองครั้งที่ 4 ผู้ส่งงานส่งภาพใหม่ได้เป็นรายการใหม่

### 6.5 การคำนวณ `data-state` ของ `upstream-row` บนหน้า `/telemetry`
- สำหรับแต่ละ upstream ใน `upstream_stats`:
  - `data-upstream` = ค่าเดียวกับ `X-Upstream`
  - `data-count` = `response_count` ตั้งแต่ reset ล่าสุด
  - `data-state` = `"down"` เมื่อ **(ก)** คำขอล่าสุดที่ส่งไป upstream นี้ล้มเหลว (`last_fail_at > last_ok_at` หรือไม่เคย `ok` เลยแต่มี `fail`) **หรือ (ข)** ไม่มีคำตอบจาก upstream นี้ใน 30 วินาทีล่าสุดตาม `last_response_at` ขณะที่ upstream อื่นมีคำตอบในช่วงนั้น · มิฉะนั้นเป็น `"up"`

---

## 7. ข้อกำหนดของเว็บเพื่อการตรวจ (ครบ 5 ส่วน)

### ส่วนที่ 1 · การเปิดระบบ

```bash
cd hw/app
cp .env.example .env
docker compose up -d --build
```

- หลังคำสั่งที่ 3 จบ `GET http://127.0.0.1:3430/api/health` ต้องตอบ `200` พร้อม `{"status":"ok"}` ภายใน **600 วินาที** โดยไม่ต้องแก้ไฟล์ใด
- ค่าใน `hw/app/.env.example` (โหมดจำลอง):
  - `AI_MODE=mock`
  - `AI_BASE_URL=http://nginx:8080`
  - `AI_API_KEY=hw-mock-api-key`
  - `ENABLE_TEST_API=1`
  - `TEST_KEY=hw-test-key`
  - `BUG_MODE=0`
  - `MOCK_DELAY_MS=200`
  - `STUDENT_TAG=hw-24a-l278mu`
  - `VAST_INSTANCE_ID=` (ว่างในโหมด mock, ใส่ id ในโหมด GPU)
  - `TZ=Asia/Bangkok`
- ชื่อ service ใน `docker-compose.yml` ตรงตามข้อกำหนด: `web`, `db`, `nginx`, `mock-ai-0`, `mock-ai-1`
- NGINX ของโหมดจำลองใช้ `least_conn` + Failover (`max_fails=1 fail_timeout=10s`, `proxy_next_upstream error timeout non_idempotent`) และเขียนล็อกด้วย `log_format hw` ลง `hw/app/logs/nginx_access.log` (mount ออกมานอก container)
- ชุดขนาด 30 รายการต้องได้สถานะสุดท้ายครบภายใน **60 วินาที**

### ส่วนที่ 2 · บัญชีทดสอบ

รหัสผ่านของทุกบัญชีคือ `Hw-test-pass` (ใช้ได้เฉพาะโหมดจำลอง · seed อัตโนมัติตอนเริ่มระบบ):

| ชื่อผู้ใช้ | บทบาท (`role`) | หน่วยงาน (`unit`) | ในเรื่อง CoolerCheck | สิทธิ์ |
|---|---|---|---|---|
| `staff1` | `staff` (ผู้ส่งงาน) | `U1` | พนักงานขายเขตเหนือ | `/submit`, `/results` (เฉพาะ `U1`) |
| `staff2` | `staff` (ผู้ส่งงาน) | `U2` | พนักงานขายเขตใต้ | `/submit`, `/results` (เฉพาะ `U2`) |
| `reviewer1` | `reviewer` (ผู้ตรวจทาน) | ทุกหน่วยงาน (`NULL`) | หัวหน้าเขตขาย | `/results` (ทุกเขต + แก้ผล), `/report` (+ CSV) |
| `admin1` | `admin` (ผู้ดูแลระบบ) | — (`NULL`) | เจ้าหน้าที่ไอที | `/telemetry` เท่านั้น |

### ส่วนที่ 3 · ตัวประมวลผลจำลองและ API สำหรับทดสอบ

- **`mock-ai-0` และ `mock-ai-1`:**
  - ใช้ API contract เดียวกับฝั่ง GPU (`GET /health`, `POST /v1/detect`, ตรวจ `Authorization: Bearer <AI_API_KEY>`)
  - ใช้เวลา `MOCK_DELAY_MS` มิลลิวินาทีต่อรายการ (ค่าเริ่มต้น 200 ms)
  - อ่านผลจากชื่อไฟล์หลังตัด path และนามสกุล (อนุญาตข้อความต่อท้าย เช่น `a9_f7_s5_a.jpg`):
    1. ชื่อไฟล์มีคำว่า `poison` (case-insensitive) → ตอบ HTTP `500` ทุกครั้ง
    2. ชื่อไฟล์มีคำว่า `fail2` (case-insensitive) → อ่าน `X-Attempt`: รอบ 1 และ 2 ตอบ HTTP `500`, รอบ ≥ 3 ตอบ HTTP `200` ปกติ
    3. แยกจำนวนขวดด้วย regex `^a([0-9]+)_f([0-9]+)_s([0-9]+)` หากไม่ตรงรูปแบบหรือค่าใดเกิน `999` → ใช้ค่าตั้งต้น **`a8_f8_s8`** (`{"cola": 8, "fanta": 8, "sprite": 8}` → `OK`)
    4. สร้าง `raw.boxes` ตามจำนวน `answer` (`cls` เป็น `coca-cola`, `fanta`, `sprite` ด้วย `conf: 0.9000` ≥ `conf_threshold: 0.25`)
- **API ทดสอบ** (เปิดเมื่อ `ENABLE_TEST_API=1` · ต้องมี header `X-Test-Key: hw-test-key`, ถ้าไม่ตรงตอบ `403`):

| API | ผล |
|---|---|
| `POST /api/test/reset` | ล้างรายการ ผล และรายงานทั้งหมด คงบัญชีผู้ใช้ · ตั้ง Dispatcher เป็นทำงาน (`paused=false`, `consecutive_urgent=0`) · ตั้งเลข `data-seq` กลับเป็น `0` |
| `POST /api/test/dispatcher` body `{"paused": true}` หรือ `{"paused": false}` | หยุดหรือเปิด Dispatcher (ใช้ทดสอบ G4 และ G6: หยุด → ส่งชุด → เปิด) |

### ส่วนที่ 4 · หน้าเว็บ, `data-testid` และแอตทริบิวต์ `data-*`

| หน้า | เส้นทาง | `data-testid` ที่ต้องมี | ข้อกำหนดเพิ่มเติม |
|---|---|---|---|
| เข้าสู่ระบบ | `/login` | `login-username` · `login-password` · `login-submit` · `login-error` | รหัสผิดแสดงข้อความใน `login-error` |
| ส่งงาน | `/submit` | `submit-files` (`<input type="file" multiple>`) · `submit-urgent` (checkbox) · `submit-send` · `submit-error` | ผิด G1/G2/G3/G6 ปฏิเสธทั้งชุดและแสดงใน `submit-error` ไม่บันทึกแถวใด (G6 ตอบ HTTP 429 + `Retry-After`) |
| ผล | `/results` | `result-row` (1 แถว/รายการ) · ในแถวมีปุ่ม `override-open` (เห็นเฉพาะ `reviewer1`) | หน้าเดียวไม่แบ่งหน้า (≥ 300 แถว), รายการใหม่อยู่บน |
| แก้ผล | กล่องโต้ตอบใน `/results` | `override-status` (`<select>`) · `override-reason` · `override-submit` · `override-error` | เหตุผล < 10 ตัวอักษร (หลัง trim) แสดงใน `override-error` |
| รายงานรายวัน | `/report` | `report-date` (`<input type="date">`) · `report-row` (1 แถว/เขต) · `report-export-csv` | เปิดมาเป็นวันนี้ตามเวลา `Asia/Bangkok` · `total = OK + WARN + ALERT + INVALID + ERROR` |
| สถานะระบบ | `/telemetry` | `telemetry-pending` (จำนวนรายการปกติ `QUEUED` + `PROCESSING`) · `upstream-row` (1 แถว/upstream) | อัปเดตสด |
| ทุกหน้า | Footer | `build-stamp` | แสดง `STUDENT_TAG` · `AI_MODE` · short commit · เวลา UTC เซิร์ฟเวอร์ (+ Vast instance id ในโหมด GPU) |

**แอตทริบิวต์บังคับ:**
- `result-row`: `data-item` (ชื่อไฟล์เดิม) · `data-unit` (`U1`/`U2`) · `data-urgent` (`true`/`false`) · `data-status` · `data-original-status` · `data-seq` (เลขลำดับที่ Dispatcher หยิบครั้งแรก เริ่มที่ 1 เพิ่มทีละ 1 ทั้งระบบ · ว่างเมื่อยังไม่ถูกหยิบ) · `data-attempts` (`0`–`3`) · `data-upstream` · `data-request-id`
- `report-row`: `data-unit` (`U1`/`U2`) · `data-ok-rate` (เช่น `60.0` หรือ `NA`) · `data-alert` (`red`/`none`) · `data-total` · `data-n-ok` · `data-n-warn` · `data-n-alert` · `data-n-invalid` · `data-n-error`
- `upstream-row`: `data-upstream` (ค่าเดียวกับ `X-Upstream`) · `data-state` (`up`/`down`) · `data-count` (จำนวนคำตอบที่ได้จาก upstream นี้ตั้งแต่ reset)
- ผู้ใช้ที่ไม่มีสิทธิ์เข้าหน้าใด ต้องถูกพากลับ `/login` หรือได้รหัส `403`

### ส่วนที่ 5 · สิ่งที่ชุดทดสอบของผู้สอนตรวจ (หมวด V · 22 คะแนน · K14)

| รหัส | ทดสอบอะไร | กติกา | คะแนน | กลไกที่ออกแบบรองรับ |
|---|---|---|---|---|
| **V1** | เปิดระบบได้ · `/api/health` · ล็อกอินครบ 4 บัญชี · รหัสผิดเข้าไม่ได้ · รายการปกติได้ `OK` | — | 1 | `docker-compose.yml` พอร์ต 3430 · auto-migrate + seed · `/api/auth/login` · `mock-ai` |
| **V2** | กติกา R1 สต็อกรวมที่ค่าขอบ 3 จุด (`T = 9, 10, 11` และ `T = 19, 20, 21`) | R1 | 2 | `web/lib/rules.ts` (`evaluateStatus`) |
| **V3** | กติกา R2 ยี่ห้อหมดที่ค่าขอบ 3 จุด (`N = 0, 1, 2`) | R2 | 2 | `web/lib/rules.ts` (`N === 0 → ALERT`) |
| **V4** | กติกา R3 ยี่ห้อใกล้หมดที่ค่าขอบ 3 จุด (`N = 2, 3, 4`) | R3 | 2 | `web/lib/rules.ts` (`N === 1 \|\| N === 2 → WARN`) |
| **V5** | กติกา R4 ภาพใช้ไม่ได้ที่ค่าขอบ 3 จุด (`T = 0, 1, 2` และ `T = 44, 45, 46`) | R4 | 2 | `web/lib/rules.ts` (`T === 0 \|\| T > 45 → INVALID`) |
| **V6** | รายการที่เข้าหลายเงื่อนไขได้สถานะตามลำดับ (`a0_f0_s0`, `a30_f15_s1`) | G7 | 1 | `INVALID > ALERT > WARN > OK` ใน `evaluateStatus()` |
| **V7** | ขนาดชุด 30 และ 31 · ขนาดรายการพอดี 5 MB และเกิน 1 ไบต์ | G1 · G2 | 1 | ตรวจแบบ atomic ก่อนบันทึกใน `POST /api/submit` |
| **V8** | ชุดด่วน 5 รายการรับ · 6 รายการปฏิเสธ · `data-urgent` ถูก | G3 | 1 | ตรวจ `MAX_URGENT_BATCH = 5` ใน `web/lib/rules.ts` |
| **V9** | หยุด Dispatcher → ส่งปกติ 10 และด่วน 5+5 → เปิด → ตรวจ `data-seq` ไม่มีด่วนติดกันเกิน 4 ขณะมีปกติรอ และด่วนทุกรายการถูกหยิบก่อนปกติรายการที่ 3 | G4 | 1 | `POST /api/test/dispatcher` + serialized claim ใน `dispatcher_state` |
| **V10** | `fail2` ได้ผลปกติ `data-attempts=3` · `poison` ได้ `ERROR` `data-attempts=3` · รายการอื่นในชุดได้ผลครบ | G5 | 1 | Header `X-Attempt` + retry loop สูงสุด 3 ครั้ง |
| **V11** | หยุด Dispatcher → ค้าง 200 รับ · รายการที่ 201 ได้ 429 + `Retry-After: 60` · ชุดด่วนยังรับ | G6 | 1 | `pg_advisory_xact_lock` + `max(60, ceil((P+n-200)/8)*60)` |
| **V12** | การแก้ผล: สิทธิ์ `reviewer1` · เหตุผล 9 · 10 · 11 ตัวอักษร · สถานะเดิมยังอยู่ | G8 | 1 | `[...reason.trim()].length >= 10` + append-only `overrides` |
| **V13** | อัตราปกติและสีแดงที่ค่าขอบ 3 จุด (`59.9`, `60.0`, `60.1`) · ไม่นับ `INVALID` · เปลี่ยนตามการแก้ผล (1) · ไฟล์ CSV คอลัมน์ถูกและตัวเลขตรงกับ `report-row` (1) | G9 · G10 · G11 | 2 | `rate10 = floor((2000*OK + D)/(2*D)) < 600` + `/api/report/csv` 9 คอลัมน์ |
| **V14** | `staff2` ไม่เห็นรายการของ `U1` · `admin1` ส่งงานและแก้ผลไม่ได้ · `staff1` เปิด `/telemetry` ไม่ได้ | G12 | 1 | `lib/access.ts` ตรวจทั้ง middleware/page และทุก API |
| **V15** | ส่ง 30 รายการ → `upstream-row` 2 แถว `data-count > 0` ทั้งคู่ และ `nginx_access.log` มี upstream 2 ที่อยู่ | — | 1 | NGINX `least_conn` + `mock-ai-0`/`mock-ai-1` + `upstream_stats` |
| **V16** | `docker compose stop mock-ai-1` → รอ 10 วินาที → ส่ง 20 รายการ → ได้สถานะสุดท้ายที่ไม่ใช่ `ERROR` ครบ 20 | — | 1 | `proxy_next_upstream error timeout non_idempotent` + `max_fails=1 fail_timeout=10s` |
| **V17** | เปิดเว็บด้วย `BUG_MODE=1` แล้วชุดทดสอบของผู้สอนไม่ผ่านอย่างน้อย 3 กติกา (ในกลุ่ม R1–R4 และ G3–G6) | — | 1 | `web/lib/rules.ts` ฝังบั๊กค่าขอบ 3 จุด (R1, R4, G3) ตาม `BUGS-SECRET.md` |
