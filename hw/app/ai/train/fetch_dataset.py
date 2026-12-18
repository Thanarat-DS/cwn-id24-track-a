#!/usr/bin/env python3
"""M1 · ดาวน์โหลด Dataset ข้อ 10 CoolerCheck — Roboflow `roboflow-100/soda-bottles` รุ่น 4 (format YOLOv11)

ทำ 3 อย่าง:
  1) ดาวน์โหลดลงโฟลเดอร์นอก repo (ค่าเริ่มต้น <repo>/../datasets/soda-bottles-4)
  2) ลบ test/ ทิ้ง — ห้ามใช้เทรน (split ที่ห้ามตาม K6)
  3) เขียน data.yaml ใหม่ให้ใช้ path จริง (ของ Roboflow ใช้ ../train ซึ่ง Ultralytics หาไม่เจอ) แล้วตรวจจำนวนภาพ/label

API key (ห้าม commit · ห้ามพิมพ์ลง log): อ่านจาก env ROBOFLOW_API_KEY
หรือไฟล์ <repo>/../secrets/roboflow.env (บรรทัด ROBOFLOW_API_KEY=...)

Usage (รันจาก root ของ repo):
  python3 hw/app/ai/train/fetch_dataset.py [--dest DIR] [--force]
ไม่มี API key: ดาวน์โหลด zip (YOLOv11 · v4 release) จากหน้าเว็บ แตกไฟล์ไปไว้ที่ --dest
(ต้องมี data.yaml อยู่ที่ราก) แล้วรันสคริปต์นี้ — จะข้ามการดาวน์โหลด แล้วลบ test/ + แก้ data.yaml + ตรวจจำนวนให้
แล้วเทรนด้วย:
  python3 hw/app/ai/train/train_yolo.py --data <DEST>/data.yaml --nonce l278muwx838i --tag hw-24a-l278mu
"""
import argparse
import os
import shutil
import sys
from pathlib import Path

WORKSPACE, PROJECT, VERSION, FORMAT = "roboflow-100", "soda-bottles", 4, "yolov11"
EXPECTED = {"train": 1547, "valid": 486}  # v4 release ไม่นับ test 216 ภาพ
IMG_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}

REPO_ROOT = Path(__file__).resolve().parents[4]  # hw/app/ai/train/ -> repo root
SECRETS_FILE = REPO_ROOT.parent / "secrets" / "roboflow.env"


def load_api_key() -> str:
    key = os.environ.get("ROBOFLOW_API_KEY", "").strip()
    if not key and SECRETS_FILE.is_file():
        for line in SECRETS_FILE.read_text().splitlines():
            if line.strip().startswith("ROBOFLOW_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"').strip("'")
    if not key:
        sys.exit(f"ไม่พบ Roboflow API key: ตั้ง env ROBOFLOW_API_KEY หรือสร้าง {SECRETS_FILE} (ROBOFLOW_API_KEY=...)")
    return key


def count_split(root: Path, split: str) -> tuple[int, int, int]:
    imgs = [p for p in (root / split / "images").iterdir() if p.suffix.lower() in IMG_EXT]
    labels = root / split / "labels"
    missing = sum(1 for p in imgs if not (labels / f"{p.stem}.txt").is_file())
    n_labels = len(list(labels.glob("*.txt"))) if labels.is_dir() else 0
    return len(imgs), n_labels, missing


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dest", default=str(REPO_ROOT.parent / "datasets" / f"{PROJECT}-{VERSION}"))
    ap.add_argument("--force", action="store_true", help="ดาวน์โหลดใหม่แม้มีอยู่แล้ว")
    args = ap.parse_args()
    dest = Path(args.dest).resolve()

    if REPO_ROOT == dest or REPO_ROOT in dest.parents:
        sys.exit(f"--dest ต้องอยู่นอก repo ({REPO_ROOT})")

    if (dest / "data.yaml").is_file() and not args.force:
        print(f"[fetch] มีอยู่แล้วที่ {dest} (ใช้ --force เพื่อโหลดใหม่) — ข้ามการดาวน์โหลด")
    else:
        from roboflow import Roboflow  # pip install roboflow

        rf = Roboflow(api_key=load_api_key())
        rf.workspace(WORKSPACE).project(PROJECT).version(VERSION).download(FORMAT, location=str(dest), overwrite=True)

    if (dest / "test").exists():
        shutil.rmtree(dest / "test")
        print("[fetch] ลบ test/ แล้ว (split ที่ห้ามใช้เทรน)")

    import yaml

    cfg_path = dest / "data.yaml"
    cfg = yaml.safe_load(cfg_path.read_text())
    cfg.pop("test", None)
    cfg.update(path=str(dest), train="train/images", val="valid/images")
    cfg_path.write_text(yaml.safe_dump(cfg, sort_keys=False, allow_unicode=True))

    ok = True
    for split, expected in EXPECTED.items():
        n_img, n_lbl, missing = count_split(dest, split)
        flag = "OK" if (n_img == expected and missing == 0) else "CHECK"
        ok &= flag == "OK"
        print(f"[fetch] {split}: images={n_img} labels={n_lbl} missing_labels={missing} (expected {expected}) {flag}")
    print(f"[fetch] classes={cfg.get('names')} · data.yaml -> {cfg_path}")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
