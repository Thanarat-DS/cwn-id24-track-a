#!/usr/bin/env node
/**
 * Timelapse Capture Script for the Modal session (every 20 s) · Track A · hw-24a-l278mu.
 *
 * 1. Captures the Modal Apps page using a saved storageState (kept OUTSIDE the repo), blurring
 *    email / balance / token text -> writes latest_modal.jpg for Dashboard Panel 1.
 * 2. Captures the Live Training Dashboard (1280x720) as JPEG quality 70 (<= 150 KB).
 * 3. POSTs the frame at once to the session's metrics server:
 *      POST ${METRICS_URL}/frame?name=<phase>_NNNN.jpg   (header X-Control-Token, body = JPEG)
 *    The session writes it to ~/evidence/evidence/live/timelapse/frames/<name>, so recorder.py
 *    hashes it into heartbeat.jsonl (K15). The session only accepts a frame whose prefix equals the
 *    current phase, so frames are POSTed only while GET /metrics reports PHASE (train or eval).
 *
 * Usage (from app/; CONTROL_TOKEN is the token the session printed · never write it to a file):
 *   PHASE=train METRICS_URL=https://<tunnel-9000> CONTROL_TOKEN=<token> \
 *     node dashboard/capture_timelapse.mjs
 * Optional: START_INDEX (default 1 · duplicates are skipped by bumping the index), MAX_FRAMES (180),
 *   DASHBOARD_URL (http://127.0.0.1:3499), MODAL_STATE (secrets/modal_state.json beside the repo),
 *   MODAL_APPS_URL (https://modal.com/apps), STOP_WHEN_PHASE_ENDS=1 (exit when the phase moves on).
 */
import { chromium } from "playwright";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

// Same locations as dashboard_server.mjs (app/.evidence_tools is gitignored · secrets stay outside the repo).
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOLS_DIR = path.join(APP_DIR, ".evidence_tools");
const SECRETS_DIR = path.resolve(APP_DIR, "..", "..", "..", "secrets");

const PHASE = process.env.PHASE || "train"; // train or eval
if (!["train", "eval"].includes(PHASE)) {
  console.error("PHASE must be train or eval");
  process.exit(2);
}
const METRICS_URL = (process.env.METRICS_URL || "").replace(/\/$/, "");
const CONTROL_TOKEN = process.env.CONTROL_TOKEN || "";
const DASHBOARD_URL = process.env.DASHBOARD_URL || "http://127.0.0.1:3499";
const MODAL_APPS_URL = process.env.MODAL_APPS_URL || "https://modal.com/apps";
const STORAGE_STATE = process.env.MODAL_STATE || path.join(SECRETS_DIR, "modal_state.json");
const MODAL_SHOT_PATH = process.env.MODAL_SHOT_PATH || path.join(TOOLS_DIR, "latest_modal.jpg");
const LOCAL_FRAMES_DIR = process.env.LOCAL_FRAMES_DIR || path.join(TOOLS_DIR, `frames_${PHASE}`);
const MAX_FRAMES = Number(process.env.MAX_FRAMES || 180); // <= 60 min at 20 s
const STOP_WHEN_PHASE_ENDS = process.env.STOP_WHEN_PHASE_ENDS === "1";
let index = Number(process.env.START_INDEX || 1);

if (!METRICS_URL || !CONTROL_TOKEN) {
  console.error("METRICS_URL and CONTROL_TOKEN are required (printed by ai/modal/session.py)");
  process.exit(2);
}
fs.mkdirSync(LOCAL_FRAMES_DIR, { recursive: true });

async function blurSensitiveText(page) {
  await page.addStyleTag({ content: ".hw-blur-pii { filter: blur(10px) !important; user-select: none !important; }" });
  await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const toBlur = new Set();
    while (walker.nextNode()) {
      const t = walker.currentNode.nodeValue || "";
      if (/@/.test(t) || /credit|balance|token|secret|api.?key/i.test(t) || /\$\d+\.\d{2}/.test(t)) {
        if (walker.currentNode.parentElement) toBlur.add(walker.currentNode.parentElement);
      }
    }
    for (const el of toBlur) el.classList.add("hw-blur-pii");
  });
}

