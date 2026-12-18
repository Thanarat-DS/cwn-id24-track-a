# TRAIN-DECISION.md · B02 · ค่าเทรน CoolerCheck (YOLO11s · แทร็ก A · NVIDIA L4 1 ใบ)

run `coolercheck-20261218-212605` · ผู้สอบ 24 · ป้าย `hw-24a-l278mu` · nonce `l278muwx838i` · **SEED = 1494100040** (คำนวณซ้ำแล้วตรงสูตร `int(sha256(NONCE)[:8], 16)`)

> สถานะของตัวเลข: ค่าข้อมูลในหัวข้อ 2 **วัดจริง** จาก `/workspace/datasets/soda-bottles-4` · ส่วนเวลาในหัวข้อ 5 เป็น**ค่าประมาณ** เพราะกติกาห้ามใช้ GPU ระหว่างสร้าง จึงมีตัวกันเวลาในหัวข้อ 6 รองรับกรณีที่ L4 ช้ากว่าที่คาด

---

## 1. สรุปค่าที่ตัดสิน

| เรื่อง | ค่า | ลงช่องใน `train-config.json` |
|---|---|---|
| โมเดลตั้งต้น | `yolo11s.pt` (COCO) · fine-tune 3 คลาส | `base_model` · `method: "finetune"` |
| **epochs** | **45** (≥ 10 ✓) · ถ้าตัวกันเวลาหลัง epoch 3 ลดรอบ ให้บันทึกจำนวน epoch ที่**เทรนจริง** (ไม่ต่ำกว่า 10) | `epochs` |
| **imgsz** | **960** (ใช้ค่าเดียวกันตอนเทรน · เลือก conf · eval · serve · baseline) | `image_size` |
| **batch** | **16** · `nbs=16` เพื่อให้ accumulate = 1 (1 batch = 1 optimizer step) | `batch_size` |
| **patience** | **15** (หยุดได้เร็วสุดหลังจบ epoch 16 จึงยังเกิน 10 epoch เสมอ) | — |
| optimizer · lr | `AdamW` ระบุเอง · `lr0=0.0015` · `lrf=0.01` (ลดแบบเส้นตรง) · `momentum=0.9` · `weight_decay=0.0005` · `warmup_epochs=3` · `warmup_bias_lr=0.0` | `learning_rate: 0.0015` |
| baseline | checkpoint จบ epoch 3 → `weights/baseline.pt` | — |
| **conf_threshold** | เลือก 1 ค่าจาก validation 486 ภาพ ตามหัวข้อ 7 (กริด 0.10–0.90) | `conf_threshold` |
| checkpoint ที่ส่ง | เลือกจาก validation ระหว่าง `best.pt` กับ `last.pt` ของ Ultralytics → คัดลอกเป็น `weights/best.pt` | `selected_checkpoint` |
| GPU | GPU 0 ใบเดียว (`device=0`) | `gpus: 1` |
| seed | `1494100040` ส่งเข้า `seed=` ตรง ๆ (ค่าน้อยกว่า 2³¹−1 จึงไม่ต้อง mod) | `seed` |
| **เวลาประมาณบน L4 1 ใบ** | **ประมาณ 35 นาที** (กรณีเร็ว 27 · กรณีช้า 52) **≤ 55 นาที ✓** | — |

---

## 2. ข้อเท็จจริงของข้อมูลที่ใช้ตัดสิน (วัดจาก label จริง)

| เรื่อง | train (1,547) | valid (486) |
|---|---|---|
| ขวดเฉลี่ยต่อภาพ · ต่ำสุด–สูงสุด | 27.6 · 4–41 | 19.2 · 3–39 |
| จำนวนกรอบ coca-cola / fanta / sprite | 14,556 / 13,535 / 14,665 | 3,144 / 2,993 / 3,207 |
| สถานะจากเฉลย OK / WARN / ALERT / INVALID | 1,253 / 191 / 103 / 0 | 217 / 120 / **149** / 0 |
| ภาพที่ T < 10 | 16 (1.0%) | **140 (28.8%)** |
| ภาพที่ N ≤ 2 | 122 | **127** |
| ภาพที่ใกล้เส้นสถานะ (T 9–10 หรือ 18–21 หรือ N 0–3) | 335 | **198 (40.7%)** |
| ขนาดกรอบ (สัดส่วนของภาพ 1920×1080) กว้าง × สูง | median 0.112 × 0.181 · p10 0.080 × 0.130 | median 0.116 × 0.189 · p10 0.082 × 0.135 |
| คู่กรอบในเฉลยที่ IoU > 0.5 | 0.42% | 0.06% |
| label แบบ polygon | 26 แถวใน 2 ไฟล์ (Ultralytics แปลงเป็นกรอบเอง) | 0 |

