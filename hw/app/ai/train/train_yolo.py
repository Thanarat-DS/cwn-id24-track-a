#!/usr/bin/env python3
"""
Track A: YOLO11s fine-tuning script for CoolerCheck (hw_checker K2 & K5 compliant).

Values follow the B02 decision (TRAIN-DECISION): imgsz 960 · epochs 45 · batch 16 · nbs 16 ·
AdamW lr0 0.0015 · patience 15 · close_mosaic 10 · single GPU (device=0).

- Uses SEED derived from NONCE (int(sha256(nonce)[:8], 16)) for every library.
- Streams one row per optimizer step to train-log.csv and one row per epoch to val-log.csv
  (both with ts_utc, flushed in real time).
- Copies Ultralytics' last.pt to weights/baseline.pt in on_model_save at the end of epoch 3
  (i.e. after Ultralytics has written that epoch's checkpoint). Never uses `time=`.
- Time guard counted from the start of the `train` phase (TRAIN_T0 / --t0 / phase-file mtime):
  re-plans epochs after epoch 3, stops at an epoch boundary when the next epoch would not fit,
  and sets a hard stop so the whole script ends before --max-minutes.
- After training: runs best.pt and last.pt on validation, sweeps conf_threshold and picks one
  value by status_agreement (ai/common/status_rules.py, smoothed over ±window); the same value
  is used for baseline.pt. The winning checkpoint is copied to weights/best.pt.
- Writes train-config.json, conf-sweep.csv, curves.png and model-card.json (sha256 of best.pt
  and baseline.pt).
"""
import argparse
import csv
import hashlib
import json
import math
import os
import random
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch
import yaml
from ultralytics import YOLO

AI_DIR = Path(__file__).resolve().parents[1]
if str(AI_DIR) not in sys.path:
    sys.path.insert(0, str(AI_DIR))

from common.status_rules import (  # noqa: E402
    CLASSES,
    counts_from_boxes,
    status,
    status_agreement,
    truth_answer_from_yolo_label,
)

RAW_MIN_CONF = 0.10  # same raw floor as serve / val_eval
IMG_EXT = {".jpg", ".jpeg", ".png"}


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class GpuMemPoller:
    """Reads memory.used of one GPU via nvidia-smi every few seconds in a background thread,
    so the per-step log never waits on a subprocess. Falls back to torch memory_reserved."""

    def __init__(self, index: int, interval: float = 5.0):
        self.index = index
        self.interval = interval
        self.value = 0
        self.smi = "/usr/bin/nvidia-smi" if os.path.exists("/usr/bin/nvidia-smi") else shutil.which("nvidia-smi")
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def _read(self) -> int:
        if self.smi:
            try:
                out = subprocess.check_output(
                    [self.smi, "-i", str(self.index), "--query-gpu=memory.used",
                     "--format=csv,noheader,nounits"], text=True, timeout=10)
                return int(float(out.strip().splitlines()[0]))
            except Exception:
                pass
        if torch.cuda.is_available():
            return int(torch.cuda.memory_reserved(self.index) // 2**20)
        return 0

    def _run(self):
        while not self._stop.is_set():
            self.value = self._read()
            self._stop.wait(self.interval)

    def start(self):
        self.value = self._read()
        self._thread.start()
        return self

    def stop(self):
        self._stop.set()


def compute_seed(nonce: str) -> int:
    return int(hashlib.sha256(nonce.encode()).hexdigest()[:8], 16)


def parse_t0(value, phase_file: str, fallback: float) -> tuple[float, str]:
    """Start of the `train` phase as unix seconds: --t0 / TRAIN_T0 (unix or ISO-8601),
    else mtime of the phase file if it currently says `train`, else script start."""
    if value:
        try:
            return float(value), "t0"
        except ValueError:
            ts = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=timezone.utc)
            return ts.timestamp(), "t0"
    candidates = [phase_file] if phase_file else [os.path.expanduser("~/hw/phase"), os.path.expanduser("~/hw/PHASE")]
    for p in candidates:
        try:
            if Path(p).read_text().strip() == "train":
                return os.path.getmtime(p), f"phase-file {p}"
        except OSError:
            continue
    return fallback, "script start"


