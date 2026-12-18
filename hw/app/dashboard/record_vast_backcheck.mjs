#!/usr/bin/env node
/**
 * Vast.ai Backcheck Video Recorder (<= 60s, 1280x720, <= 10 MB) — reusable for Track A & B.
 * Must be run WITHIN 60 MINUTES after destroying the Vast.ai instance (Phase E1 / Step 7.4).
 *
 * Records 1 continuous video:
 *   1) Vast.ai Billing page (showing the destroyed instance's tag, start/end time, cost)
 *   2) Vast.ai Instances page (showing it is EMPTY)
 * Injects UTC clock + NONCE badge in corner and blurs email, credit balance, and API keys.
 * Converts WebM -> H.264 MP4 (1280x720, <= 10 MB).
 *
 * Usage:
 *   NONCE=k7m2qx9d4tza \
 *     node hw/app/dashboard/record_vast_backcheck.mjs   # run from the repo root
 */
import { chromium } from "playwright";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

// Default locations, resolved from this file (hw/app/dashboard/ -> repo root); every one can be overridden by its env var.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const TOOLS_DIR = path.join(REPO_ROOT, ".evidence_tools"); // raw frames / screenshots / videos (gitignored; they go to evidence-live, not main)
const SECRETS_DIR = path.resolve(REPO_ROOT, "..", "secrets"); // Vast.ai storage state stays OUTSIDE the repo (homework rule)

const NONCE = process.env.NONCE || "l278muwx838i";
const STORAGE_STATE =
  process.env.VAST_STATE ||
  path.join(SECRETS_DIR, "vast_state.json");
const OUT_MP4 =
  process.env.OUT_MP4 ||
  path.join(TOOLS_DIR, "vast_backcheck.mp4");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vast-backcheck-"));

async function injectOverlayAndBlur(page) {
  await page.evaluate((nonce) => {
    // Blur emails, credit balances, API keys
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const toBlur = new Set();
    while (walker.nextNode()) {
      const t = walker.currentNode.nodeValue || "";
      if (/@/.test(t) || /credit|balance|api.?key/i.test(t)) {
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

console.log("[backcheck] Visiting Vast.ai Billing page...");
await page.goto("https://cloud.vast.ai/billing/", { waitUntil: "networkidle", timeout: 30_000 }).catch(() => {});
await injectOverlayAndBlur(page);
await page.waitForTimeout(8000);

console.log("[backcheck] Visiting Vast.ai Instances page (confirming empty)...");
await page.goto("https://cloud.vast.ai/instances/", { waitUntil: "networkidle", timeout: 30_000 }).catch(() => {});
await injectOverlayAndBlur(page);
await page.waitForTimeout(8000);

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