ข้อสรุปจากตาราง
- ภาพ train ส่วนใหญ่เป็นตู้เต็ม แต่ valid มีตู้ของน้อยมาก ชุดวัดผลลับน่าจะคล้าย test ที่เฉลี่ย 12.0 ขวดต่อภาพ (ตัวเลขจากไฟล์โจทย์ ไม่ได้เปิดดู test) จึงต้องเลือก conf จาก valid ไม่ใช่จาก train
- ภาพ valid 41% อยู่ห่างเส้นสถานะไม่เกิน 1–2 กรอบ ทั้งกรอบที่ตรวจไม่เจอและกรอบเกินจึงเปลี่ยนสถานะได้ทันที สิ่งที่ต้องได้คือจำนวนที่แม่น ไม่ใช่แค่ mAP ที่สูง
- กรอบในเฉลยแทบไม่ทับกัน NMS ค่ามาตรฐาน `iou=0.7` จึงไม่ตัดขวดที่วางชิดกันจริง

---

## 3. อาร์กิวเมนต์ของ `model.train(...)` ที่ต้องใช้

```python
model = YOLO("yolo11s.pt")            # อบไฟล์ลง image ไว้ก่อน พร้อม yolo11n.pt (ใช้ใน AMP check)
model.train(
    data=DATA_YAML,                    # มีแค่ train/ และ valid/ ห้ามมีคีย์ test
    epochs=45, imgsz=960, batch=16, nbs=16,
    optimizer="AdamW", lr0=0.0015, lrf=0.01, cos_lr=False,
    momentum=0.9, weight_decay=0.0005,
    warmup_epochs=3, warmup_bias_lr=0.0,
    patience=15, close_mosaic=10,
    mosaic=1.0, fliplr=0.5, scale=0.5, hsv_h=0.015, degrees=0.0,   # ค่ามาตรฐาน · ห้ามเพิ่ม hsv_h เพราะยี่ห้อแยกกันด้วยสี
    cache="ram", workers=8, amp=True,
    seed=1494100040, deterministic=True,
    device=0, val=True, plots=False, save=True, save_period=-1,
    project=f"{OUT}/yolo_runs", name="exp", exist_ok=True,
)
# ห้ามใส่ time= เพราะ Ultralytics จะคำนวณ epochs ใหม่เองและไม่หยุดตาม epochs (README ข้อควรระวัง)
```

สิ่งที่ต้องตั้งใน container (Modal)
- `cpu ≥ 8` · `memory ≥ 32 GiB` (RAM cache ของ train และ valid ที่ด้านยาว 960 ใช้ราว 3.2 GB รวม worker)
- ช่วง `setup` คัดลอก `/data/soda-bottles-4` (train และ valid ประมาณ 560 MB) ลงดิสก์ในเครื่อง แล้วเขียน `data.yaml` ใช้ path แบบเต็ม เพื่อให้ `labels.cache` เขียนลงได้และไม่ต้องอ่านผ่าน volume ระหว่างเทรน
- ตรึงรุ่น `ultralytics` (เช่น `ultralytics==8.3.*` ที่ผ่านการทดสอบ static แล้ว) เพราะตัวกันเวลาในหัวข้อ 6 ใช้ `trainer._setup_scheduler()` และลำดับของ callback

---

## 4. Baseline (`baseline.pt`)

