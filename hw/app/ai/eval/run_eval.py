#!/usr/bin/env python3
"""
Track A: Hidden Eval & Validation Evaluator (hw_checker K7, K8, K9 compliant).
- Sends 1 request per item in exact ORDER (concurrency=4) to http://127.0.0.1:8080/v1/detect.
- Captures X-Request-Id and X-Upstream from NGINX response headers.
- Writes exact JSONL schema: tag, id, model, request_id, x_upstream, t_send, t_recv, status, raw, answer, error.
"""
import argparse
import base64
import csv
import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import urllib.request
import urllib.error


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def compute_order(nonce: str, ids: list[str]) -> list[str]:
    return sorted(ids, key=lambda i: hashlib.sha256(f"{nonce}:{i}".encode()).hexdigest())


def find_image(img_dir: str, item_id: str) -> str:
    for ext in ["", ".jpg", ".jpeg", ".png"]:
        p = os.path.join(img_dir, item_id + ext)
        if os.path.isfile(p):
            return p
    raise FileNotFoundError(f"Image not found for id={item_id} in {img_dir}")


ANSWER_KEYS = ("cola", "fanta", "sprite")


def check_answer(data) -> str | None:
    """None when the reply has raw.boxes and an answer {cola, fanta, sprite} of ints 0–999 (problems/10 §4)."""
    if not isinstance(data, dict) or not isinstance(data.get("raw"), dict) \
            or not isinstance(data["raw"].get("boxes"), list):
        return "unparseable reply: no raw.boxes"
    ans = data.get("answer")
    if not isinstance(ans, dict) or set(ans) != set(ANSWER_KEYS) or any(
            isinstance(ans[k], bool) or not isinstance(ans[k], int) or not 0 <= ans[k] <= 999 for k in ANSWER_KEYS):
        return f"unparseable answer: {str(ans)[:80]}"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nonce", required=True)
    ap.add_argument("--tag", required=True)
    ap.add_argument("--model", required=True, choices=["baseline", "trained"])
    ap.add_argument("--manifest", required=True, help="Path to hidden_eval/manifest.csv")
    ap.add_argument("--img-dir", required=True, help="Directory containing hidden_eval images")
    ap.add_argument("--out", required=True, help="Output JSONL path")
    ap.add_argument("--url", default="http://127.0.0.1:8080/v1/detect")
    ap.add_argument("--api-key", default=os.environ.get("AI_API_KEY", "mock-dev-key"))
    ap.add_argument("--concurrency", type=int, default=4)
    args = ap.parse_args()

    with open(args.manifest) as f:
        ids = [r["id"] for r in csv.DictReader(f)]
    ordered = compute_order(args.nonce, ids)

    def eval_one(item_id: str) -> dict:
        t_send = utc_now()
        try:
            img_path = find_image(args.img_dir, item_id)
            b64 = base64.b64encode(open(img_path, "rb").read()).decode()
            payload = json.dumps({"item_id": item_id, "filename": os.path.basename(img_path), "image_b64": b64}).encode()
            req = urllib.request.Request(
                args.url,
                data=payload,
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {args.api_key}"},
            )
            with urllib.request.urlopen(req, timeout=60) as resp:
                body = resp.read()
                t_recv = utc_now()
                try:
                    data = json.loads(body.decode())
                except ValueError:
                    data = None
                problem = check_answer(data)
                return {
                    "tag": args.tag,
                    "id": item_id,
                    "model": args.model,
                    "request_id": resp.headers.get("X-Request-Id"),
                    "x_upstream": resp.headers.get("X-Upstream"),
                    "t_send": t_send,
                    "t_recv": t_recv,
                    "status": resp.status,
                    "raw": data.get("raw") if isinstance(data, dict) else None,
                    "answer": None if problem else data["answer"],
                    "error": problem,
                }
        except urllib.error.HTTPError as e:
            return {
                "tag": args.tag, "id": item_id, "model": args.model,
                "request_id": e.headers.get("X-Request-Id") if e.headers else None,
                "x_upstream": e.headers.get("X-Upstream") if e.headers else None,
                "t_send": t_send, "t_recv": utc_now(), "status": e.code,
                "raw": None, "answer": None, "error": f"HTTP {e.code}",
            }
        except Exception as e:
            return {
                "tag": args.tag, "id": item_id, "model": args.model,
                "request_id": None, "x_upstream": None,
                "t_send": t_send, "t_recv": utc_now(), "status": 0,
                "raw": None, "answer": None, "error": str(e),
            }

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with ThreadPoolExecutor(max_workers=args.concurrency) as ex, open(args.out, "w") as out_f:
        for rec in ex.map(eval_one, ordered):
            out_f.write(json.dumps(rec, ensure_ascii=False) + "\n")
            out_f.flush()

    print(f"Wrote {len(ordered)} predictions to {args.out}")


if __name__ == "__main__":
    main()
