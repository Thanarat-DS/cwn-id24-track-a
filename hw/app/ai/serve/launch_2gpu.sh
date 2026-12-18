#!/usr/bin/env bash
# Start Track A FastAPI workers for the serving capacity configuration.
# Usage: MODEL=best.pt ./launch_2gpu.sh c3
#        MODEL=baseline.pt ./launch_2gpu.sh c1
set -Eeuo pipefail

MODE="${1:-c3}"
case "$MODE" in
  c1|c2|c3) ;;
  *) echo "Usage: $0 {c1|c2|c3}" >&2; exit 2 ;;
esac

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RESULTS_DIR="${RESULTS_DIR:-$HOME/hw/results}"
SERVING_DIR="$RESULTS_DIR/serving"
WEIGHTS_DIR="$RESULTS_DIR/train/weights"
TRAIN_CONFIG="${TRAIN_CONFIG:-$RESULTS_DIR/train/train-config.json}"
MODEL_SPEC="${MODEL:-${MODEL_PATH:-best.pt}}"
MAX_BATCH="${MAX_BATCH:-32}"
BATCH_WAIT_MS="${BATCH_WAIT_MS:-5}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
PID_DIR="${PID_DIR:-/tmp/coolercheck-serving-pids}"

if [[ "$MODEL_SPEC" == "best.pt" || "$MODEL_SPEC" == "baseline.pt" ]]; then
  MODEL_FILE="$WEIGHTS_DIR/$MODEL_SPEC"
else
  MODEL_FILE="$MODEL_SPEC"
fi
if [[ ! -f "$MODEL_FILE" ]]; then
  echo "Model file not found: $MODEL_FILE" >&2
  exit 1
fi
if [[ ! -f "$TRAIN_CONFIG" ]]; then
  echo "Training config not found: $TRAIN_CONFIG" >&2
  exit 1
fi
if ! [[ "$MAX_BATCH" =~ ^[1-9][0-9]*$ ]] || ! [[ "$BATCH_WAIT_MS" =~ ^[0-9]+([.][0-9]+)?$ ]]; then
  echo "MAX_BATCH must be a positive integer and BATCH_WAIT_MS must be non-negative." >&2
  exit 2
fi

CONF_THRESHOLD="$(python3 - "$TRAIN_CONFIG" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as f:
    value = json.load(f).get("conf_threshold")
if value is None:
    raise SystemExit("conf_threshold is missing from train-config.json")
try:
    value = float(value)
except (TypeError, ValueError):
    raise SystemExit("conf_threshold in train-config.json is not numeric")
if not 0 <= value <= 1:
    raise SystemExit("conf_threshold must be between 0 and 1")
print(value)
PY
)" || { echo "Cannot read confidence threshold from $TRAIN_CONFIG" >&2; exit 1; }

# Serve at the training imgsz (train-config.json `imgsz` / `image_size`) unless IMGSZ is set.
IMGSZ="${IMGSZ:-$(python3 - "$TRAIN_CONFIG" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as f:
    cfg = json.load(f)
print(int(cfg.get("imgsz") or cfg.get("image_size") or 960))
PY
)}" || { echo "Cannot read imgsz from $TRAIN_CONFIG" >&2; exit 1; }

mkdir -p "$SERVING_DIR" "$PID_DIR"

# Stop workers started by this launcher without matching unrelated Python jobs.
for pidfile in "$PID_DIR"/*.pid; do
  [[ -f "$pidfile" ]] || continue
  read -r old_pid < "$pidfile" || true
  if [[ "${old_pid:-}" =~ ^[0-9]+$ ]] && kill -0 "$old_pid" 2>/dev/null; then
    kill "$old_pid" 2>/dev/null || true
  fi
  rm -f "$pidfile"
done

case "$MODE" in
  c1) PORTS=(8101); WORKER_BATCH=1 ;;
  c2) PORTS=(8101); WORKER_BATCH="$MAX_BATCH" ;;
  c3) PORTS=(8101 8102 8103 8104 8201 8202 8203 8204); WORKER_BATCH="$MAX_BATCH" ;;
esac

declare -a PIDS=()
cleanup_on_error() {
  local status=$?
  if (( status != 0 )); then
    for pid in "${PIDS[@]:-}"; do kill "$pid" 2>/dev/null || true; done
  fi
  exit "$status"
}
trap cleanup_on_error EXIT

for port in "${PORTS[@]}"; do
  gpu=0
  [[ "$port" == 82* ]] && gpu=1
  log_file="$SERVING_DIR/worker_${port}.log"
  CUDA_VISIBLE_DEVICES="$gpu" \
    PORT="$port" \
    MODEL_PATH="$MODEL_FILE" \
    CONF_THRESHOLD="$CONF_THRESHOLD" \
    IMGSZ="$IMGSZ" \
    MAX_BATCH="$WORKER_BATCH" \
    BATCH_WAIT_MS="$BATCH_WAIT_MS" \
    nohup python3 "$SCRIPT_DIR/server.py" >"$log_file" 2>&1 < /dev/null &
  pid=$!
  PIDS+=("$pid")
  printf '%s\n' "$pid" > "$PID_DIR/$port.pid"
done

python3 - "${PORTS[@]}" "$HEALTH_TIMEOUT" <<'PY'
import sys
import time
import urllib.error
import urllib.request

ports = [int(x) for x in sys.argv[1:-1]]
timeout = float(sys.argv[-1])
deadline = time.monotonic() + timeout
pending = set(ports)
last_error = {}
while pending and time.monotonic() < deadline:
    for port in tuple(pending):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1) as response:
                if response.status == 200:
                    pending.remove(port)
                    print(f"healthy: 127.0.0.1:{port}")
        except (OSError, urllib.error.URLError) as exc:
            last_error[port] = str(exc)
    if pending:
        time.sleep(0.5)
if pending:
    for port in sorted(pending):
        print(f"health check timed out on port {port}: {last_error.get(port, 'no response')}", file=sys.stderr)
    raise SystemExit(1)
PY

trap - EXIT
echo "Started mode=$MODE model=$MODEL_FILE conf_threshold=$CONF_THRESHOLD imgsz=$IMGSZ max_batch=$WORKER_BATCH batch_wait_ms=$BATCH_WAIT_MS ports=${PORTS[*]}"