- ใช้ callback `on_model_save` ที่ `trainer.epoch == 2` (คือจบ epoch 3 เมื่อนับ epoch แรกเป็น 1) แล้วคัดลอก `yolo_runs/exp/weights/last.pt` ไปเป็น `~/hw/results/train/weights/baseline.pt` callback นี้ทำงาน**หลัง** Ultralytics บันทึกไฟล์แล้ว ตรงตามข้อควรระวังใน README
- ใช้ `strip_optimizer` กับไฟล์ที่คัดลอกมาเพื่อลดขนาด น้ำหนักที่ได้เป็น EMA แบบเดียวกับ `best.pt`
- `warmup_epochs=3` ทำให้ baseline เป็น checkpoint ตอนจบ warmup พอดี ตามนิยามของโจทย์ ไม่ได้ปรับแต่งให้ baseline อ่อนลงเป็นพิเศษ
- ตอน eval ต้องใช้ `conf_threshold` และ `imgsz=960` ค่าเดียวกับโมเดลที่เทรน
- `model-card.json` ต้องมีทั้ง `best.pt` และ `baseline.pt` (name · sha256 · bytes) และทั้ง 2 ไฟล์ต้องอยู่ใน `~/hw/results/train/weights/` ก่อนเข้าช่วง `teardown` (K5)

---

## 5. เวลาประมาณบน NVIDIA L4 1 ใบ (ช่วง `train` ทั้งช่วง)

สมมติฐานความเร็ว: L4 ใช้ AMP fp16 · YOLO11s ที่ 960 ใช้ FLOPs ราว 2.25 เท่าของที่ 640 · ใช้ `cache="ram"` จึงไม่ต้องถอดรหัส JPEG 1920×1080 ทุก epoch · ความเร็วเทรนกรณีกลาง 45 ภาพ/วินาที · กรณีช้า 30 · กรณีเร็ว 60

| ขั้น | กลาง (นาที) | ช้า (นาที) | เร็ว (นาที) |
|---|---|---|---|
| เริ่ม process · import torch และ ultralytics | 0.3 | 0.3 | 0.2 |
| สแกน label และ RAM cache 2,033 ภาพ (8 thread) | 0.5 | 0.5 | 0.3 |
| AMP check และสร้างโมเดล (อบน้ำหนักไว้ใน image แล้ว) | 0.2 | 0.2 | 0.1 |
| ส่วนที่ epoch 1 ใช้เพิ่ม (cudnn benchmark · worker เริ่มทำงาน) | 0.5 | 0.5 | 0.4 |
| **45 epoch × (train 1,547 ภาพ + val 486 ภาพ)**<br>ต่อ epoch: กลาง 34 + 8 วินาที · ช้า 52 + 12 · เร็ว 26 + 6 | **31.8** | **47.7** | **23.9** |
| สร้าง dataloader ใหม่ตอน close_mosaic | 0.2 | 0.2 | 0.1 |
| final val ของ `best.pt` (Ultralytics ทำเอง) | 0.3 | 0.4 | 0.2 |
| เลือก conf: inference 2 checkpoint × 486 ภาพ + กวาด 81 ค่าบน CPU | 1.0 | 1.5 | 0.8 |
| เขียน `train-config.json` · `model-card.json` · `curves.png` · sha256 | 0.2 | 0.2 | 0.2 |
| **รวม** | **≈ 35.0** | **≈ 51.5** | **≈ 26.6** |

- ทุกกรณีไม่เกิน 55 นาที และยังเหลืออย่างน้อย 8.5 นาทีก่อนเพดาน 60 นาที
- ไฟล์ timelapse ทุก 20 วินาทีของช่วงนี้จะมีราว 105 ภาพในกรณีกลาง และไม่เกิน 155 ภาพในกรณีช้า (ไม่เกินเพดาน 180)
- GPU 0 ทำงานเกือบตลอดช่วง ค่ามัธยฐานของ util จึงควรเกิน 30% ตาม K4 ได้ง่าย

---

## 6. ตัวกันเวลา (เพราะยังไม่ได้วัดความเร็วจริงบน L4)

นาฬิกาเริ่มนับที่ **เวลาที่เขียน `train` ลงไฟล์ phase** ส่งเข้าสคริปต์ด้วยตัวแปร env เช่น `TRAIN_T0` ไม่ใช่เวลาที่สคริปต์เริ่ม เพราะ K5 นับจากบรรทัดแรกของช่วง

