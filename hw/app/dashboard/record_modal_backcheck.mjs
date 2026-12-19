#!/usr/bin/env node
/**
 * Modal Backcheck Video Recorder (<= 60 s, 1280x720, <= 10 MB) · Track A · hw-24a-l278mu.
 * Run after the session has finished and `modal app stop hw-24a-l278mu` (Phase E1 · stand-in for
 * vast_backcheck.mp4; the evidence name is evidence/live/modal_backcheck.mp4).
 *
 * Records 1 continuous video:
 *   1) Modal Usage page (the app's GPU usage and cost for the run)
 *   2) Modal Apps page (no running app/function of hw-24a-l278mu)
 * Injects a UTC clock + NONCE badge in the corner and blurs email, balance, token and key text.
 * Converts WebM -> H.264 MP4 (1280x720, <= 10 MB).
 *
 * Usage (from app/):
 *   NONCE=l278muwx838i node dashboard/record_modal_backcheck.mjs
 * Optional: MODAL_STATE (secrets/modal_state.json beside the repo, outside the repo), MODAL_USAGE_URL,
 *   MODAL_APPS_URL, OUT_MP4 (app/.evidence_tools/modal_backcheck.mp4), DWELL_MS (20000 per page).
 */
import { chromium } from "playwright";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

// Same locations as dashboard_server.mjs / capture_timelapse.mjs; every one can be overridden by its env var.
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOLS_DIR = path.join(APP_DIR, ".evidence_tools"); // gitignored; the video goes to evidence-live, not main
const SECRETS_DIR = path.resolve(APP_DIR, "..", "..", "..", "secrets"); // Modal storage state stays OUTSIDE the repo

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log("NONCE=l278muwx838i [MODAL_STATE=...] [OUT_MP4=...] node dashboard/record_modal_backcheck.mjs\n" +
    "Records Modal Usage then Apps (<= 60 s) with a UTC clock + nonce badge -> modal_backcheck.mp4");
  process.exit(0);
}

const NONCE = process.env.NONCE || "l278muwx838i";
const STORAGE_STATE = process.env.MODAL_STATE || path.join(SECRETS_DIR, "modal_state.json");
const MODAL_USAGE_URL = process.env.MODAL_USAGE_URL || "https://modal.com/settings/usage";
const MODAL_APPS_URL = process.env.MODAL_APPS_URL || "https://modal.com/apps";
const OUT_MP4 = process.env.OUT_MP4 || path.join(TOOLS_DIR, "modal_backcheck.mp4");
const DWELL_MS = Number(process.env.DWELL_MS || 20000); // 2 pages + loading stays under 60 s

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "modal-backcheck-"));

async function injectOverlayAndBlur(page) {
  await page.evaluate((nonce) => {
    // Blur emails, credit balances, API keys
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const toBlur = new Set();
    while (walker.nextNode()) {
      const t = walker.currentNode.nodeValue || "";
      if (/@/.test(t) || /credit|balance|token|secret|api.?key/i.test(t)) {
        if (walker.currentNode.parentElement) toBlur.add(walker.currentNode.parentElement);
      }
    }
    for (const el of toBlur) {
      el.style.filter = "blur(10px)";
    }
    // Corner UTC clock + nonce badge
    let badge = document.getElementById("hw-backcheck-badge");
    if (!badge) {
      badge = document.createElement("div");
      badge.id = "hw-backcheck-badge";
      Object.assign(badge.style, {
        position: "fixed",
        top: "10px",
        right: "10px",
        zIndex: "999999",
        background: "rgba(15, 23, 42, 0.92)",
        color: "#fde047",
        border: "1px solid #38bdf8",
        padding: "6px 12px",
        borderRadius: "6px",
        fontFamily: "monospace",
        fontSize: "13px",
        fontWeight: "700",
      });
      document.body.appendChild(badge);
      setInterval(() => {
        badge.textContent = `UTC: ${new Date().toISOString().slice(0, 19)}Z | nonce: ${nonce}`;
      }, 500);
    }
    badge.textContent = `UTC: ${new Date().toISOString().slice(0, 19)}Z | nonce: ${nonce}`;
  }, NONCE);
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  storageState: fs.existsSync(STORAGE_STATE) ? STORAGE_STATE : undefined,
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: tmpDir, size: { width: 1280, height: 720 } },
});
const page = await ctx.newPage();

console.log("[backcheck] Modal Usage page...");
await page.goto(MODAL_USAGE_URL, { waitUntil: "networkidle", timeout: 20_000 }).catch(() => {});
await injectOverlayAndBlur(page);
await page.waitForTimeout(DWELL_MS);

console.log("[backcheck] Modal Apps page (no running hw-24a-l278mu)...");
await page.goto(MODAL_APPS_URL, { waitUntil: "networkidle", timeout: 20_000 }).catch(() => {});
await injectOverlayAndBlur(page);
await page.waitForTimeout(DWELL_MS);

const videoPath = await page.video().path();
await ctx.close();
await browser.close();

fs.mkdirSync(path.dirname(OUT_MP4), { recursive: true });
execFileSync("ffmpeg", [
  "-y",
  "-i",
  videoPath,
  "-t",
  "55",
  "-vf",
  "scale=1280:720",
  "-c:v",
  "libx264",
  "-crf",
  "28",
  "-preset",
  "slow",
  "-pix_fmt",
  "yuv420p",
  OUT_MP4,
]);
fs.rmSync(tmpDir, { recursive: true, force: true });
const mb = (fs.statSync(OUT_MP4).size / (1024 * 1024)).toFixed(2);
console.log(`[backcheck] Saved ${OUT_MP4} (${mb} MB)`);
