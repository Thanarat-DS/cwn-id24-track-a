# C1 · 10 รายการแรกของ ORDER ผ่านเว็บ (โหมด GPU)

- ป้ายเครื่อง: `hw-24a-l278mu` · build-stamp ขณะอัด: `CoolerCheck (ข้อ 10) · tag=hw-24a-l278mu · mode=gpu · commit=fbd542e · instance=ta-01MA6ACGX8N6VQH6G4G6BQCMPR UTC 2026-12-19 05:51:43`
- เวลาเขียนไฟล์: 2026-12-19T05:52:03.948Z · batch `841995cd0885` · ภาพ: `evidence/gif/gpu-e2e.gif`
- `request_id` และ `x_upstream` คือค่าที่ NGINX บนเครื่อง GPU ตอบกลับมา และเว็บบันทึกไว้ ตรวจซ้ำได้ใน `results/serving/nginx_access.log`
- จำนวนรายการต่อกลุ่ม GPU: GPU 0 = 5 · GPU 1 = 5

| # | id | request_id | x_upstream | status |
|--:|---|---|---|---|
| 1 | ad569a79 | 04d3b1c71484b13902b263ac989d4b77 | 127.0.0.1:8103 | WARN |
| 2 | c2462807 | 93ce9760cd986bd71b07859846d9c637 | 127.0.0.1:8203 | ALERT |
| 3 | 9bc77249 | b387507f7529cc59a04a091947d7f47d | 127.0.0.1:8204 | WARN |
| 4 | e3c78aa6 | 9f15f8fa5b6a4ff774b3ab4075f8cce8 | 127.0.0.1:8201 | WARN |
| 5 | 7f8624bf | bf36f1a5cd935a8cac871b745c57ff36 | 127.0.0.1:8201 | WARN |
| 6 | 2d509b88 | 186a59998c7cb646245085756a7c2552 | 127.0.0.1:8101 | WARN |
| 7 | 45ce007e | b342c90950be316095f3bad6a1e51e3b | 127.0.0.1:8101 | ALERT |
| 8 | 014cb845 | 1d94969af00e9212496165562b81708c | 127.0.0.1:8102 | WARN |
| 9 | e06e14bb | 28dbafb1df435f5a7de992d1333d7eb5 | 127.0.0.1:8104 | WARN |
| 10 | ec60639d | 801fba1c0674c533112dadc6b47506be | 127.0.0.1:8202 | WARN |