1. **ปรับแผนหลังจบ epoch 3** (ใน `on_fit_epoch_end` ตอน `trainer.epoch == 2` หลังบันทึก baseline แล้ว)
   - `m` = ค่าเฉลี่ยเวลาของ epoch 2–3 (ไม่ใช้ epoch 1 เพราะรวมเวลาเริ่มต้นไว้ด้วย)
   - ถ้า `elapsed + (E − 3) × 1.05 m + 0.2 นาที > 50 นาที` ให้ตั้ง `E_new = max(10, 3 + floor((50 − elapsed − 0.2) / (1.05 m)))`
   - ปรับแบบเดียวกับที่ Ultralytics ทำในโหมด `time=`: `trainer.epochs = trainer.args.epochs = E_new` → `trainer._setup_scheduler()` → `trainer.scheduler.last_epoch = trainer.epoch`
   - ถ้า `E_new − close_mosaic ≤ epoch ปัจจุบัน` ให้เรียก `trainer._close_dataloader_mosaic()` เอง
   - ปรับได้แค่ลดรอบ ไม่เพิ่มรอบ และบันทึก `E_new` ลง `train-config.json` ด้วย
2. **เพดานแข็ง:** ที่ `on_train_batch_end` ถ้า `elapsed ≥ 51 นาที` ให้ตั้ง `trainer.stop = True` Ultralytics จะเทรน epoch นั้นจนจบ ทำ val และบันทึกไฟล์ก่อนหยุด (ใช้ไม่เกินราว 1.1 นาทีในกรณีช้า) แล้วเหลือขั้นท้ายอีกราว 2 นาที ทั้งช่วงจึงจบไม่เกินประมาณ 54 นาที
3. ถ้าหยุดก่อนครบแผน `selected_checkpoint` และ `epochs` ต้องเขียนตามที่เทรนจริง และขั้นเลือก conf ในหัวข้อ 7 ยังต้องทำครบ เพราะใช้ไม่เกิน 1.5 นาที
4. ต่อให้ต้องลดรอบ เวลาก็พอสำหรับ 10 epoch: กรณีช้า 10 × 64 วินาที ≈ 11 นาที

---

## 7. วิธีเลือก `conf_threshold` 1 ค่าจาก validation (ทำท้ายช่วง `train` บน GPU 0)

1. **ตัวเลือก checkpoint:** `yolo_runs/exp/weights/best.pt` (fitness ของ Ultralytics) กับ `last.pt` (epoch สุดท้ายที่ปิด mosaic แล้ว) ใช้ validation 486 ภาพเท่านั้น และไม่แตะ test
2. **inference ครั้งเดียวต่อ checkpoint** ด้วยค่าเดียวกับฝั่ง serve: `imgsz=960` · `conf=0.10` (เท่ากับขั้นต่ำของ `raw`) · `iou=0.7` · `max_det=300` · `half=True` ส่งภาพ 1920×1080 ต้นฉบับเข้าไปโดยไม่ย่อก่อน แล้วเก็บ `(cls_id, conf)` ของทุกกรอบ
3. **เฉลย:** นับกรอบต่อคลาสจากไฟล์ label ของ valid ด้วยเลขคลาส 0 = coca-cola → `cola` · 1 = fanta · 2 = sprite (ยึดชื่อคลาสใน `data.yaml`) แล้วคิดสถานะด้วย `ai/common/status_rules.status()` (R1–R4 + G7)
4. **กวาดค่า** t = 0.10, 0.11, …, 0.90 (81 ค่า ตามช่วง 0.10–0.90 ของ schema) ทุกคู่ (checkpoint, t) ให้นับกรอบที่ `conf ≥ t` แยกคลาส แล้วคิด `status_agreement` และ `wape_total`
5. **เกณฑ์เลือก (กำหนดตายตัว ทำซ้ำได้):**
   - คะแนนหลัก S(t) = ค่าเฉลี่ยของ `status_agreement` ในหน้าต่าง t−0.02 … t+0.02 (ตัดที่ขอบกริด) เพื่อเลือกค่ากลางของช่วงที่ราบ ไม่เลือกยอดแหลมที่ผ่านเกณฑ์บนชุดเดียวโดยบังเอิญ ซึ่งสำคัญเพราะชุดลับมีการกระจายต่างจาก valid
   - ถ้า S เท่ากัน ให้เลือกค่าที่ `status_agreement` ของ t นั้นสูงกว่า → `wape_total` ต่ำกว่า → t น้อยกว่า
   - ปัด t เป็นทศนิยม 2 ตำแหน่ง
6. **บันทึก:**
   - `train/conf-sweep.csv` เก็บทุกแถว (checkpoint, t, status_agreement, S, wape ทั้ง 4 ค่า)
   - `train-config.json` เก็บ `conf_threshold` และ `selected_checkpoint` เช่น `"last.pt (epoch 45)"` หรือ `"best.pt (epoch 41)"`
   - checkpoint ที่ชนะให้คัดลอกเป็น `weights/best.pt` เพราะ asset ใน Release ต้องชื่อนี้
