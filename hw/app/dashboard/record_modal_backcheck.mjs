#!/usr/bin/env node
/**
 * Modal Backcheck Video Recorder (<= 60 s, 1280x720, <= 10 MB) · Track A · hw-24a-l278mu.
 * Run after the session has finished and `modal app stop hw-24a-l278mu` (Phase E1 · stand-in for
 * vast_backcheck.mp4; the evidence name is evidence/live/modal_backcheck.mp4).
 *
 * Records 1 continuous video:
 *   1) Usage tab of the app (start time, GPU/CPU/memory cost and total of the run) · a workspace member can open it
 *   2) Modal Apps page (no active hw-24a-l278mu), then its Stopped tab (our app listed there)
 * Injects a UTC clock + NONCE badge in the corner and blurs email, balance, token and key text.
 * Converts WebM -> H.264 MP4 (1280x720, <= 10 MB).
 *
 * Usage (from app/):
 *   MODAL_APP_ID=ap-... node dashboard/record_modal_backcheck.mjs
 * MODAL_APP_ID is the id of the stopped app (session log, or `modal app list`).
 * Optional: MODAL_STATE (secrets/modal_state.json beside the repo, outside the repo), MODAL_APPS_URL, MODAL_USAGE_URL,
 *   TAG, NONCE, OUT_MP4 (app/.evidence_tools/modal_backcheck.mp4), ALLOW_RUNNING=1 (rehearsal while the app still runs).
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
  console.log("MODAL_APP_ID=ap-... [MODAL_STATE=...] [OUT_MP4=...] node dashboard/record_modal_backcheck.mjs\n" +
    "Records Modal Usage then Apps (<= 60 s) with a UTC clock + nonce badge -> modal_backcheck.mp4");
  process.exit(0);
}

const NONCE = process.env.NONCE || "l278muwx838i";
const STORAGE_STATE = process.env.MODAL_STATE || path.join(SECRETS_DIR, "modal_state.json");
const TAG = process.env.TAG || "hw-24a-l278mu";
const MODAL_APPS_URL = process.env.MODAL_APPS_URL || "https://modal.com/apps/tumme/main";
const APP_ID = process.env.MODAL_APP_ID || "";
const MODAL_USAGE_URL = process.env.MODAL_USAGE_URL || `${MODAL_APPS_URL}/${APP_ID}?activeTab=usage`;
if (!/^ap-\w+$/.test(APP_ID) && !process.env.MODAL_USAGE_URL) throw new Error("set MODAL_APP_ID=ap-... (the app of this run)");
const OUT_MP4 = process.env.OUT_MP4 || path.join(TOOLS_DIR, "modal_backcheck.mp4");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "modal-backcheck-"));

/** Runs before the page's own scripts: private text is blurred before its first paint, and the clock is always on. */
function overlayAndBlur(nonce) {
  const PRIVATE = /@|credit|balance|token|secret|api.?key/i;
  const blur = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const check = (n) => {
      if (!PRIVATE.test(n.nodeValue || "") || !n.parentElement || /^(SCRIPT|STYLE|TITLE)$/.test(n.parentElement.tagName)) return;
      (n.parentElement.closest("a, button") || n.parentElement).style.setProperty("filter", "blur(10px)", "important");
    };
    if (root.nodeType === Node.TEXT_NODE) check(root);
    while (walker.nextNode()) check(walker.currentNode);
  };
  const badge = document.createElement("div");
  badge.style.cssText = "position:fixed;bottom:10px;right:10px;z-index:2147483647;background:#0f172a;color:#fde047;" +
    "border:1px solid #38bdf8;padding:6px 12px;border-radius:6px;font:700 13px monospace";
  const tick = () => {
    badge.textContent = `UTC: ${new Date().toISOString().slice(0, 19)}Z | nonce: ${nonce}`;
    if (document.body && !badge.isConnected) document.body.appendChild(badge);
  };
  new MutationObserver((list) => {
    for (const m of list) m.type === "characterData" ? blur(m.target) : m.addedNodes.forEach(blur);
  }).observe(document, { childList: true, characterData: true, subtree: true });
  setInterval(tick, 250);
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  storageState: fs.existsSync(STORAGE_STATE) ? STORAGE_STATE : undefined,
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: tmpDir, size: { width: 1280, height: 720 } },
});
await ctx.addInitScript(overlayAndBlur, NONCE);
const page = await ctx.newPage();
const problems = [];
const see = async (what, check, arg) =>
  page.waitForFunction(check, arg, { timeout: 12_000 }).catch(() => problems.push(`not seen: ${what}`));

console.log("[backcheck] Usage tab of the app...");
await page.goto(MODAL_USAGE_URL, { waitUntil: "domcontentloaded", timeout: 20_000 });
await see("the app's total usage", (tag) => document.body.innerText.includes(tag) && /Total usage\s*\$[\d.]+/.test(document.body.innerText), TAG);
await page.waitForTimeout(9_000);
await page.getByText("Cycle resource breakdown").first().evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "start" }))
  .catch(() => problems.push("not seen: resource breakdown"));
await page.waitForTimeout(8_000);

console.log(`[backcheck] Apps page (no active ${TAG})...`);
await page.goto(MODAL_APPS_URL, { waitUntil: "domcontentloaded", timeout: 20_000 });
await see("the list of active apps", () => /Nothing more to load|No (active )?apps|no results/i.test(document.body.innerText));
if (!process.env.ALLOW_RUNNING && (await page.locator("main, body").first().innerText()).includes(TAG)) problems.push(`${TAG} is still active`);
await page.waitForTimeout(9_000);
await page.getByText("Stopped", { exact: true }).first().click({ timeout: 5_000 }).catch(() => problems.push("no Stopped tab"));
if (!process.env.ALLOW_RUNNING) await see(`${TAG} in the Stopped tab`, (tag) => document.body.innerText.includes(tag), TAG);
await page.waitForTimeout(7_000);

const videoPath = await page.video().path();
await ctx.close();
await browser.close();

fs.mkdirSync(path.dirname(OUT_MP4), { recursive: true });
execFileSync("ffmpeg", [
  "-y",
  "-i",
  videoPath,
  "-t",
  "59",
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
if (problems.length) {
  console.log(`[backcheck] PROBLEM: ${problems.join(" · ")}`);
  process.exit(1);
}
console.log("[backcheck] OK");