def prepare_data_yaml(data: str) -> tuple[str, dict]:
    """Return a data.yaml without a `test` key (the test split must never be touched)."""
    src = Path(data).expanduser().resolve()
    cfg = yaml.safe_load(src.read_text())
    if "test" not in cfg:
        return str(src), cfg
    cfg = {k: v for k, v in cfg.items() if k != "test"}
    cfg.setdefault("path", str(src.parent))
    dst = Path("/tmp/hw_train_data.yaml")
    dst.write_text(yaml.safe_dump(cfg, sort_keys=False, allow_unicode=True))
    print(f"[train] removed `test` key from data.yaml -> {dst}", flush=True)
    return str(dst), cfg


def val_items(cfg: dict, split_path: Path) -> list[dict]:
    """Validation images + labels from data.yaml `val` (ordered by split.json `val` if present)."""
    root = Path(cfg.get("path") or ".")
    val = cfg["val"][0] if isinstance(cfg["val"], list) else cfg["val"]
    img_dir = Path(val) if Path(val).is_absolute() else root / val
    images = sorted(p for p in img_dir.iterdir() if p.suffix.lower() in IMG_EXT)
    if split_path.is_file():
        entries = json.loads(split_path.read_text(encoding="utf-8")).get("val") or []
        by_key = {}
        for p in images:
            by_key.setdefault(p.name, p)
            by_key.setdefault(p.stem, p)
        by_sha = None
        picked = []
        for e in entries:
            key = str(e["id"]) if isinstance(e, dict) else str(e)
            img = by_key.get(key)
            if img is None and isinstance(e, dict) and e.get("sha256"):
                if by_sha is None:
                    by_sha = {sha256_file(str(p)): p for p in images}
                img = by_sha.get(e["sha256"])
            if img is not None:
                picked.append(img)
        if picked:
            images = picked
        print(f"[train] validation from {split_path}: {len(picked)}/{len(entries)} ids resolved", flush=True)
    lbl_dir = img_dir.parent / "labels"
    return [{"image": p, "label": lbl_dir / f"{p.stem}.txt"} for p in images]


def predict_boxes(weights: str, items: list[dict], imgsz: int, device: str, batch: int) -> list:
    """(cls_id, conf) pairs per image with the same settings as serve/val_eval
    (conf floor 0.10 · default iou 0.7 · conf rounded to 4 dp). None = failed image."""
    model = YOLO(weights)
    out = []
    for start in range(0, len(items), batch):
        chunk = [str(it["image"]) for it in items[start:start + batch]]
        try:
            results = model.predict(chunk, imgsz=imgsz, conf=RAW_MIN_CONF, device=device,
                                    batch=len(chunk), verbose=False)
        except Exception as exc:  # noqa: BLE001
            print(f"[train] WARN predict batch {start} failed ({exc}) · retrying one by one", flush=True)
            results = []
            for src in chunk:
                try:
                    results.extend(model.predict(src, imgsz=imgsz, conf=RAW_MIN_CONF, device=device, verbose=False))
                except Exception:  # noqa: BLE001
                    results.append(None)
        for res in results:
            if res is None:
                out.append(None)
                continue
            pairs = []
            if res.boxes is not None:
                for c, s in zip(res.boxes.cls.tolist(), res.boxes.conf.tolist()):
                    s = round(float(s), 4)
                    if s >= RAW_MIN_CONF:
                        pairs.append({"cls": int(c), "conf": s})
            out.append(pairs)
    del model
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    return out


def agreement(preds: list, truths: list) -> float:
    """status_agreement from status_rules; a missing prediction always counts as a mismatch."""
    if all(p is not None for p in preds):
        return status_agreement(preds, truths)
    matches = sum(p is not None and status(p) == status(t) for p, t in zip(preds, truths))
    return round(matches * 100.0 / len(preds), 1) if preds else 0.0