7. ค่านี้ใช้ค่าเดียวตลอดทั้ง `val_predictions.jsonl` · `baseline_predictions.jsonl` · `predictions.jsonl` และฝั่ง serve
8. ถ้า `status_agreement` บน valid ที่ค่าที่เลือกได้ต่ำกว่า 80.0 ให้รายงานตรง ๆ ใน `COMPARE.md` **ห้าม**ไปเลือกใหม่ด้วยข้อมูลอื่น

---

## 8. เหตุผล (ครบ 6 ข้อ)

1. **ใช้ imgsz 960 ไม่ใช่ 640:** กรอบ p10 ที่ 640 มีขนาดเหลือราว 51×47 px ส่วนที่ 960 ได้ราว 77×73 px (median 108×98 px) ทำให้เห็นโลโก้และสีฝาชัดพอแยกยี่ห้อ และแยกขวดที่วางชิดหรือบังกันในแถวหลังได้ดีขึ้น เรื่องนี้สำคัญมากกับข้อนี้ เพราะภาพ valid 41% อยู่ห่างเส้นสถานะไม่เกิน 1–2 กรอบ นอกจากนี้ 960 ยังเป็นการย่อ 1920 ลงครึ่งหนึ่งพอดี และหาร 32 ลงตัว
2. **ไม่ใช้ 1280:** ใช้ FLOPs ราว 1.78 เท่าของ 960 เวลาต่อ epoch จะเป็นราว 67 วินาทีในกรณีกลาง ภายในงบเทรนได้แค่ประมาณ 40 epoch และกรณีช้าจะเกิน 55 นาที ส่วน serve ที่ 960 ยังรักษา p95 ≤ 1,000 ms ได้สบาย
3. **epochs 45 กับ close_mosaic 10:** ได้ 4,365 optimizer step จากกรอบราว 42.7k กรอบต่อ epoch ซึ่งพอสำหรับ fine-tune จาก COCO ที่มีคลาส bottle อยู่แล้ว 10 epoch สุดท้ายปิด mosaic ให้โมเดลเห็นภาพตู้เดี่ยวแบบที่เจอจริง ซึ่งช่วยตู้ของน้อยใน valid และชุดลับ เวลาที่ใช้คือ 35 นาทีในกรณีกลางและ 51.5 นาทีในกรณีช้า ยังไม่เกิน 55 นาทีโดยไม่ต้องพึ่งตัวกันเวลา
4. **batch 16 กับ nbs 16:** ที่ 960 ภาพ mosaic ของตู้เต็มมีกรอบได้มากกว่า 100 กรอบต่อภาพ ทำให้ TAL assigner ใช้หน่วยความจำสูง batch 16 จึงอยู่ราว 10–12 GB ซึ่งปลอดภัยบน L4 24 GB และ `nbs=16` ทำให้ accumulate = 1 แต่ละบรรทัดของ `train-log.csv` จึงเท่ากับ 1 optimizer step จริงตามที่ README กำหนด (ถ้าใช้ nbs 64 ตามค่าเริ่มต้น 4 batch จะเป็น 1 step)
5. **patience 15:** EarlyStopping หยุดได้เร็วสุดหลังจบ epoch 16 จึงไม่ผิดกติกา ≥ 10 epoch ช่วยประหยัดเวลาถ้าค่าหยุดดีขึ้นจริง และไม่ตัดช่วงปิด mosaic ทิ้ง เว้นแต่ fitness ไม่ดีขึ้นเลย 15 epoch ติดกัน
6. **เลือก conf บน valid ด้วยตัวชี้วัดของโจทย์:** train มีภาพ T < 10 แค่ 1% แต่ valid มี 28.8% ขณะที่ชุดลับน่าจะคล้าย test ที่เฉลี่ย 12 ขวด ถ้า conf ต่ำไป จะได้กรอบหลอกบนชั้นว่าง และถ้าสูงไป ขวดที่ถูกบังจะหายไป ทั้งสองแบบเปลี่ยน T และ N ได้ตรงเส้น 10/20 และ N 0–2 การเลือกด้วย `status_agreement` แบบหน้าต่างเรียบบนชุดที่การกระจายใกล้ชุดลับ จึงตรงเป้ากว่าใช้ mAP หรือค่าเริ่มต้น 0.25
7. (เสริม) **AdamW แบบระบุเอง:** ถ้าใช้ `optimizer="auto"` Ultralytics จะไม่สนใจ `lr0` แล้วเลือก lr เอง (0.001429 สำหรับ 3 คลาส) ค่า `learning_rate` ที่บันทึกจะไม่ตรงความจริง การระบุ `AdamW` กับ `lr0=0.0015` ทำให้ค่าที่บันทึกคือค่าที่ใช้จริง และ `warmup_bias_lr=0.0` กัน bias lr ขึ้นไป 0.1 ซึ่งไม่เหมาะกับ Adam

