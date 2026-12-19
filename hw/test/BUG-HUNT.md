# Bug Hunt · CoolerCheck (โจทย์ 10 · แทร็ก A)

**จับได้ 3 จาก 3 ข้อ** ด้วยชุดทดสอบเดิมโดยไม่ได้แก้ให้เข้ากับบั๊ก และยังไม่ได้เปิดดู `../docs/BUGS-SECRET.md`

| รายการ | ค่า |
|---|---|
| เว็บที่ทดสอบ | `http://127.0.0.1:3440` · `BUG_MODE=1` · โค้ดชุดเดียวกับรอบสุดท้ายใน [TEST-REPORT.md](TEST-REPORT.md) |
| เวลารัน | 2026-12-19 18:03:50 ถึง 2026-12-19 18:10:11 (Asia/Bangkok) |
| ผล | รัน 73 ข้อ ผ่าน 70 ไม่ผ่าน 3 |
| หลักฐาน | [`evidence/bughunt/results.json`](evidence/bughunt/results.json) และภาพหน้าจอของข้อที่ไม่ผ่าน |

## ข้อที่จับได้

| ข้อ | กติกา | Test Case ที่จับได้ | ค่าที่ต้องได้ | ค่าที่ได้จริง | สรุปบั๊กจากอาการ |
|---|---|---|---|---|---|
| 1 | G3 ชุดด่วนไม่เกิน 5 | [TC-G3-3](evidence/bughunt/TC-G3-3.png) | ชุดด่วน 6 รูปถูกปฏิเสธ บันทึก 0 รายการ | จำนวนรายการที่บันทึก: คาด 0 ได้ 6 | เพดานของชุดด่วนเลื่อนจาก 5 เป็นอย่างน้อย 6 |
| 2 | R1 จำนวนขวดรวม | [TC-R1-5](evidence/bughunt/TC-R1-5.png) | T = 20 ได้ `OK` | สถานะ: คาด ["OK","OK"] ได้ ["WARN","WARN"] | เส้น `WARN` รวมค่า 20 เข้าไปด้วย |
| 3 | R4 ภาพใช้ไม่ได้ | [TC-R4-5](evidence/bughunt/TC-R4-5.png) | T = 45 ได้ `OK` | สถานะ: คาด ["OK","OK"] ได้ ["INVALID","INVALID"] | เส้น `INVALID` รวมค่า 45 เข้าไปด้วย |

## ข้อที่จับไม่ได้

ไม่มี จับได้ครบ 3 ข้อ

## วิธีทดสอบ

- ใช้ชุดทดสอบเดียวกับ [TEST-PLAN.md](TEST-PLAN.md) ไม่มีข้อใดเขียนขึ้นเพื่อบั๊กชุดนี้ ค่าขอบมาจากตารางในโจทย์
- เว้น TC-BUG, TC-ML, TC-SRV และ TC-SYS เพราะไม่ได้ทดสอบกติกาของเว็บ
- รันกับ stack แยกอีกชุดที่เปิดด้วย [`e2e/docker-compose.bug.yml`](e2e/docker-compose.bug.yml)
- รันลองครั้งแรกเมื่อ 00:24 น. ก่อนแก้ข้อบกพร่องของเว็บ จับได้ 3 ข้อเดียวกันนี้ ตอนนั้นมีอีก 3 ข้อที่ไม่ผ่านเพราะข้อบกพร่องจริงและสคริปต์ผิด ซึ่งแยกไว้ใน [TEST-REPORT.md](TEST-REPORT.md)

```bash
cd hw/test/e2e
BASE_URL=http://127.0.0.1:3440 COMPOSE_PROJECT=bughunt NGINX_LOG=/tmp/bughunt-logs/nginx_access.log EXPECT_BUG_MODE=1 \
  node run.mjs --only '^TC-(?!BUG|ML|SRV|SYS)' --out ../evidence/bughunt
```
