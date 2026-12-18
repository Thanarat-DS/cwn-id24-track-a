#!/usr/bin/env python3
"""
Track A · M3/M4: วัด validation ของ baseline.pt และ best.pt แล้วเขียน COMPARE.md

โหมด
  run     (บน Modal ช่วง `eval` · GPU 0) อ่าน train-config.json (conf_threshold · imgsz) → รันทั้ง 2 โมเดล
          บนภาพ validation 486 ภาพ → ~/hw/results/train/val_predictions.jsonl (เขียนทีละบรรทัดขณะรัน)
          แล้วเรียก report ต่อทันที
  report  (CPU · ไม่ต้องมี ultralytics) คำนวณทุกตัวชี้วัดใหม่จาก val_predictions.jsonl เท่านั้น
          → COMPARE.md · ใช้ตรวจซ้ำ (M4a) หรือสร้าง COMPARE.md ใหม่บนเครื่องเรา พร้อมส่วน M4b

schema ของแต่ละบรรทัด = schema กลางของ predictions.jsonl แทร็ก A + `truth` (นับจากไฟล์ label ของ Dataset)
  - `raw.boxes` = ทุกกรอบที่ conf ≥ 0.10 · `cls` เป็นชื่อคลาสดิบ (coca-cola · fanta · sprite)
    `conf` ปัด 4 ตำแหน่ง · `xyxy` เป็นพิกเซลของภาพต้นฉบับ 1920 × 1080
  - `answer` นับจาก `raw.boxes` ที่ conf (ค่าที่ปัดแล้ว) ≥ conf_threshold จึงคำนวณซ้ำจาก raw ได้ตรงทุกบรรทัด
  - validation รันในโปรเซสตรงบน GPU 0 ไม่ผ่าน NGINX: `request_id` = uuid4 hex 32 ตัว ·
    `x_upstream` = "direct:cuda:<device>" · `status` = 200 เมื่อสำเร็จ / 0 เมื่อผิดพลาด
  - `id` = id ใน split.json (ส่วน `val`) · หาไฟล์ภาพจากชื่อไฟล์ (stem) ก่อน แล้วจึงจับคู่ด้วย sha256

กติกาตัวชี้วัด (problems/10_coolercheck.md §6): บรรทัดที่ `answer` เป็น null นับเป็นสถานะไม่ตรง และใช้
จำนวน 0 ทุกคลาส · status_agreement และ wape_* ปัดทศนิยม 1 ตำแหน่งแบบปัดครึ่งขึ้น

Usage:
  python3 ai/eval/val_eval.py run --data /data/soda-bottles-4 --device 0
  python3 ai/eval/val_eval.py report --pred results/train/val_predictions.jsonl \
      --train-log results/train/train-log.csv --val-log results/train/val-log.csv \
      --out results/train/COMPARE.md [--hidden-notes hidden_wrong.md]
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import sys
import time
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

AI_DIR = Path(__file__).resolve().parents[1]
if str(AI_DIR) not in sys.path:
    sys.path.insert(0, str(AI_DIR))

from common.status_rules import (  # noqa: E402
    CLASSES,
    STATUSES,
    counts_from_boxes,
    status,
    status_agreement,
    truth_answer_from_yolo_label,
)

TAG = "hw-24a-l278mu"
RESULTS = Path(os.path.expanduser("~/hw/results"))
RAW_MIN_CONF = 0.10
IMG_EXT = {".jpg", ".jpeg", ".png"}
MODELS = ("baseline", "trained")
WEIGHT_FILES = {"baseline": "baseline.pt", "trained": "best.pt"}
# ยึดชื่อคลาส (ไม่ยึดเลขคลาส) ตามไฟล์โจทย์
RAW_NAMES = ("coca-cola", "fanta", "sprite")
NAME_TO_BRAND = {"coca-cola": "cola", "cola": "cola", "fanta": "fanta", "sprite": "sprite"}
BRAND_TO_ID = {brand: i for i, brand in enumerate(CLASSES)}
NULL_COL = "null"


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def pct_1dp(num: int, den: int) -> str | None:
    """num/den × 100 ปัดครึ่งขึ้นทศนิยม 1 ตำแหน่ง ด้วยเลขจำนวนเต็ม (ไม่มีปัญหา float)."""
    if den <= 0:
        return None
    tenths = (2 * 1000 * num + den) // (2 * den)
    return f"{tenths // 10}.{tenths % 10}"


def dec(value: float, places: int = 2) -> str:
    return str(Decimal(str(value)).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP))


def signed(value: float, places: int = 3) -> str:
    text = dec(value, places)
    return text if text.startswith("-") else f"+{text}"


def answer_from_raw_boxes(boxes: list[dict], conf_threshold: float) -> dict[str, int]:
    """นับคำตอบจาก raw.boxes ด้วย counts_from_boxes ของ status_rules (กรอบที่ไม่รู้จักชื่อถูกข้าม)."""
    known = [{"cls": BRAND_TO_ID[NAME_TO_BRAND[b["cls"]]], "conf": b["conf"]}
             for b in boxes if b.get("cls") in NAME_TO_BRAND]
    return counts_from_boxes(known, conf_threshold)


# ----------------------------------------------------------------------------- run (GPU)

def read_train_config(path: Path) -> tuple[float, int, dict]:
    cfg = json.loads(path.read_text(encoding="utf-8"))
    conf = float(cfg["conf_threshold"])
    imgsz = int(cfg.get("image_size") or cfg.get("imgsz"))
    if not 0.10 <= conf <= 0.90:
        raise ValueError(f"conf_threshold {conf} อยู่นอกช่วง 0.10–0.90")
    return conf, imgsz, cfg


def check_data_yaml(data_dir: Path) -> None:
    """truth_answer_from_yolo_label แปลเลขคลาส 0/1/2 → cola/fanta/sprite จึงต้องยืนยันลำดับชื่อใน data.yaml."""
    path = data_dir / "data.yaml"
    if not path.is_file():
        print(f"[val_eval] WARN ไม่พบ {path} · ข้ามการตรวจลำดับชื่อคลาส", flush=True)
        return
    import yaml

    names = yaml.safe_load(path.read_text(encoding="utf-8")).get("names")
    if isinstance(names, dict):
        names = [names[k] for k in sorted(names)]
    if [NAME_TO_BRAND.get(str(n)) for n in names or []] != list(CLASSES):
        raise SystemExit(f"[val_eval] ลำดับชื่อคลาสใน {path} = {names} ไม่ตรง {RAW_NAMES} · ต้องแปลงเลขคลาสก่อน")


def resolve_val_items(data_dir: Path, split_path: Path) -> list[dict]:
    """คืนรายการ {id, image, label, sha256, expected_sha256} ตามลำดับใน split.json ส่วน val."""
    img_dir = data_dir / "valid" / "images"
    lbl_dir = data_dir / "valid" / "labels"
    images = sorted(p for p in img_dir.iterdir() if p.suffix.lower() in IMG_EXT)
    by_key: dict[str, Path] = {}
    for p in images:
        by_key.setdefault(p.name, p)
        by_key.setdefault(p.stem, p)

    if split_path.is_file():
        entries = json.loads(split_path.read_text(encoding="utf-8"))["val"]
    else:
        print(f"[val_eval] WARN ไม่พบ {split_path} · ใช้ id = ชื่อไฟล์ (stem) ของทุกภาพใน {img_dir}", flush=True)
        entries = [{"id": p.stem, "sha256": None} for p in images]

    by_sha: dict[str, Path] | None = None
    items = []
    for entry in entries:
        item_id, expected = str(entry["id"]), entry.get("sha256")
        img = by_key.get(item_id)
        if img is None and expected:
            if by_sha is None:
                by_sha = {sha256_file(p): p for p in images}
            img = by_sha.get(expected)
        items.append({
            "id": item_id,
            "image": img,
            "label": lbl_dir / f"{img.stem}.txt" if img else None,
            "expected_sha256": expected,
        })
    return items


def boxes_from_result(res, names: dict) -> list[dict]:
    boxes = []
    if res.boxes is None:
        return boxes
    for cls_t, conf_t, xyxy_t in zip(res.boxes.cls, res.boxes.conf, res.boxes.xyxy):
        conf = round(float(conf_t.item()), 4)
        if conf < RAW_MIN_CONF:
            continue
        x1, y1, x2, y2 = (round(float(v), 1) for v in xyxy_t.tolist())
        boxes.append({"cls": str(names[int(cls_t.item())]), "conf": conf, "xyxy": [x1, y1, x2, y2]})
    return boxes


def base_record(tag: str, item_id: str, model_name: str, truth: dict | None) -> dict:
    return {
        "tag": tag, "id": item_id, "model": model_name,
        "request_id": uuid.uuid4().hex, "x_upstream": None,
        "t_send": None, "t_recv": None, "status": 0,
        "raw": None, "answer": None, "truth": truth, "error": None,
    }


def predict_model(model_name: str, weights: Path, items: list[dict], truths: dict[str, dict],
                  conf_threshold: float, imgsz: int, device: str, batch: int, tag: str, out_f) -> dict:
    from ultralytics import YOLO

    upstream = f"direct:cuda:{device}" if device not in ("cpu", "mps") else f"direct:{device}"
    stats = {"done": 0, "errors": 0}

    def emit(rec: dict) -> None:
        rec["x_upstream"] = upstream
        out_f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        out_f.flush()
        stats["done"] += 1
        stats["errors"] += rec["error"] is not None

    model = YOLO(str(weights))
    names = model.names
    unknown = sorted({str(n) for n in names.values()} - set(NAME_TO_BRAND))
    if unknown:
        print(f"[val_eval] WARN {model_name}: คลาสที่ไม่นับ {unknown}", flush=True)

    t0 = time.time()
    for start in range(0, len(items), batch):
        chunk = items[start:start + batch]
        ready = []
        for it in chunk:
            if it["image"] is None:
                rec = base_record(tag, it["id"], model_name, truths.get(it["id"]))
                rec.update(t_send=utc_now(), t_recv=utc_now(), error="image not found for id in valid/images")
                emit(rec)
            else:
                ready.append(it)
        if not ready:
            continue
        t_send = utc_now()
        try:
            results = model.predict([str(it["image"]) for it in ready], imgsz=imgsz, conf=RAW_MIN_CONF,
                                    device=device, batch=len(ready), verbose=False)
            failures = [None] * len(ready)
        except Exception as exc:  # noqa: BLE001 · ทั้ง batch ล้ม → ลองทีละภาพเพื่อไม่ให้ภาพดีหายไปด้วย
            results, failures = [], []
            for it in ready:
                try:
                    results.extend(model.predict(str(it["image"]), imgsz=imgsz, conf=RAW_MIN_CONF,
                                                 device=device, verbose=False))
                    failures.append(None)
                except Exception as one_exc:  # noqa: BLE001
                    results.append(None)
                    failures.append(f"{type(one_exc).__name__}: {one_exc}"[:300])
            print(f"[val_eval] WARN batch {start} ล้ม ({exc}) · รันทีละภาพแทน", flush=True)
        t_recv = utc_now()
        for it, res, fail in zip(ready, results, failures):
            rec = base_record(tag, it["id"], model_name, truths.get(it["id"]))
            rec.update(t_send=t_send, t_recv=t_recv)
            if fail is not None or res is None:
                rec["error"] = fail or "no result"
            else:
                boxes = boxes_from_result(res, names)
                rec.update(status=200,
                           raw={"boxes": boxes, "conf_threshold": conf_threshold, "imgsz": imgsz},
                           answer=answer_from_raw_boxes(boxes, conf_threshold))
            emit(rec)
        print(f"[val_eval] {model_name}: {stats['done']}/{len(items)} · errors {stats['errors']} · "
              f"{time.time() - t0:.1f}s", flush=True)
    stats["seconds"] = round(time.time() - t0, 2)
    return stats


def cmd_run(args) -> int:
    results = Path(args.results).expanduser()
    train_dir = results / "train"
    weights_dir = Path(args.weights_dir).expanduser() if args.weights_dir else train_dir / "weights"
    pred_path = Path(args.pred).expanduser() if args.pred else train_dir / "val_predictions.jsonl"
    data_dir = Path(args.data).expanduser()

    conf_threshold, imgsz, cfg = read_train_config(Path(args.config).expanduser() if args.config
                                                   else train_dir / "train-config.json")
    tag = args.tag or cfg.get("tag") or TAG
    check_data_yaml(data_dir)
    items = resolve_val_items(data_dir, Path(args.split).expanduser() if args.split else train_dir / "split.json")
    if args.limit:
        items = items[:args.limit]
    if len(items) != 486 and not args.limit:
        print(f"[val_eval] WARN validation มี {len(items)} รายการ (โจทย์กำหนด 486)", flush=True)
    sha_mismatch = [it["id"] for it in items if it["image"] and it["expected_sha256"]
                    and sha256_file(it["image"]) != it["expected_sha256"]]
    if sha_mismatch:
        print(f"[val_eval] WARN sha256 ไม่ตรง split.json {len(sha_mismatch)} ภาพ เช่น {sha_mismatch[:3]}", flush=True)
    truths = {it["id"]: truth_answer_from_yolo_label(it["label"]) if it["label"] else None for it in items}

    models = [m.strip() for m in args.models.split(",") if m.strip()]
    weights = {m: weights_dir / WEIGHT_FILES[m] for m in models}
    missing = [str(p) for p in weights.values() if not p.is_file()]
    if missing:
        raise SystemExit(f"[val_eval] ไม่พบ weights: {missing}")

    print(f"[val_eval] tag={tag} conf_threshold={conf_threshold} imgsz={imgsz} M={len(items)} "
          f"device={args.device} -> {pred_path}", flush=True)
    pred_path.parent.mkdir(parents=True, exist_ok=True)
    run_stats = {}
    with open(pred_path, "w", encoding="utf-8") as out_f:
        for m in models:
            run_stats[m] = predict_model(m, weights[m], items, truths, conf_threshold, imgsz,
                                         str(args.device), args.batch, tag, out_f)
            run_stats[m]["weights_sha256"] = sha256_file(weights[m])
            run_stats[m]["weights"] = weights[m].name

    args.pred = str(pred_path)
    args.train_log = args.train_log or str(train_dir / "train-log.csv")
    args.val_log = args.val_log or str(train_dir / "val-log.csv")
    args.out = args.out or str(train_dir / "COMPARE.md")
    args.run_stats = run_stats
    return cmd_report(args)


# ----------------------------------------------------------------------------- report (CPU)

def load_predictions(path: Path) -> tuple[dict[str, list[dict]], list[str]]:
    by_model: dict[str, list[dict]] = defaultdict(list)
    problems: list[str] = []
    seen: set[tuple[str, str]] = set()
    with open(path, encoding="utf-8") as f:
        for n, line in enumerate(f, 1):
            if not line.strip():
                continue
            rec = json.loads(line)
            key = (rec.get("model"), rec.get("id"))
            if key in seen:
                problems.append(f"บรรทัด {n}: id {key[1]} ของ {key[0]} ซ้ำ (ใช้บรรทัดแรก)")
                continue
            seen.add(key)
            by_model[rec.get("model")].append(rec)
    return by_model, problems


def model_metrics(rows: list[dict]) -> dict:
    """ทุกตัวชี้วัดของ 1 โมเดล · answer null = สถานะไม่ตรง + นับ 0 ทุกคลาส."""
    m = len(rows)
    matches, errors, raw_mismatch = 0, 0, 0
    confusion: dict[str, Counter] = {s: Counter() for s in STATUSES}
    abs_err = dict.fromkeys(CLASSES, 0)
    signed_err = dict.fromkeys(CLASSES, 0)
    truth_sum = dict.fromkeys(CLASSES, 0)
    total_abs, total_truth = 0, 0
    for r in rows:
        truth = r.get("truth") or dict.fromkeys(CLASSES, 0)
        ans = r.get("answer")
        t_status = status(truth)
        if ans is None:
            errors += 1
            confusion[t_status][NULL_COL] += 1
            pred_counts = dict.fromkeys(CLASSES, 0)
        else:
            p_status = status(ans)
            confusion[t_status][p_status] += 1
            matches += p_status == t_status
            pred_counts = {c: int(ans.get(c, 0)) for c in CLASSES}
            raw = r.get("raw") or {}
            if answer_from_raw_boxes(raw.get("boxes", []), float(raw.get("conf_threshold", 2))) != pred_counts:
                raw_mismatch += 1
        for c in CLASSES:
            d = pred_counts[c] - truth[c]
            abs_err[c] += abs(d)
            signed_err[c] += d
            truth_sum[c] += truth[c]
        total_abs += abs(sum(pred_counts.values()) - sum(truth.values()))
        total_truth += sum(truth.values())

    # ตรวจไขว้กับ status_rules.status_agreement เมื่อไม่มี null (กรณีมี null ฟังก์ชันนั้นจะนับ null↔INVALID เป็นตรง)
    if errors == 0 and m:
        helper = status_agreement([r["answer"] for r in rows], [r.get("truth") for r in rows])
        assert abs(helper - float(pct_1dp(matches, m))) < 0.1001, (helper, matches, m)

    return {
        "M": m, "matches": matches, "errors": errors, "raw_mismatch": raw_mismatch,
        "status_agreement": pct_1dp(matches, m),
        "wape": {c: pct_1dp(abs_err[c], truth_sum[c]) for c in CLASSES} | {"total": pct_1dp(total_abs, total_truth)},
        "mae": {c: abs_err[c] / m if m else 0.0 for c in CLASSES} | {"total": total_abs / m if m else 0.0},
        "bias": {c: signed_err[c] / m if m else 0.0 for c in CLASSES},
        "confusion": confusion,
        "truth_status": Counter(status(r.get("truth") or {}) for r in rows),
    }


def read_csv(path: Path) -> list[dict]:
    if not path or not path.is_file():
        return []
    with open(path, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def epoch_table(train_log: Path, val_log: Path) -> list[dict]:
    per_epoch: dict[int, list[float]] = defaultdict(list)
    for r in read_csv(train_log):
        try:
            per_epoch[int(float(r["epoch"]))].append(float(r["train_loss"]))
        except (KeyError, ValueError):
            continue
    rows = []
    for r in read_csv(val_log):
        try:
            ep = int(float(r["epoch"]))
            losses = per_epoch.get(ep, [])
            rows.append({
                "epoch": ep,
                "train_mean": sum(losses) / len(losses) if losses else None,
                "train_last": losses[-1] if losses else None,
                "val_loss": float(r["val_loss"]),
                "val_metric": float(r["val_metric"]),
            })
        except (KeyError, ValueError):
            continue
    return sorted(rows, key=lambda x: x["epoch"])


def fmt(v, places: int = 4) -> str:
    return "—" if v is None else dec(v, places)


def overfitting_section(rows: list[dict], metrics: dict) -> list[str]:
    out = ["## 4. Overfitting (จาก `train-log.csv` และ `val-log.csv`)", ""]
    if len(rows) < 2:
        return out + ["ล็อกมีน้อยกว่า 2 epoch · ยังสรุปไม่ได้ (ต้องเติมหลังเทรนจริง)", ""]
    out += ["`train_loss` = ค่าเฉลี่ยทุก step ของ epoch นั้น (box+cls+dfl ระหว่าง augment) · "
            "`val_loss` = box+cls+dfl บน validation · `val_metric` = mAP50", "",
            "| epoch | train_loss (เฉลี่ย) | train_loss (step สุดท้าย) | val_loss | val_metric (mAP50) |",
            "|---|---|---|---|---|"]
    for r in rows:
        mark = " (baseline)" if r["epoch"] == 3 else ""
        out.append(f"| {r['epoch']}{mark} | {fmt(r['train_mean'])} | {fmt(r['train_last'])} | "
                   f"{fmt(r['val_loss'])} | {fmt(r['val_metric'])} |")
    first, last = rows[0], rows[-1]
    valid_vl = [r for r in rows if r["val_loss"] > 0]
    best_vl = min(valid_vl, key=lambda r: r["val_loss"]) if valid_vl else None
    best_map = max(rows, key=lambda r: r["val_metric"])
    out += ["", "**ข้อสังเกต**", ""]
    if first["train_mean"] is not None and last["train_mean"] is not None:
        out.append(f"- train_loss ลดจาก {fmt(first['train_mean'])} (epoch {first['epoch']}) เป็น "
                   f"{fmt(last['train_mean'])} (epoch {last['epoch']})")
    signal = False
    if best_vl:
        rise = (last["val_loss"] - best_vl["val_loss"]) / best_vl["val_loss"] * 100
        out.append(f"- val_loss ต่ำสุด {fmt(best_vl['val_loss'])} ที่ epoch {best_vl['epoch']} · "
                   f"epoch สุดท้าย {last['epoch']} = {fmt(last['val_loss'])} ({dec(rise, 1)}% จากจุดต่ำสุด)")
        train_still_down = (best_vl["train_mean"] is not None and last["train_mean"] is not None
                            and last["train_mean"] < best_vl["train_mean"])
        signal = rise > 5 and train_still_down
    drop = best_map["val_metric"] - last["val_metric"]
    out.append(f"- mAP50 สูงสุด {fmt(best_map['val_metric'])} ที่ epoch {best_map['epoch']} · "
               f"epoch สุดท้าย {fmt(last['val_metric'])}")
    signal = signal or drop > 0.02
    b, t = metrics.get("baseline"), metrics.get("trained")
    if b and t:
        out.append(f"- status_agreement บน validation: baseline (epoch 3) {b['status_agreement']} → "
                   f"trained {t['status_agreement']}")
    out += ["", "**สรุป:** " + (
        "พบสัญญาณ Overfitting — val_loss กลับขึ้นหลังจุดต่ำสุดขณะ train_loss ยังลด และ/หรือ mAP50 ตกจากจุดสูงสุด"
        if signal else
        "ยังไม่พบ Overfitting ชัดเจน — val_loss ไม่ได้กลับขึ้นเกิน 5% จากจุดต่ำสุดขณะ train_loss ลด และ mAP50 ไม่ตกจากจุดสูงสุดเกิน 0.02"),
        "", "**สิ่งที่ควรทำต่อ**", ""]
    if signal:
        out += [f"- ใช้ checkpoint ที่ epoch {best_map['epoch']} (เลือกจาก validation) หรือตั้ง `patience` ให้หยุดเร็ว",
                "- เพิ่ม augmentation ที่ใกล้ภาพตู้โล่ง (mosaic น้อยลง · copy-paste ลดจำนวนขวด) และ weight decay"]
    else:
        out += ["- เพิ่มจำนวน epoch / ใช้เวลาที่เหลือในงบ 60 นาที เพราะ val_loss ยังไม่อิ่มตัว"]
    out += ["- ชุดเทรนเป็นตู้เต็ม (เฉลี่ย 27.6 ขวด) ส่วน validation โล่งกว่า (19.2 ขวด) · ปรับ `conf_threshold` "
            "บน validation ให้ status_agreement สูงสุด และเพิ่มตัวอย่างตู้ที่ของเหลือน้อยในชุดเทรน", ""]
    return out


def confusion_table(cm: dict[str, Counter]) -> list[str]:
    cols = list(STATUSES) + [NULL_COL]
    out = ["| เฉลย \\ ทำนาย | " + " | ".join(cols) + " | รวม |", "|---" * (len(cols) + 2) + "|"]
    for s in STATUSES:
        cells = [cm[s][c] for c in cols]
        cells_txt = [f"**{v}**" if c == s else str(v) for c, v in zip(cols, cells)]
        out.append(f"| {s} | " + " | ".join(cells_txt) + f" | {sum(cells)} |")
    totals = [sum(cm[s][c] for s in STATUSES) for c in cols]
    out.append("| รวม | " + " | ".join(map(str, totals)) + f" | {sum(totals)} |")
    return out


def cmd_report(args) -> int:
    pred_path = Path(args.pred).expanduser()
    by_model, problems = load_predictions(pred_path)
    metrics = {m: model_metrics(by_model[m]) for m in MODELS if by_model.get(m)}
    ids = {m: {r["id"] for r in by_model[m]} for m in metrics}
    if len(ids) == 2 and ids["baseline"] != ids["trained"]:
        problems.append(f"ชุด id ของ baseline ({len(ids['baseline'])}) และ trained ({len(ids['trained'])}) ไม่ตรงกัน")
    for m, rows in by_model.items():
        if m not in MODELS:
            problems.append(f"พบ model = {m!r} ที่ไม่รู้จัก {len(rows)} บรรทัด (ไม่นำมาคำนวณ)")
        missing_truth = sum(1 for r in rows if r.get("truth") is None)
        if missing_truth:
            problems.append(f"{m}: ไม่มี truth {missing_truth} บรรทัด (นับเป็นเฉลย 0 ทุกคลาส)")
    any_rows = next((r for m in metrics for r in by_model[m] if r.get("raw")), {})
    raw0 = any_rows.get("raw") or {}
    tag = any_rows.get("tag", TAG)

    md = [f"# COMPARE · validation baseline vs trained · `{tag}`", "",
          f"คำนวณจาก `{pred_path.name}` (sha256 `{sha256_file(pred_path)}`) ด้วย "
          f"`ai/eval/val_eval.py report` + `ai/common/status_rules.py` · สร้างเมื่อ {utc_now()}", "",
          f"- `conf_threshold` = {raw0.get('conf_threshold')} · `imgsz` = {raw0.get('imgsz')} "
          f"(จาก `train-config.json` · ใช้ค่าเดียวกันทั้ง 2 โมเดล)",
          "- baseline = `baseline.pt` (checkpoint จบ epoch 3 ของการเทรนครั้งเดียวกัน) · trained = `best.pt`",
          "- สถานะคิดด้วย R1–R4 + G7 · `answer` เป็น null = สถานะไม่ตรง และนับจำนวน 0 ทุกคลาส",
          "- status_agreement / WAPE ปัดครึ่งขึ้นทศนิยม 1 ตำแหน่ง · MAE = Σ|ทำนาย − เฉลย| ÷ M", ""]
    run_stats = getattr(args, "run_stats", None)
    if run_stats:
        md += ["| model | weights | sha256 | เวลา (วินาที) |", "|---|---|---|---|"]
        md += [f"| {m} | `{s['weights']}` | `{s['weights_sha256']}` | {s['seconds']} |" for m, s in run_stats.items()]
        md.append("")

    md += ["## 1. ตัวชี้วัดหลักบน validation", "",
           "| model | M | ตรง | error (null) | **status_agreement** | wape_cola | wape_fanta | wape_sprite | wape_total |",
           "|---|---|---|---|---|---|---|---|---|"]
    for m, x in metrics.items():
        w = x["wape"]
        md.append(f"| {m} | {x['M']} | {x['matches']} | {x['errors']} | **{x['status_agreement']}** | "
                  f"{w['cola']} | {w['fanta']} | {w['sprite']} | {w['total']} |")
    if len(metrics) == 2:
        delta = Decimal(metrics["trained"]["status_agreement"]) - Decimal(metrics["baseline"]["status_agreement"])
        md += ["", f"ผลต่าง status_agreement (trained − baseline) = **{delta:+}** จุดร้อยละ "
                   f"(เกณฑ์ C2b บนชุดลับ ≥ +5.0)"]
    first = next(iter(metrics.values()), None)
    if first:
        dist = " · ".join(f"{s} {first['truth_status'].get(s, 0)}" for s in STATUSES)
        md += ["", f"การกระจายสถานะจากเฉลย (M = {first['M']}): {dist}"]

    md += ["", "## 2. ตาราง confusion ของสถานะ", ""]
    for m, x in metrics.items():
        md += [f"**{m}** (แถว = สถานะจากเฉลย · คอลัมน์ = สถานะจาก `answer` · ตัวหนา = ตรง)", ""]
        md += confusion_table(x["confusion"]) + [""]

    md += ["## 3. MAE จำนวนต่อคลาส (ขวดต่อภาพ)", "",
           "| model | MAE cola | MAE fanta | MAE sprite | MAE total (T) | bias cola | bias fanta | bias sprite |",
           "|---|---|---|---|---|---|---|---|"]
    for m, x in metrics.items():
        a, b = x["mae"], x["bias"]
        md.append(f"| {m} | {dec(a['cola'], 3)} | {dec(a['fanta'], 3)} | {dec(a['sprite'], 3)} | "
                  f"{dec(a['total'], 3)} | {signed(b['cola'])} | {signed(b['fanta'])} | {signed(b['sprite'])} |")
    md += ["", "bias = Σ(ทำนาย − เฉลย) ÷ M · ค่าลบ = นับขาด · ค่าบวก = นับเกิน", ""]

    train_log = Path(args.train_log).expanduser() if args.train_log else pred_path.with_name("train-log.csv")
    val_log = Path(args.val_log).expanduser() if args.val_log else pred_path.with_name("val-log.csv")
    md += overfitting_section(epoch_table(train_log, val_log), metrics)

    md += ["## 5. รายการชุดวัดผลลับที่โมเดลที่เทรนตอบผิด (M4b)", ""]
    notes = Path(args.hidden_notes).expanduser() if args.hidden_notes else None
    if notes and notes.is_file():
        md += [notes.read_text(encoding="utf-8").rstrip(), ""]
    else:
        md += ["ยังไม่ได้เติม — ผู้สอบดูภาพที่ส่งผ่านเว็บเองแล้วระบุ 3–10 `id` พร้อมสาเหตุ (จัดกลุ่ม) "
               "แล้วสร้างไฟล์นี้ใหม่ด้วย `--hidden-notes` · สคริปต์นี้ไม่เปิดอ่านภาพ hidden_eval", ""]

    md += ["## 6. การตรวจไฟล์ predictions", "",
           f"- จำนวนบรรทัดต่อ model: " + " · ".join(f"{m} {len(by_model[m])}" for m in by_model),
           "- `answer` คำนวณซ้ำจาก `raw` ไม่ตรง: " + " · ".join(f"{m} {x['raw_mismatch']}" for m, x in metrics.items())]
    md += [f"- ⚠ {p}" for p in problems] or []
    md += ["", "คำนวณซ้ำ: `python3 ai/eval/val_eval.py report --pred results/train/val_predictions.jsonl "
               "--train-log results/train/train-log.csv --val-log results/train/val-log.csv --out /tmp/COMPARE.md`", ""]

    out_path = Path(args.out).expanduser() if args.out else pred_path.with_name("COMPARE.md")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(md), encoding="utf-8")
    summary = {m: {k: x[k] for k in ("M", "matches", "errors", "raw_mismatch", "status_agreement", "wape")}
               for m, x in metrics.items()}
    print(json.dumps({"compare_md": str(out_path), "metrics": summary, "problems": problems}, ensure_ascii=False),
          flush=True)
    return 0 if metrics and not problems else 1


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def add_report_args(p):
        p.add_argument("--pred", help="val_predictions.jsonl (ค่าเริ่มต้น <results>/train/val_predictions.jsonl)")
        p.add_argument("--train-log", help="ค่าเริ่มต้นอยู่ข้าง --pred")
        p.add_argument("--val-log", help="ค่าเริ่มต้นอยู่ข้าง --pred")
        p.add_argument("--out", help="COMPARE.md (ค่าเริ่มต้นอยู่ข้าง --pred)")
        p.add_argument("--hidden-notes", help="ไฟล์ Markdown ของส่วน M4b ที่ผู้สอบเขียนเอง")

    run = sub.add_parser("run", help="รัน baseline.pt + best.pt บน validation (GPU) แล้วเขียน COMPARE.md")
    run.add_argument("--results", default=str(RESULTS))
    run.add_argument("--data", default="/data/soda-bottles-4", help="โฟลเดอร์ Dataset ที่มี valid/ และ data.yaml")
    run.add_argument("--config", help="train-config.json (ค่าเริ่มต้น <results>/train/train-config.json)")
    run.add_argument("--split", help="split.json (ค่าเริ่มต้น <results>/train/split.json)")
    run.add_argument("--weights-dir", help="ค่าเริ่มต้น <results>/train/weights")
    run.add_argument("--models", default="baseline,trained")
    run.add_argument("--device", default="0", help="GPU 0 ตามแผน · ใช้ cpu เพื่อทดสอบ")
    run.add_argument("--batch", type=int, default=16)
    run.add_argument("--tag", help="ค่าเริ่มต้นจาก train-config.json")
    run.add_argument("--limit", type=int, default=0, help="ทดสอบเฉพาะ N ภาพแรก")
    add_report_args(run)

    rep = sub.add_parser("report", help="คำนวณ COMPARE.md ใหม่จาก val_predictions.jsonl เท่านั้น (CPU)")
    add_report_args(rep)

    args = ap.parse_args()
    if args.cmd == "run":
        return cmd_run(args)
    if not args.pred:
        args.pred = str(RESULTS / "train" / "val_predictions.jsonl")
    return cmd_report(args)


if __name__ == "__main__":
    sys.exit(main())