async function currentPhase() {
  const r = await fetch(`${METRICS_URL}/metrics`, { signal: AbortSignal.timeout(5000), cache: "no-store" });
  if (!r.ok) throw new Error(`metrics HTTP ${r.status}`);
  return (await r.json()).phase;
}

async function postFrame(name, body) {
  const r = await fetch(`${METRICS_URL}/frame?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "X-Control-Token": CONTROL_TOKEN, "Content-Type": "image/jpeg" },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

const browser = await chromium.launch({ headless: true });
const modalCtx = await browser.newContext({
  storageState: fs.existsSync(STORAGE_STATE) ? STORAGE_STATE : undefined,
  viewport: { width: 1280, height: 720 },
});
const modalPage = await modalCtx.newPage();
const dashPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });

console.log(`[timelapse] phase=${PHASE} start_index=${index} max_frames=${MAX_FRAMES} interval=20s -> ${METRICS_URL}/frame`);
await modalPage.goto(MODAL_APPS_URL, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
await dashPage.goto(DASHBOARD_URL, { waitUntil: "domcontentloaded", timeout: 15_000 });

let sent = 0;
let seenPhase = false;
let silent = 0; // checks in a row without an answer from /metrics
while (sent < MAX_FRAMES) {
  const t0 = Date.now();
  try {
    await modalPage.reload({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => {});
    // The list arrives after the page: wait for this app's name (or the end of the list), not for the grey placeholders.
    await modalPage.waitForFunction((tag) => document.body.innerText.includes(tag) || /Nothing more to load/.test(document.body.innerText),
      process.env.TAG || "hw-24a-l278mu", { timeout: 10_000 }).catch(() => console.warn("[timelapse] the Modal app list did not load in 10 s"));
    await blurSensitiveText(modalPage);
    await modalPage.screenshot({ path: MODAL_SHOT_PATH, type: "jpeg", quality: 65 });
  } catch (err) {
    console.warn("[timelapse] modal screenshot warn:", err.message);
  }

  let phase = null;
  try {
    phase = await currentPhase();
  } catch (err) {
    console.warn("[timelapse] metrics warn:", err.message);
  }
  silent = phase ? 0 : silent + 1;
  if (silent >= 15) { // the session is gone: stop instead of waiting for ever (about 5 min)
    console.error("[timelapse] no metrics for 15 checks · stopping");
    process.exitCode = 1;
    break;
  }
  if (phase === PHASE) {
    seenPhase = true;
    await new Promise((r) => setTimeout(r, 1500)); // let the dashboard pick up the new Modal shot
    const body = await dashPage.screenshot({ type: "jpeg", quality: 70 });
    for (let attempt = 0; attempt < 5; attempt++) {
      const name = `${PHASE}_${String(index).padStart(4, "0")}.jpg`;
      try {
        const res = await postFrame(name, body);
        if (res.status === 200) {
          fs.writeFileSync(path.join(LOCAL_FRAMES_DIR, name), body);
          console.log(`[timelapse] ${name} (${(body.length / 1024).toFixed(1)} KB) sha256=${res.json.sha256}`);
          index++;
          sent++;
        } else if (res.status === 409 && /already exists/.test(res.json.error || "")) {
          index++; // a previous run of this script already sent this number
          continue;
        } else {
          console.warn(`[timelapse] ${name} rejected: HTTP ${res.status} ${res.json.error || ""}`);
        }
      } catch (err) {
        console.error(`[timelapse] POST failed for ${name}:`, err.message);
      }
      break;
    }
  } else {
    console.log(`[timelapse] phase is ${phase ?? "unknown"}, not ${PHASE} · no frame`);
    if (STOP_WHEN_PHASE_ENDS && seenPhase && phase) break;
  }

  const sleepMs = Math.max(1000, 20_000 - (Date.now() - t0));
  await new Promise((r) => setTimeout(r, sleepMs));
}

await browser.close();
console.log(`[timelapse] done · ${sent} frames sent · next index ${index}`);