def wape(preds: list, truths: list) -> dict:
    out = {}
    for key in (*CLASSES, "total"):
        def val(a):
            return sum(a.values()) if key == "total" else a[key]
        num = sum(abs(val(p) - val(t)) if p is not None else val(t) for p, t in zip(preds, truths))
        den = sum(val(t) for t in truths)
        out[key] = round(num / den, 4) if den else 0.0
    return out


def sweep_conf(boxes: list, truths: list, grid: list, window: float) -> list[dict]:
    rows = []
    for t in grid:
        preds = [counts_from_boxes(b, t) if b is not None else None for b in boxes]
        rows.append({"conf": t, "status_agreement": agreement(preds, truths), "wape": wape(preds, truths)})
    for r in rows:
        near = [x["status_agreement"] for x in rows if abs(x["conf"] - r["conf"]) <= window + 1e-9]
        r["S"] = round(sum(near) / len(near), 3)
    return rows


def main():
    script_start = time.time()
    ap = argparse.ArgumentParser()
    ap.add_argument("--nonce", required=True)
    ap.add_argument("--tag", required=True)
    ap.add_argument("--data", required=True, help="Path to YOLO data.yaml (train + valid only)")
    ap.add_argument("--out-dir", default=os.path.expanduser("~/hw/results/train"))
    ap.add_argument("--runs-dir", default=os.path.expanduser("~/hw/runs"),
                    help="Ultralytics project dir (kept outside results/ so only Release weights land there)")
    ap.add_argument("--model", default="yolo11s.pt")
    ap.add_argument("--epochs", type=int, default=45)
    ap.add_argument("--min-epochs", type=int, default=10)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--imgsz", type=int, default=960)
    ap.add_argument("--lr0", type=float, default=0.0015)
    ap.add_argument("--patience", type=int, default=15)
    ap.add_argument("--close-mosaic", type=int, default=10)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--cache", default="ram")
    ap.add_argument("--baseline-epoch", type=int, default=3, help="1-based epoch saved as baseline.pt")
    ap.add_argument("--conf-grid", default="0.10,0.90,0.01", help="start,stop,step for the conf sweep")
    ap.add_argument("--conf-window", type=float, default=0.02, help="± window for the smoothed score S(t)")
    ap.add_argument("--split", default=None, help="split.json (val ids) · default <out-dir>/split.json")
    ap.add_argument("--device", default="0")
    ap.add_argument("--t0", default=os.environ.get("TRAIN_T0"),
                    help="start of the `train` phase (unix seconds or ISO-8601) · env TRAIN_T0")
    ap.add_argument("--phase-file", default=os.environ.get("HW_PHASE_FILE"))
    ap.add_argument("--max-minutes", type=float, default=55.0,
                    help="whole script (training + conf sweep + files) must end before this, counted from t0")
    ap.add_argument("--post-reserve-min", type=float, default=4.0,
                    help="minutes kept after training for final val, conf sweep and files")
    args = ap.parse_args()

    seed = compute_seed(args.nonce)
    random.seed(seed)
    np.random.seed(seed % (2**32 - 1))
    torch.manual_seed(seed % (2**31 - 1))
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed % (2**31 - 1))

    t0, t0_src = parse_t0(args.t0, args.phase_file, script_start)
    hard_stop_s = (args.max_minutes - args.post_reserve_min) * 60.0  # no new work in training past this
    plan_s = hard_stop_s - 60.0  # target end of training when re-planning after the baseline epoch

    def elapsed() -> float:
        return time.time() - t0

    print(f"[train] seed={seed} t0={datetime.fromtimestamp(t0, timezone.utc).isoformat()} ({t0_src}) "
          f"elapsed={elapsed():.0f}s hard_stop={hard_stop_s / 60:.1f}min max={args.max_minutes}min", flush=True)

    data_yaml, data_cfg = prepare_data_yaml(args.data)
    out_dir = Path(args.out_dir).expanduser()
    weights_dir = out_dir / "weights"
    weights_dir.mkdir(parents=True, exist_ok=True)
    run_dir = Path(args.runs_dir).expanduser() / "exp"
    if run_dir.exists():
        shutil.rmtree(run_dir)  # never pick up a stale last.pt / best.pt
    for stale in ("baseline.pt", "best.pt"):
        (weights_dir / stale).unlink(missing_ok=True)
    baseline_dst = weights_dir / "baseline.pt"
    best_dst = weights_dir / "best.pt"
    device_index = int(str(args.device).split(",")[0]) if str(args.device).split(",")[0].isdigit() else 0

    train_csv = out_dir / "train-log.csv"
    val_csv = out_dir / "val-log.csv"
    train_f = open(train_csv, "w", newline="")
    val_f = open(val_csv, "w", newline="")
    train_w, val_w = csv.writer(train_f), csv.writer(val_f)
    train_w.writerow(["tag", "ts_utc", "step", "epoch", "train_loss", "lr", "gpu_mem_mb"])
    val_w.writerow(["tag", "ts_utc", "epoch", "step", "val_loss", "val_metric"])
    train_f.flush()
    val_f.flush()

    gpu_mem = GpuMemPoller(device_index).start()
    state = {
        "step": 0, "best_epoch": 0, "epochs_done": 0, "epochs_planned": args.epochs,
        "baseline_epoch": None, "epoch_end_t": {}, "stop_reason": None, "replan": None,
    }

    def log_step(trainer):
        state["step"] += 1
        items = getattr(trainer, "loss_items", None)
        loss_val = float(items.sum().item()) if items is not None else 0.0
        lr_val = float(trainer.optimizer.param_groups[0]["lr"]) if trainer.optimizer else args.lr0
        train_w.writerow([args.tag, utc_now(), state["step"], trainer.epoch + 1,
                          f"{loss_val:.6f}", f"{lr_val:.8f}", gpu_mem.value])
        train_f.flush()
        if elapsed() >= hard_stop_s and not trainer.stop:
            # Ultralytics finishes this epoch (train + val + save) and then breaks.
            trainer.stop = True
            state["stop_reason"] = f"hard stop at {elapsed() / 60:.1f} min (epoch {trainer.epoch + 1})"
            print(f"[train] {state['stop_reason']}", flush=True)

    def on_train_start(trainer):
        # One train-log row per optimizer step (nbs == batch keeps accumulate at 1, but hooking the
        # step itself keeps the contract even if it were not).
        orig_step = trainer.optimizer_step

        def optimizer_step_logged():
            orig_step()
            log_step(trainer)

        trainer.optimizer_step = optimizer_step_logged
        print(f"[train] accumulate={trainer.accumulate} batch={trainer.batch_size} "
              f"epochs={trainer.epochs} elapsed={elapsed():.0f}s", flush=True)

    def on_model_save(trainer):
        ep = trainer.epoch + 1
        if ep != args.baseline_epoch:
            return
        src = Path(trainer.last)
        if not src.is_file():
            print(f"[train] WARN {src} missing at epoch {ep} · baseline.pt not written", flush=True)
            return
        shutil.copy2(src, baseline_dst)
        try:
            from ultralytics.utils.torch_utils import strip_optimizer
            strip_optimizer(str(baseline_dst))
        except Exception as exc:  # noqa: BLE001
            print(f"[train] WARN strip_optimizer(baseline.pt) failed: {exc}", flush=True)
        state["baseline_epoch"] = ep
        print(f"[train] baseline.pt <- {src} (end of epoch {ep}) sha256={sha256_file(str(baseline_dst))[:12]}",
              flush=True)

    def set_epochs(trainer, new_epochs: int):
        trainer.epochs = trainer.args.epochs = new_epochs
        trainer._setup_scheduler()
        trainer.scheduler.last_epoch = trainer.epoch
        trainer.stop |= trainer.epoch + 1 >= new_epochs
        # close_mosaic triggers on `epoch == epochs - close_mosaic`; if that epoch has passed, close now.
        if args.close_mosaic and new_epochs - args.close_mosaic <= trainer.epoch and hasattr(
                trainer, "_close_dataloader_mosaic"):
            trainer._close_dataloader_mosaic()
            trainer.train_loader.reset()

    def on_fit_epoch_end(trainer):
        ep = trainer.epoch + 1
        if ep in state["epoch_end_t"]:
            return  # Ultralytics final_eval() fires on_fit_epoch_end again for the same epoch
        now = time.time()
        state["epoch_end_t"][ep] = now
        state["epochs_done"] = ep
        metrics = getattr(trainer, "metrics", {}) or {}
        val_loss = sum(float(v) for k, v in metrics.items() if k.startswith("val/") and "loss" in k)
        val_metric = float(metrics.get("metrics/mAP50(B)", 0.0))
        if trainer.fitness is not None and trainer.best_fitness is not None and trainer.fitness == trainer.best_fitness:
            state["best_epoch"] = ep
        val_w.writerow([args.tag, utc_now(), ep, state["step"], f"{val_loss:.6f}", f"{val_metric:.6f}"])
        val_f.flush()

        ends = state["epoch_end_t"]
        # Re-plan once after the baseline epoch, using epochs 2..3 (epoch 1 includes start-up cost).
        if ep == args.baseline_epoch and ep >= 2 and not trainer.stop:
            m = (ends[ep] - ends[1]) / (ep - 1)
            remaining = trainer.epochs - ep
            if elapsed() + remaining * 1.05 * m > plan_s:
                fit = math.floor((plan_s - elapsed()) / (1.05 * m))
                new_epochs = min(trainer.epochs, max(args.min_epochs, ep + max(fit, 0)))
                if new_epochs < trainer.epochs:
                    state["replan"] = {"after_epoch": ep, "epoch_seconds": round(m, 1),
                                       "from": trainer.epochs, "to": new_epochs}
                    print(f"[train] re-plan epochs {trainer.epochs} -> {new_epochs} "
                          f"(epoch {m:.1f}s · elapsed {elapsed() / 60:.1f} min)", flush=True)
                    set_epochs(trainer, new_epochs)
                    state["epochs_planned"] = new_epochs
        # Stop at this epoch boundary if the next epoch would cross the hard stop.
        if not trainer.stop and ep >= 2:
            last_epoch_s = ends[ep] - ends[ep - 1]
            if elapsed() + 1.05 * last_epoch_s > hard_stop_s:
                trainer.stop = True
                state["stop_reason"] = (f"time guard after epoch {ep}: next epoch (~{last_epoch_s:.0f}s) "
                                        f"would pass {hard_stop_s / 60:.1f} min")
                print(f"[train] {state['stop_reason']}", flush=True)
                if ep < args.min_epochs:
                    print(f"[train] WARN only {ep} epochs (< {args.min_epochs})", flush=True)

    model = YOLO(args.model)
    model.add_callback("on_train_start", on_train_start)
    model.add_callback("on_model_save", on_model_save)
    model.add_callback("on_fit_epoch_end", on_fit_epoch_end)

    # No `time=`: Ultralytics would recompute epochs itself and not stop on `epochs`.
    model.train(
        data=data_yaml,
        epochs=args.epochs, imgsz=args.imgsz, batch=args.batch, nbs=args.batch,
        optimizer="AdamW", lr0=args.lr0, lrf=0.01, cos_lr=False,
        momentum=0.9, weight_decay=0.0005,
        warmup_epochs=3, warmup_bias_lr=0.0,
        patience=args.patience, close_mosaic=args.close_mosaic,
        mosaic=1.0, fliplr=0.5, scale=0.5, hsv_h=0.015, degrees=0.0,
        cache=args.cache, workers=args.workers, amp=True,
        seed=seed % (2**31 - 1), deterministic=True,
        device=args.device, val=True, plots=False, save=True, save_period=-1,
        project=str(run_dir.parent), name=run_dir.name, exist_ok=True,
        verbose=True,
    )
    train_seconds = round(time.time() - t0, 2)
    gpu_mem.stop()
    train_f.close()
    val_f.close()
    print(f"[train] training done · epochs={state['epochs_done']} best_epoch={state['best_epoch']} "
          f"steps={state['step']} elapsed={train_seconds / 60:.1f} min", flush=True)
    if state["baseline_epoch"] is None:
        print(f"[train] WARN baseline.pt was not written (epoch {args.baseline_epoch} never ended)", flush=True)

    # ---- conf_threshold on validation (B02 §7) ----
    run_weights = run_dir / "weights"
    candidates = [("best.pt", run_weights / "best.pt", state["best_epoch"]),
                  ("last.pt", run_weights / "last.pt", state["epochs_done"])]
    candidates = [c for c in candidates if c[1].is_file()]
    if len(candidates) == 2 and candidates[0][2] == candidates[1][2]:
        candidates = candidates[:1]  # best epoch == last epoch: same weights
    if not candidates:
        raise SystemExit(f"[train] no checkpoint in {run_weights}")

    split_path = Path(args.split).expanduser() if args.split else out_dir / "split.json"
    items = val_items(data_cfg if "path" in data_cfg else {**data_cfg, "path": str(Path(data_yaml).parent)},
                      split_path)
    truths = [truth_answer_from_yolo_label(it["label"]) for it in items]
    g_start, g_stop, g_step = (float(x) for x in args.conf_grid.split(","))
    grid = [round(i / 100, 2) for i in range(round(g_start * 100), round(g_stop * 100) + 1, max(1, round(g_step * 100)))]

    sweep_rows, best_pick = [], None
    for name, path, ep in candidates:
        t_pred = time.time()
        boxes = predict_boxes(str(path), items, args.imgsz, args.device, batch=args.batch)
        rows = sweep_conf(boxes, truths, grid, args.conf_window)
        for r in rows:
            sweep_rows.append({"checkpoint": name, "epoch": ep, **r})
            key = (r["S"], r["status_agreement"], -r["wape"]["total"], -r["conf"])
            if best_pick is None or key > best_pick[0]:
                best_pick = (key, name, path, ep, r)
        took = time.time() - t_pred
        print(f"[train] conf sweep {name} (epoch {ep}) on {len(items)} images in {took:.0f}s", flush=True)
        if elapsed() + took + 60 > args.max_minutes * 60:
            print("[train] skipping remaining checkpoints to finish before --max-minutes", flush=True)
            break
    _, sel_name, sel_path, sel_epoch, sel_row = best_pick
    conf_threshold = sel_row["conf"]
    shutil.copy2(sel_path, best_dst)
    print(f"[train] selected {sel_name} (epoch {sel_epoch}) conf_threshold={conf_threshold:.2f} "
          f"status_agreement={sel_row['status_agreement']} S={sel_row['S']}", flush=True)

    with open(out_dir / "conf-sweep.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["checkpoint", "epoch", "conf", "status_agreement", "S",
                    "wape_cola", "wape_fanta", "wape_sprite", "wape_total"])
        for r in sweep_rows:
            w.writerow([r["checkpoint"], r["epoch"], f"{r['conf']:.2f}", r["status_agreement"], r["S"],
                        *(r["wape"][k] for k in (*CLASSES, "total"))])

    # ---- train-config.json ----
    cfg = {
        "tag": args.tag,
        "base_model": args.model,
        "method": "finetune",
        "seed": seed,
        "epochs": state["epochs_done"],
        "epochs_planned": args.epochs,
        "epochs_replanned": state["replan"],
        "batch_size": args.batch,
        "batch": args.batch,
        "nbs": args.batch,
        "optimizer": "AdamW",
        "learning_rate": args.lr0,
        "image_size": args.imgsz,
        "imgsz": args.imgsz,
        "patience": args.patience,
        "close_mosaic": args.close_mosaic,
        "gpus": 1,
        "device": str(args.device),
        "data": data_yaml,
        "conf_threshold": round(conf_threshold, 2),
        "conf_selection": {
            "split": "validation",
            "images": len(items),
            "metric": "status_agreement (ai/common/status_rules.py)",
            "score": f"mean status_agreement over conf ±{args.conf_window}",
            "grid": args.conf_grid,
            "raw_min_conf": RAW_MIN_CONF,
            "status_agreement": sel_row["status_agreement"],
            "S": sel_row["S"],
            "wape_total": sel_row["wape"]["total"],
            "candidates": [c[0] for c in candidates],
            "applies_to": ["best.pt", "baseline.pt"],
        },
        "selected_checkpoint": f"{sel_name} (epoch {sel_epoch})",
        "baseline": {"file": "baseline.pt", "epoch": state["baseline_epoch"],
                     "conf_threshold": round(conf_threshold, 2), "imgsz": args.imgsz},
        "stop_reason": state["stop_reason"],
        "t0_utc": datetime.fromtimestamp(t0, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
        "t0_source": t0_src,
    }
    with open(out_dir / "train-config.json", "w") as f:
        json.dump(cfg, f, indent=2)

    # ---- curves.png ----
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        steps, tloss, step_ep = [], [], []
        with open(train_csv) as f:
            for r in csv.DictReader(f):
                steps.append(int(r["step"]))
                tloss.append(float(r["train_loss"]))
                step_ep.append(int(r["epoch"]))
        eps, vloss, vmet, vstep = [], [], [], []
        with open(val_csv) as f:
            for r in csv.DictReader(f):
                eps.append(int(r["epoch"]))
                vloss.append(float(r["val_loss"]))
                vmet.append(float(r["val_metric"]))
                vstep.append(int(r["step"]))
        fig, axes = plt.subplots(1, 3, figsize=(16, 4.5))
        axes[0].plot(steps, tloss, lw=0.6, alpha=0.4, color="#4c78a8", label="train_loss (step)")
        if len(tloss) >= 25:
            k = 25
            smooth = np.convolve(tloss, np.ones(k) / k, mode="valid")
            axes[0].plot(steps[k - 1:], smooth, lw=1.6, color="#1f4e79", label=f"moving avg ({k})")
        axes[0].set(title="Train loss per optimizer step", xlabel="step", ylabel="box+cls+dfl")
        axes[1].plot(eps, vloss, marker="o", ms=3, color="#e45756", label="val_loss")
        axes[1].set(title="Validation loss per epoch", xlabel="epoch", ylabel="box+cls+dfl")
        axes[2].plot(eps, vmet, marker="o", ms=3, color="#54a24b", label="val mAP50")
        axes[2].set(title="Validation mAP50 per epoch", xlabel="epoch", ylabel="mAP50")
        for ax in axes[1:]:
            if state["baseline_epoch"]:
                ax.axvline(state["baseline_epoch"], ls="--", color="grey", lw=1, label="baseline (epoch 3)")
            ax.axvline(sel_epoch, ls=":", color="black", lw=1, label=f"selected ({sel_name})")
        for ax in axes:
            ax.grid(alpha=0.3)
            ax.legend(fontsize=8)
        fig.suptitle(f"{args.tag} · YOLO11s imgsz {args.imgsz} · conf_threshold {conf_threshold:.2f}")
        fig.tight_layout()
        fig.savefig(out_dir / "curves.png", dpi=120)
        plt.close(fig)
    except Exception as e:  # noqa: BLE001
        print(f"Warn: could not plot curves.png: {e}")

    # ---- model-card.json (every Release asset) ----
    files_meta = []
    for p in (best_dst, baseline_dst):
        if p.is_file():
            files_meta.append({"name": p.name, "sha256": sha256_file(str(p)), "bytes": p.stat().st_size})
    card = {
        "tag": args.tag,
        "base_model": args.model,
        "train_seconds": train_seconds,
        "best_epoch": sel_epoch,
        "baseline_epoch": state["baseline_epoch"],
        "conf_threshold": round(conf_threshold, 2),
        "image_size": args.imgsz,
        "files": files_meta,
    }
    with open(out_dir / "model-card.json", "w") as f:
        json.dump(card, f, indent=2)

    print(f"Training complete in {train_seconds}s (total {elapsed():.0f}s since t0) -> {best_dst}", flush=True)
    for m in files_meta:
        print(f"  {m['name']} sha256={m['sha256']} bytes={m['bytes']}", flush=True)


if __name__ == "__main__":
    main()