---

## 9. ช่องว่างของ `ai/train/train_yolo.py` เดิมเทียบกับการตัดสินนี้ (บล็อกที่เขียนโค้ดต้องแก้ · B02 ไม่ได้แก้ไฟล์)

| ปัญหาในโค้ดปัจจุบัน | ผลกระทบ | ต้องแก้เป็น |
|---|---|---|
| ค่าเริ่มต้น epochs 80 · imgsz 640 · batch 32 · lr0 0.01 · conf 0.25 | ไม่ตรงการตัดสินนี้ | 45 · 960 · 16 · 0.0015 (AdamW) · conf จากหัวข้อ 7 |
| ไม่ได้ระบุ `optimizer` (เป็น auto) | `lr0` ไม่ถูกใช้ และ `learning_rate` ใน config ไม่ตรงความจริง | `optimizer="AdamW"` · `warmup_bias_lr=0.0` |
| ไม่ได้ตั้ง `nbs` (ค่าเริ่มต้น 64) | log ทุก batch แต่ไม่ใช่ทุก optimizer step | `nbs=batch` |
| เรียก `nvidia-smi` แบบ subprocess ทุก batch | เสียเวลาราว 30–80 ms × 4,365 ครั้ง ≈ 2–6 นาที | ใช้ `torch.cuda.memory_reserved(0) // 2**20` หรือเก็บค่าจาก nvidia-smi ทุก 10 วินาที |
| `train_loss` ใช้ `trainer.tloss` | เป็นค่าเฉลี่ยสะสมใน epoch ไม่ใช่ loss ของ step นั้น | `trainer.loss_items.sum()` |
| ยังไม่บันทึก `baseline.pt` | C2b / K9 ไม่มี baseline | หัวข้อ 4 |
| `--max-minutes 55` นับจากตอนสคริปต์เริ่ม และหยุดหลังจบ epoch | อาจเกินเพดานได้ | หัวข้อ 6 (นับจาก `TRAIN_T0` · ปรับแผนหลัง epoch 3 · เพดานแข็ง 51 นาที) |
| ไม่มีขั้นเลือก conf | `conf_threshold` ไม่ได้เลือกจาก validation | หัวข้อ 7 |
| `model-card.json` มีแค่ `best.pt` | K5 / M2 ไม่ครบ | ต้องมี `baseline.pt` ด้วย |
| ไม่ได้ส่ง `cache` · `workers` · `plots=False` · `close_mosaic` · `patience` | ช้ากว่าที่ประมาณไว้ | หัวข้อ 3 |

---

## 10. ตรวจเกณฑ์เสร็จของ B02

- [x] epochs = **45** (≥ 10 · ถ้าลดรอบ ต่ำสุดยังเป็น 10)
- [x] imgsz = **960**
- [x] batch = **16** (`nbs=16`)
- [x] patience = **15**
- [x] วิธีเลือก `conf_threshold` 1 ค่าบน validation: กวาด 0.10–0.90 ทีละ 0.01 กับ best.pt และ last.pt แล้วเลือกจาก `status_agreement` ที่เฉลี่ยในหน้าต่าง ±0.02 พร้อมกฎตัดสินกรณีเสมอ (หัวข้อ 7)
- [x] เวลาประมาณบน L4 1 ใบ **≈ 35 นาที** (กรณีช้า 51.5) **≤ 55 นาที** และมีตัวกันเวลาที่นับจากต้นช่วง `train` (หัวข้อ 5–6)
- [x] เหตุผล 6 ข้อ (+1 ข้อเสริม) อ้างตัวเลขที่วัดจาก dataset จริง (หัวข้อ 2 และ 8)
