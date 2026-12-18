"""Unit tests for ai/common/status_rules.py · run from app/:

    python3 -m unittest discover -s ai/common -p 'test_*.py' -v
"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common.status_rules import (  # noqa: E402
    brand_of,
    counts_from_boxes,
    status,
    status_agreement,
    truth_answer_from_yolo_label,
)


def ans(cola, fanta, sprite):
    return {"cola": cola, "fanta": fanta, "sprite": sprite}


class StatusBoundaryTable(unittest.TestCase):
    """problems/10 §5 boundary table and §9 minimum test cases."""

    CASES = [
        # TC-R1-1..6
        ((3, 3, 3), "ALERT"), ((4, 3, 3), "WARN"), ((5, 3, 3), "WARN"),
        ((7, 6, 6), "WARN"), ((8, 6, 6), "OK"), ((9, 6, 6), "OK"),
        # TC-R2-1
        ((12, 12, 0), "ALERT"),
        # TC-R3-1..4
        ((12, 12, 1), "WARN"), ((12, 12, 2), "WARN"), ((12, 12, 3), "OK"), ((12, 12, 4), "OK"),
        # TC-R4-1..6
        ((0, 0, 0), "INVALID"), ((1, 0, 0), "ALERT"), ((1, 1, 0), "ALERT"),
        ((20, 18, 6), "OK"), ((20, 19, 6), "OK"), ((20, 20, 6), "INVALID"),
        # TC-PRI-1..2 (G7)
        ((30, 15, 1), "INVALID"),
        # TC-MOCK-1 default a8_f8_s8
        ((8, 8, 8), "OK"),
    ]

    def test_table(self):
        for counts, expected in self.CASES:
            with self.subTest(counts=counts):
                self.assertEqual(status(ans(*counts)), expected)

    def test_bad_answers_are_invalid(self):
        for bad in (None, {}, {"cola": 1, "fanta": 1}, ans(1, 1, "x"), ans(True, 5, 5), ans(-1, 10, 10),
                    ans(1000, 1, 1), ans(5.0, 5, 5)):
            with self.subTest(bad=bad):
                self.assertEqual(status(bad), "INVALID")


class StatusAgreement(unittest.TestCase):
    def test_hand_example_section6(self):
        truth = [ans(8, 6, 6), ans(12, 12, 0), ans(3, 3, 3), ans(10, 9, 8)]
        pred = [ans(8, 6, 5), ans(12, 11, 0), ans(3, 3, 4), ans(10, 9, 8)]
        self.assertEqual(status_agreement(pred, truth), 50.0)

    def test_null_is_always_a_mismatch(self):
        # truth INVALID (T = 0) must still not match a failed request (answer null)
        self.assertEqual(status_agreement([None, ans(8, 8, 8)], [ans(0, 0, 0), ans(8, 8, 8)]), 50.0)
        self.assertEqual(status_agreement([None], [ans(30, 15, 1)]), 0.0)

    def test_rounding_and_errors(self):
        self.assertEqual(status_agreement([ans(8, 8, 8)] * 2 + [None], [ans(8, 8, 8)] * 3), 66.7)
        self.assertEqual(status_agreement([], []), 0.0)
        with self.assertRaises(ValueError):
            status_agreement([None], [])


class CountsFromBoxes(unittest.TestCase):
    def test_names_ids_and_threshold(self):
        boxes = [{"cls": "coca-cola", "conf": 0.91}, {"cls": "fanta", "conf": 0.40},
                 {"cls": "sprite", "conf": 0.39}, {"cls": 0, "conf": 0.5}, {"cls": "2", "conf": 0.8},
                 {"cls": "pepsi", "conf": 0.99}, {"cls": 7, "conf": 0.99}, {"cls": "fanta", "conf": None}]
        self.assertEqual(counts_from_boxes(boxes, 0.40), ans(2, 1, 1))

    def test_threshold_is_inclusive(self):
        self.assertEqual(counts_from_boxes([{"cls": "fanta", "conf": 0.25}], 0.25), ans(0, 1, 0))

    def test_ultralytics_like_boxes(self):
        class Boxes:
            cls = [0.0, 1.0, 2.0, 2.0]
            conf = [0.9, 0.2, 0.5, 0.6]
        self.assertEqual(counts_from_boxes(Boxes(), 0.3), ans(1, 0, 2))

    def test_brand_of(self):
        self.assertEqual([brand_of(x) for x in ("coca-cola", "Cola", "fanta", 2, "x", None)],
                         ["cola", "cola", "fanta", "sprite", None, None])


class TruthFromLabel(unittest.TestCase):
    def test_label_counts(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "a.txt"
            p.write_text("0 0.1 0.1 0.2 0.2\n0 0.3 0.3 0.1 0.1\n2 0.5 0.5 0.1 0.1\n\n"
                         "1 0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8\n", encoding="utf-8")  # polygon rows count too
            self.assertEqual(truth_answer_from_yolo_label(p), ans(2, 1, 1))
            self.assertEqual(truth_answer_from_yolo_label(Path(d) / "missing.txt"), ans(0, 0, 0))
            p.write_text("5 0.1 0.1 0.1 0.1\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                truth_answer_from_yolo_label(p)


if __name__ == "__main__":
    unittest.main()
