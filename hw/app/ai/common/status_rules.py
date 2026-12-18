"""CoolerCheck stock status rules and answer/label helpers."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any


CLASSES = ("cola", "fanta", "sprite")
CLASS_IDS = {0: "cola", 1: "fanta", 2: "sprite"}
# raw["boxes"][i]["cls"] carries the dataset class name (problems/10 §4); `answer` uses CLASSES
CLASS_NAMES = {"coca-cola": "cola", "cola": "cola", "fanta": "fanta", "sprite": "sprite"}
STATUSES = ("OK", "WARN", "ALERT", "INVALID")


def status(answer: Mapping[str, Any] | None) -> str:
    """Return the R1–R4 status for a three-brand count mapping.

    Invalid/missing answers are treated as INVALID. For valid counts, R4 is
    applied first, followed by R2, R3, and the total-stock rule R1 (G7).
    """
    if not isinstance(answer, Mapping) or any(k not in answer for k in CLASSES):
        return "INVALID"
    values = [answer[k] for k in CLASSES]
    if any(isinstance(v, bool) or not isinstance(v, int) or v < 0 or v > 999 for v in values):
        return "INVALID"
    total = sum(values)  # T
    minimum = min(values)  # N
    if total == 0 or total > 45:  # R4
        return "INVALID"
    if total < 10 or minimum == 0:  # R1 / R2
        return "ALERT"
    if total < 20 or minimum <= 2:  # R1 / R3
        return "WARN"
    return "OK"


def brand_of(cls: Any) -> str | None:
    """Answer key for a class id (0/1/2) or a class name ("coca-cola"/"fanta"/"sprite")."""
    if isinstance(cls, str):
        name = cls.strip().lower()
        if name in CLASS_NAMES:
            return CLASS_NAMES[name]
        try:
            cls = int(name)
        except ValueError:
            return None
    try:
        return CLASS_IDS.get(int(cls.item() if hasattr(cls, "item") else cls))
    except (TypeError, ValueError, AttributeError):
        return None


def counts_from_boxes(boxes: Iterable[Any], conf_threshold: float) -> dict[str, int]:
    """Count YOLO boxes at/above confidence threshold by CoolerCheck brand.

    Accepts Ultralytics Boxes, an iterable of box-like objects, or mappings
    containing ``cls`` (class id or class name) and ``conf`` such as
    ``raw["boxes"]``. Unknown classes are ignored.
    """
    counts = dict.fromkeys(CLASSES, 0)
    if hasattr(boxes, "cls") and hasattr(boxes, "conf"):
        pairs = zip(boxes.cls, boxes.conf)
    else:
        pairs = ((getattr(box, "cls", box.get("cls") if isinstance(box, Mapping) else None),
                  getattr(box, "conf", box.get("conf") if isinstance(box, Mapping) else None))
                 for box in boxes)
    for cls, confidence in pairs:
        try:
            conf = float(confidence.item() if hasattr(confidence, "item") else confidence)
        except (TypeError, ValueError, AttributeError):
            continue
        brand = brand_of(cls)
        if brand is not None and conf >= conf_threshold:
            counts[brand] += 1
    return counts


def status_agreement(pred_answers: Iterable[Mapping[str, Any] | None],
                     truth_answers: Iterable[Mapping[str, Any] | None]) -> float:
    """Percentage of images whose predicted status matches truth, to 1 dp.

    A prediction of ``None`` (the request failed) is always a mismatch
    (problems/10 §6), even when the truth itself is INVALID.
    """
    predictions = list(pred_answers)
    truths = list(truth_answers)
    if len(predictions) != len(truths):
        raise ValueError("prediction and truth answer counts must match")
    if not predictions:
        return 0.0
    matches = sum(p is not None and status(p) == status(t) for p, t in zip(predictions, truths))
    return round(matches * 100.0 / len(predictions), 1)


def truth_answer_from_yolo_label(label_path: str | Path) -> dict[str, int]:
    """Read a YOLO label file, mapping class 0/1/2 to cola/fanta/sprite."""
    counts = dict.fromkeys(CLASSES, 0)
    path = Path(label_path)
    if not path.exists():
        return counts
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        fields = line.split()
        if not fields:
            continue
        try:
            class_id = int(fields[0])
        except ValueError as exc:
            raise ValueError(f"invalid class id in {path}:{line_number}") from exc
        if class_id not in CLASS_IDS:
            raise ValueError(f"unknown class id {class_id} in {path}:{line_number}")
        counts[CLASS_IDS[class_id]] += 1
    return counts
