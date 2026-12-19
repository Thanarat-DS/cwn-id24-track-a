#!/usr/bin/env node
/**
 * Records /telemetry of the local web (AI_MODE=gpu) for gpu-load.gif and gpu-failover.gif.
 *
 * The counters on /telemetry count only the answers to work sent through this web, while the load generator
 * talks to NGINX on the GPU machine directly. So this script keeps a few items flowing through the web while
 * it records. The samples are made up here and never come from hidden_eval.
 *
 *   node dashboard/record_gpu_scene.mjs record --name gpu-failover --seconds 80 --advance c4
 *       → .evidence_tools/gpu-failover.webm and .json (start time, rows of every second)
 *   node dashboard/record_gpu_scene.mjs cut --name gpu-failover --from 25 --seconds 20 \
 *       --timeline ../results/serving/failover_timeline.json --out ../evidence/gif/gpu-failover.gif
 *
 * record options: --feed 8 (items kept waiting) · --advance GATE releases the gate once the video is running
 *   (needs METRICS_URL and CONTROL_TOKEN in the environment; the token is never printed or recorded).
 * cut: --from is a number of seconds into the video, or after t0_utc of --timeline, or a UTC time. Limits: 10 fps, 960 px, 20 s, 3 MB.
 * Env: BASE_URL (http://127.0.0.1:3430). Needs playwright, ffmpeg and gifsicle.
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TRACK = "a"; // a = images, b = texts
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOLS = path.join(APP, ".evidence_tools"); // gitignored
const BASE = (process.env.BASE_URL || "http://127.0.0.1:3430").replace(/\/$/, "");
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const name = opt("name", "gpu-load"), seconds = Number(opt("seconds", 20));
const file = (ext) => path.join(TOOLS, `${name}.${ext}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SIZE = { width: 960, height: 600 }, VIEW = { width: 1360, height: 850 }; // the 8 upstream rows and the build-stamp fit in VIEW

async function login(browser, username, extra = {}) {
  const context = await browser.newContext({ viewport: VIEW, locale: "th-TH", ...extra });
  const res = await context.request.post(`${BASE}/api/auth/login`, { data: { username, password: "Hw-test-pass" } });
  if (!res.ok()) throw new Error(`login ${username}: HTTP ${res.status()}`);
  return context;
}

/** A drawn shelf (track A), so no real or hidden image is needed. */
async function shelf(context) {
  const page = await context.newPage();
  const b64 = await page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 640, height: 640 }), g = c.getContext("2d");
    g.fillStyle = "#e9eef2"; g.fillRect(0, 0, 640, 640);
    for (let i = 0; i < 24; i++) {
      g.fillStyle = ["#8b1a1a", "#f08a1c", "#2e9e4f"][i % 3];
      g.fillRect(24 + (i % 12) * 50, 64 + Math.floor(i / 12) * 150, 32, 86);
    }
    return c.toDataURL("image/jpeg", 0.8).split(",")[1];
  });
  await page.close();
  return Buffer.from(b64, "base64");
}

