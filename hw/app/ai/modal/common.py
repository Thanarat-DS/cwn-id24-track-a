"""Shared Modal app configuration for the CoolerCheck GPU pipeline."""

from pathlib import Path

import modal

app = modal.App("hw-24a-l278mu")

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("nginx", "git", "ffmpeg", "libgl1", "libglib2.0-0")
    .pip_install(
        "ultralytics==8.3.253",  # train_yolo.py hooks trainer internals checked against this release
        "torch==2.8.0",
        "torchvision==0.23.0",
        "fastapi",
        "uvicorn[standard]",
        "pillow",
        "numpy",
        "pyyaml",
        "requests",
    )
    .add_local_dir("ai", remote_path="/root/hwapp/ai")
)

volume_data = modal.Volume.from_name("hw-data", create_if_missing=True)
volumes = {"/data": volume_data}
secret = modal.Secret.from_name("gh-evidence")

TAG = "hw-24a-l278mu"
NONCE = "l278muwx838i"
SEED = 1494100040
EXAMINEE = "24a"
GPU = "L4:2"
RESULTS = "/root/hw/results"
EVIDENCE = "/root/evidence"
PHASE_FILE = "/root/hw/PHASE"  # README: recorder.py --phase-file ~/hw/PHASE


def set_phase(name: str) -> None:
    """Write the current pipeline phase to its shared marker file."""
    phase_path = Path(PHASE_FILE)
    phase_path.parent.mkdir(parents=True, exist_ok=True)
    phase_path.write_text(f"{name}\n", encoding="utf-8")
