#!/usr/bin/env python3
"""M1 · CoolerCheck split: results/train/split.json · data.yaml · DATA-CARD.md (phase `setup`).

- train = all 1,547 `train` images · val = all 486 `valid` images (problems/10 §2) · the Test Set is never used
- split.json: {"train": [{"id", "sha256"}], "val": [...]} · id = file stem · sha256 of the image file
- K6: stops (exit 1) if any train/val image shares a sha256 with hidden_eval/manifest.csv, or with an image
  of the dataset's `test` split when that folder exists
- reads only manifest.csv (id,sha256) of hidden_eval · never the hidden images

    python3 ai/train/make_split.py --dataset /root/datasets/soda-bottles-4 \\
        --hidden-manifest /data/hidden_eval_p10/manifest.csv --out ~/hw/results/train

`--check` only verifies the counts and K6 and writes nothing.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common.status_rules import CLASSES, STATUSES, status, truth_answer_from_yolo_label  # noqa: E402

TAG = "hw-24a-l278mu"
NONCE = "l278muwx838i"
SEED = int(hashlib.sha256(NONCE.encode()).hexdigest()[:8], 16)  # 1494100040
SPLIT_SIZES = {"train": 1547, "val": 486}
SUBDIRS = {"train": "train", "val": "valid"}
CLASS_NAMES = ["coca-cola", "fanta", "sprite"]  # data.yaml order · 0 → cola
IMG_EXT = {".jpg", ".jpeg", ".png"}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def images_of(folder: Path) -> list[Path]:
    return sorted(p for p in folder.iterdir() if p.suffix.lower() in IMG_EXT) if folder.is_dir() else []


def read_manifest(path: Path) -> dict[str, str]:
    with path.open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    if not rows or not {"id", "sha256"} <= set(rows[0]):
        raise SystemExit(f"{path}: expected columns id,sha256")
    return {r["sha256"].strip().lower(): r["id"].strip() for r in rows}


def data_yaml_text(dataset: Path) -> str:
    """The dataset's data.yaml with path = dataset, train/val only (no `test` key)."""
    import yaml

    cfg = yaml.safe_load((dataset / "data.yaml").read_text(encoding="utf-8"))
    names = cfg.get("names")
    if isinstance(names, dict):
        names = [names[k] for k in sorted(names)]
    if list(names or []) != CLASS_NAMES:
        raise SystemExit(f"data.yaml names {names} != {CLASS_NAMES} (status_rules maps class ids 0/1/2)")
    cfg.pop("test", None)
    cfg.update(path=str(dataset), train="train/images", val="valid/images")
    return yaml.safe_dump(cfg, sort_keys=False, allow_unicode=True)


def build(dataset: Path, manifest: Path) -> dict:
    hidden = read_manifest(manifest)
    test_sha = {sha256_file(p) for p in images_of(dataset / "test" / "images")}
    entries, answers, problems = {}, {}, []
    for key, sub in SUBDIRS.items():
        images = images_of(dataset / sub / "images")
        if len(images) != SPLIT_SIZES[key]:
            problems.append(f"{sub}: {len(images)} images, problems/10 §2 requires {SPLIT_SIZES[key]}")
        entries[key] = [{"id": p.stem, "sha256": sha256_file(p)} for p in images]
        answers[key] = [truth_answer_from_yolo_label(dataset / sub / "labels" / f"{p.stem}.txt") for p in images]
    ids = [e["id"] for k in entries for e in entries[k]]
    dup_ids = [i for i, c in Counter(ids).items() if c > 1]
    if dup_ids:
        problems.append(f"duplicate ids across train/val: {dup_ids[:3]}")
    all_sha = {e["sha256"] for k in entries for e in entries[k]}
    k6_hidden = sorted(all_sha & set(hidden))
    k6_test = sorted(all_sha & test_sha)
    if k6_hidden:
        problems.append(f"K6: {len(k6_hidden)} images share a sha256 with hidden_eval (ids {[hidden[s] for s in k6_hidden[:3]]})")
    if k6_test:
        problems.append(f"K6: {len(k6_test)} images share a sha256 with the Test Set")
    both = {e["sha256"] for e in entries["train"]} & {e["sha256"] for e in entries["val"]}
    return {"entries": entries, "answers": answers, "hidden_rows": len(hidden), "test_images": len(test_sha),
            "k6_hidden": len(k6_hidden), "k6_test": len(k6_test), "train_val_overlap": len(both),
            "problems": problems}