async function record() {
  fs.mkdirSync(TOOLS, { recursive: true });
  const gate = opt("advance", null), keep = Number(opt("feed", 8));
  if (gate && !(process.env.METRICS_URL && process.env.CONTROL_TOKEN)) throw new Error("--advance needs METRICS_URL and CONTROL_TOKEN");
  const browser = await chromium.launch();
  const staff = await login(browser, "staff1");
  const image = TRACK === "a" ? await shelf(staff) : null;
  const texts = ["Where is my order, it has not arrived yet?", "I want to change my shipping address.", "How do I cancel my subscription?", "My invoice shows the wrong amount."];
  let sent = 0;
  const send = async (n) => {
    const data = TRACK === "a"
      ? { multipart: new FormData() }
      : { data: { texts: Array.from({ length: n }, (_, i) => texts[(sent + i) % texts.length]), urgent: false } };
    if (TRACK === "a") {
      data.multipart.append("urgent", "false");
      for (let i = 0; i < n; i++) data.multipart.append("files", new File([image], `a8_f8_s8_scene${String(sent + i).padStart(4, "0")}.jpg`, { type: "image/jpeg" }));
    }
    const res = await staff.request.post(`${BASE}/api/batches`, data);
    if (!res.ok()) throw new Error(`send: HTTP ${res.status()} ${(await res.text()).slice(0, 200)}`);
    sent += n;
  };

  const admin = await login(browser, "admin1", { recordVideo: { dir: TOOLS, size: SIZE } });
  const page = await admin.newPage(), start = Date.now();
  await page.goto(`${BASE}/telemetry`);
  await page.locator('[data-testid="build-stamp"]').waitFor();
  const meta = { base_url: BASE, video_start_utc: new Date(start).toISOString(), released: null, samples: [] };
  if (gate) {
    const res = await fetch(`${process.env.METRICS_URL.replace(/\/(metrics)?$/, "")}/advance?gate=${encodeURIComponent(gate)}`,
      { method: "POST", headers: { "X-Control-Token": process.env.CONTROL_TOKEN } });
    if (!res.ok) throw new Error(`release ${gate}: HTTP ${res.status}`);
    meta.released = { gate, utc: new Date().toISOString() };
  }
  let problem = null;
  for (const end = start + seconds * 1000; Date.now() < end; await sleep(250)) {
    const t = await (await admin.request.get(`${BASE}/api/telemetry`)).json();
    const second = Math.floor((Date.now() - start) / 1000);
    if (meta.samples.at(-1)?.second !== second) meta.samples.push({ second, pending: t.pending, rows: t.upstreams.map((u) => [u.upstream, u.state, u.count]) });
    if (t.pending < keep) await send(Math.min(30, keep - t.pending)).catch((e) => { problem = e.message; });
  }
  const video = page.video();
  await admin.close(); await video.saveAs(file("webm")); await video.delete(); await browser.close();
  fs.writeFileSync(file("json"), JSON.stringify(meta, null, 1) + "\n");
  const last = new Map();
  for (const s of meta.samples) for (const [u, state] of s.rows) {
    if (last.get(u) !== state) console.log(`${String(s.second).padStart(4)} s  ${u} ${state}`);
    last.set(u, state);
  }
  console.log(`sent ${sent} items · video starts ${meta.video_start_utc} · ${file("webm")}${problem ? `\nlast send problem: ${problem}` : ""}`);
}

function cut() {
  const meta = JSON.parse(fs.readFileSync(file("json"), "utf8"));
  const from = opt("from", "0"), timeline = opt("timeline", null), since = (utc) => (Date.parse(utc) - Date.parse(meta.video_start_utc)) / 1000;
  const zero = timeline ? since(JSON.parse(fs.readFileSync(timeline, "utf8")).t0_utc) : 0;
  const at = /^[\d.]+$/.test(from) ? zero + Number(from) : since(from);
  if (!(at >= 0) || seconds > 20) throw new Error(`cut at ${at} s for ${seconds} s is outside the limits`);
  const out = path.resolve(opt("out", file("gif")));
  for (const [colors, lossy] of [[96, 40], [64, 80], [32, 160]]) {
    execFileSync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-ss", String(at), "-t", String(seconds), "-i", file("webm"), "-filter_complex",
      `fps=10,scale=960:-2,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, out]);
    execFileSync("gifsicle", ["-b", "-O3", `--lossy=${lossy}`, out]);
    if (fs.statSync(out).size <= 2.9e6) break;
  }
  console.log(`${out} · ${(fs.statSync(out).size / 1e6).toFixed(2)} MB · video second ${at.toFixed(1)}–${(at + seconds).toFixed(1)}`);
}

if (args[0] === "record") await record();
else if (args[0] === "cut") cut();
else { console.log("usage: record_gpu_scene.mjs record|cut --name NAME [--seconds N] [--advance GATE] [--feed N] [--from UTC|SECONDS] [--out FILE]"); process.exit(2); }
