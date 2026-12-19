# DATA-CARD · soda-bottles v4 · hw-24a-l278mu

Written in phase `setup` at 2026-12-19T05:09:29+00:00 by ai/train/make_split.py (M1).

- Source: [roboflow-100/soda-bottles v4](https://universe.roboflow.com/roboflow-100/soda-bottles/dataset/4) · CC BY 4.0 · YOLO format · images 1920 × 1080
- Training Set = all 1,547 `train` images · validation = all 486 `valid` images · the Test Set (216) is not used
- `split.json`: `id` = file stem + sha256 of the image file · seed 1494100040 = int(sha256(nonce)[:8], 16)
- K6: 0 images share a sha256 with `hidden_eval/manifest.csv` (200 rows) · 0 with the Test Set (0 images present) · train ∩ valid by sha256 = 0
- classes: 0 `coca-cola` → `cola` · 1 `fanta` · 2 `sprite`

| split | images | boxes | cola | fanta | sprite | bottles/image min | mean | max |
|---|---|---|---|---|---|---|---|---|
| train | 1547 | 42756 | 14556 | 13535 | 14665 | 4 | 27.6 | 41 |
| val | 486 | 9344 | 3144 | 2993 | 3207 | 3 | 19.2 | 39 |

Status from the labels (R1–R4 · G7):

| split | OK | WARN | ALERT | INVALID |
|---|---|---|---|---|
| train | 1253 (81.0%) | 191 (12.3%) | 103 (6.7%) | 0 (0.0%) |
| val | 217 (44.7%) | 120 (24.7%) | 149 (30.7%) | 0 (0.0%) |

Training images are mostly full coolers; low-stock coolers (T < 10) are far more common in validation, so the two distributions differ (problems/10 §2).
