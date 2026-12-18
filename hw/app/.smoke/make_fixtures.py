"""Synthetic fixtures for the B11 smoke test: 24 generated 1920x1080 JPEGs + manifest (never the hidden set)."""
import csv, hashlib, json, random
from pathlib import Path
from PIL import Image
random.seed(1)
Path("imgs").mkdir(exist_ok=True)
rows = []
for i in range(24):
    im = Image.new("RGB", (1920, 1080), (random.randrange(256), random.randrange(256), random.randrange(256)))
    for x in range(0, 1920, 97):
        im.putpixel((x, i), (i, x % 256, 7))
    iid = f"s{i:07x}"
    im.save(f"imgs/{iid}.jpg", quality=80)
    rows.append({"id": iid, "sha256": hashlib.sha256(Path(f"imgs/{iid}.jpg").read_bytes()).hexdigest()})
with open("imgs/manifest.csv", "w", newline="") as f:
    w = csv.DictWriter(f, ["id", "sha256"]); w.writeheader(); w.writerows(rows)
for d in ("results/train/weights", "results/serving", "results/quality", "pids"):
    Path(d).mkdir(parents=True, exist_ok=True)
Path("results/train/train-config.json").write_text(json.dumps({"tag": "hw-24a-l278mu", "conf_threshold": 0.37, "imgsz": 960, "image_size": 960}))
for w_ in ("best.pt", "baseline.pt"):
    Path("results/train/weights", w_).write_text("fake")
print(len(rows), "synthetic images")