def data_card(r: dict) -> str:
    md = [f"# DATA-CARD · soda-bottles v4 · {TAG}", "",
          f"Written in phase `setup` at {datetime.now(timezone.utc).isoformat(timespec='seconds')} by"
          " ai/train/make_split.py (M1).", "",
          "- Source: [roboflow-100/soda-bottles v4](https://universe.roboflow.com/roboflow-100/soda-bottles/dataset/4)"
          " · CC BY 4.0 · YOLO format · images 1920 × 1080",
          f"- Training Set = all {SPLIT_SIZES['train']:,} `train` images · validation = all {SPLIT_SIZES['val']}"
          " `valid` images · the Test Set (216) is not used",
          f"- `split.json`: `id` = file stem + sha256 of the image file · seed {SEED} = int(sha256(nonce)[:8], 16)",
          f"- K6: {r['k6_hidden']} images share a sha256 with `hidden_eval/manifest.csv` ({r['hidden_rows']} rows) ·"
          f" {r['k6_test']} with the Test Set ({r['test_images']} images present) ·"
          f" train ∩ valid by sha256 = {r['train_val_overlap']}",
          "- classes: 0 `coca-cola` → `cola` · 1 `fanta` · 2 `sprite`", "",
          "| split | images | boxes | cola | fanta | sprite | bottles/image min | mean | max |",
          "|---|---|---|---|---|---|---|---|---|"]
    for key, rows in r["answers"].items():
        totals = [sum(a.values()) for a in rows]
        per_class = {c: sum(a[c] for a in rows) for c in CLASSES}
        md.append(f"| {key} | {len(rows)} | {sum(totals)} | {per_class['cola']} | {per_class['fanta']} | "
                  f"{per_class['sprite']} | {min(totals)} | {sum(totals) / len(totals):.1f} | {max(totals)} |")
    md += ["", "Status from the labels (R1–R4 · G7):", "",
           "| split | " + " | ".join(STATUSES) + " |", "|---|" + "---|" * len(STATUSES)]
    for key, rows in r["answers"].items():
        counts = Counter(status(a) for a in rows)
        md.append(f"| {key} | " + " | ".join(f"{counts[s]} ({counts[s] / len(rows) * 100:.1f}%)"
                                             for s in STATUSES) + " |")
    md += ["", "Training images are mostly full coolers; low-stock coolers (T < 10) are far more common in"
           " validation, so the two distributions differ (problems/10 §2)."]
    return "\n".join(md) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dataset", required=True, help="folder with data.yaml, train/, valid/")
    ap.add_argument("--hidden-manifest", required=True, help="hidden_eval/manifest.csv (id,sha256)")
    ap.add_argument("--out", help="results/train · required unless --check")
    ap.add_argument("--check", action="store_true", help="verify counts and K6 only")
    args = ap.parse_args()
    dataset = Path(args.dataset)
    r = build(dataset, Path(args.hidden_manifest))
    print(f"train={len(r['entries']['train'])} val={len(r['entries']['val'])} hidden_rows={r['hidden_rows']} "
          f"K6_hidden={r['k6_hidden']} K6_test={r['k6_test']} train∩val={r['train_val_overlap']}")
    if r["problems"]:
        for p in r["problems"]:
            print(f"FAIL {p}", file=sys.stderr)
        return 1
    if args.check:
        print("OK (check only, nothing written)")
        return 0
    if not args.out:
        ap.error("--out is required unless --check")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    split = {"tag": TAG, "nonce": NONCE, "seed": SEED, "dataset": "roboflow-100/soda-bottles v4",
             "train": r["entries"]["train"], "val": r["entries"]["val"]}
    (out / "split.json").write_text(json.dumps(split, indent=1) + "\n", encoding="utf-8")
    (out / "data.yaml").write_text(data_yaml_text(dataset), encoding="utf-8")
    (out / "DATA-CARD.md").write_text(data_card(r), encoding="utf-8")
    print(f"wrote {out}/split.json · data.yaml · DATA-CARD.md")
    return 0


if __name__ == "__main__":
    sys.exit(main())
