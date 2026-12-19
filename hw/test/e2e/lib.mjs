/**
 * Shared end-to-end runner: one browser context and one video per Test Case, then one GIF per Test Case.
 * Needs: playwright (chromium) and ffmpeg. See run.mjs for usage.
 */
import { chromium } from "playwright";
import { execFile, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
export const BASE = (process.env.BASE_URL || "http://127.0.0.1:3430").replace(/\/$/, "");
export const TEST_KEY = process.env.TEST_KEY || "hw-test-key";
export const PASSWORD = "Hw-test-pass";
const SIZE = { width: 960, height: 600 };
const FONT = process.env.GIF_FONT || "/usr/share/fonts/opentype/tlwg/Loma-Bold.otf";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const tid = (name) => `[data-testid="${name}"]`;
export const FINAL = ["OK", "WARN", "ALERT", "INVALID", "ERROR"];

export class ExpectationError extends Error {}
export function expect(ok, message) {
  if (!ok) throw new ExpectationError(message);
}
export function equal(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  expect(a === e, `${label}: คาด ${e} ได้ ${a}`);
}
export async function until(fn, label, timeout = 30_000, step = 150) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(step);
  }
  throw new ExpectationError(`รอเกิน ${timeout / 1000} วินาที: ${label}`);
}

export async function testApi(pathname, body) {
  const r = await fetch(BASE + pathname, {
    method: "POST",
    headers: { "X-Test-Key": TEST_KEY, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status !== 200) throw new Error(`${pathname} → HTTP ${r.status}`);
}
export const reset = () => testApi("/api/test/reset");
export const pause = (paused) => testApi("/api/test/dispatcher", { paused });

/** A signed-in API client that does not touch the recorded page. */
export async function api(user) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: user, password: PASSWORD }),
  });
  const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(BASE + p, { method, body, headers: { Cookie: cookie, ...headers } });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text, retryAfter: res.headers.get("retry-after") };
  };
  return {
    status: r.status,
    get: (p) => call("GET", p),
    json: (p, data) => call("POST", p, JSON.stringify(data), { "Content-Type": "application/json" }),
    form: (p, fd) => call("POST", p, fd),
    items: async () => (await call("GET", "/api/results")).json.items,
  };
}

const cases = [];
export function tc(id, title, meta, fn) {
  if (cases.some((c) => c.id === id)) throw new Error(`duplicate ${id}`);
  cases.push({ id, title, ...meta, fn });
}
export const allCases = () => cases;

class Session {
  constructor(page, context) {
    this.page = page;
    this.context = context;
  }
  /** Sign in without recording the login form every time. */
  async as(user) {
    const r = await this.context.request.post(`${BASE}/api/auth/login`, { data: { username: user, password: PASSWORD } });
    expect(r.status() === 200, `ล็อกอิน ${user} ได้ HTTP ${r.status()}`);
  }
  async open(p) {
    await this.page.goto(BASE + p);
    await this.page.locator(tid("build-stamp")).waitFor();
  }
  async loginForm(user, password) {
    await this.open("/login");
    await this.page.fill(tid("login-username"), user);
    await this.page.fill(tid("login-password"), password);
    await this.page.click(tid("login-submit"));
  }
  row(item) {
    return this.page.locator(`${tid("result-row")}[data-item="${item}"]`).first();
  }
  attrs(locator) {
    return locator.evaluate((el) => Object.fromEntries([...el.attributes].filter((a) => a.name.startsWith("data-")).map((a) => [a.name.slice(5), a.value])));
  }
  async finalRow(item, timeout = 30_000) {
    const row = this.row(item);
    await row.waitFor({ timeout });
    const data = await until(async () => {
      const d = await this.attrs(row).catch(() => null);
      return d && FINAL.includes(d.status) ? d : null;
    }, `${item} ได้สถานะสุดท้าย`, timeout);
    await row.scrollIntoViewIfNeeded();
    return data;
  }
  async errorText(id) {
    const el = this.page.locator(tid(id));
    await until(async () => (await el.count()) && (await el.first().innerText()).trim(), `${id} มีข้อความ`, 10_000);
    return (await el.first().innerText()).trim();
  }
}

/** The screen recorder can lose its last frames on a busy machine, so the GIF ends with one second of `last`, a screenshot of the same page. */
async function gif(video, last, out, caption, color) {
  const { stdout } = await exec("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video]);
  const text = out.replace(/\.gif$/, ".txt");
  // Loma has no glyph for these signs.
  fs.writeFileSync(text, caption.replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/→/g, "->"));
  // Too big: fewer colours first, then a faster replay, so the picture stays readable.
  for (const [colors, dither, lossy, seconds] of [[96, "bayer:bayer_scale=4", 80, 18], [48, "none", 80, 18], [64, "none", 80, 10], [32, "none", 200, 10]]) {
    const speed = Math.max(1, Number(stdout) / seconds);
    const chain = `[0:v]setpts=PTS/${speed.toFixed(3)},fps=10,scale=960:600,setsar=1,format=rgb24[v];[1:v]fps=10,scale=960:600,setsar=1,format=rgb24[end];` +
      `[v][end]concat=n=2:v=1,pad=iw:ih+44:0:44:color=${color},` +
      `drawtext=fontfile=${FONT}:textfile=${text}:x=14:y=11:fontsize=20:fontcolor=white,split[a][b];` +
      `[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=${dither}:diff_mode=rectangle`;
    await exec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", video, "-loop", "1", "-framerate", "10", "-t", "1", "-i", last, "-filter_complex", chain, out], { maxBuffer: 1 << 24 });
    await exec("gifsicle", ["-b", "-O3", `--lossy=${lossy}`, out]);
    if (fs.statSync(out).size <= 2.9e6) break;
  }
  fs.unlinkSync(text);
}

export async function run({ outDir, gifDir, only, jobs = 6 }) {
  fs.mkdirSync(outDir, { recursive: true });
  const videoDir = fs.mkdtempSync("/tmp/e2e-video-");
  const browser = await chromium.launch();
  const version = browser.version();
  const list = cases.filter((c) => !only || only.test(c.id));
  const results = [];
  const started = new Date();
  for (const c of list) {
    // Preparation that should not fill the recording runs before the video starts.
    let setupError = null;
    if (c.setup) await c.setup().catch((e) => { setupError = e; });
    const context = await browser.newContext({
      viewport: SIZE, locale: "th-TH", timezoneId: "Asia/Bangkok", acceptDownloads: true,
      ...(gifDir ? { recordVideo: { dir: videoDir, size: SIZE } } : {}),
    });
    context.setDefaultTimeout(15_000);
    const page = await context.newPage();
    const s = new Session(page, context);
    const t0 = Date.now();
    const r = { id: c.id, title: c.title, refs: c.refs, expected: c.expected, ok: false, actual: "" };
    try {
      if (setupError) throw setupError;
      r.actual = (await c.fn(s)) || c.expected;
      r.ok = true;
    } catch (e) {
      r.actual = String(e.message || e).split("\n")[0];
      r.kind = e instanceof ExpectationError ? "expectation" : "script";
    }
    r.ms = Date.now() - t0;
    if (gifDir) {
      await sleep(700);
      r.last = path.join(videoDir, `${c.id}.png`);
      await page.screenshot({ path: r.last });
    }
    else if (!r.ok) await page.screenshot({ path: path.join(outDir, `${c.id}.png`) }).catch(() => {});
    const video = page.video();
    await context.close();
    if (gifDir && video) r.video = await video.path();
    results.push(r);
    console.log(`${r.ok ? "PASS" : "FAIL"} ${c.id.padEnd(11)} ${c.title}${r.ok ? "" : ` → ${r.actual}`}`);
  }
  await browser.close();

  if (gifDir) {
    fs.mkdirSync(gifDir, { recursive: true });
    const queue = [...results];
    await Promise.all(Array.from({ length: jobs }, async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const file = path.join(gifDir, `${r.id}.gif`);
        await gif(r.video, r.last, file, `${r.ok ? "PASS" : "FAIL"} · ${r.id} · คาด: ${r.expected}`.replace(/\s+/g, " "), r.ok ? "0x14532d" : "0x7f1d1d");
        r.gif = `${r.id}.gif`;
        r.gifBytes = fs.statSync(file).size;
        delete r.video; delete r.last;
      }
    }));
  }
  fs.rmSync(videoDir, { recursive: true, force: true });
  const summary = {
    base_url: BASE, started_utc: started.toISOString(), finished_utc: new Date().toISOString(),
    browser: `chromium ${version}`, bug_mode: process.env.EXPECT_BUG_MODE === "1",
    total: results.length, passed: results.filter((r) => r.ok).length, results,
  };
  fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify(summary, null, 1) + "\n");
  console.log(`\n${summary.passed}/${summary.total} passed`);
  return summary;
}

/** Runs a docker compose command for the stack under test. */
export function compose(args) {
  const dir = process.env.COMPOSE_DIR || new URL("../../app/", import.meta.url).pathname;
  const project = process.env.COMPOSE_PROJECT ? ["-p", process.env.COMPOSE_PROJECT] : [];
  return execSync(["docker", "compose", ...project, "--env-file", process.env.COMPOSE_ENV || ".env.example", ...args].join(" "), {
    cwd: dir, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", shell: "/bin/bash",
  });
}

/** Runs a command and returns what it printed, with the exit code when it is not 0. */
export async function shell(command, cwd) {
  const { stdout, stderr } = await exec("bash", ["-c", command], { cwd, maxBuffer: 1 << 24 })
    .catch((e) => ({ stdout: e.stdout || "", stderr: `${e.stderr || ""}\nexit=${e.code}` }));
  return `$ ${command}\n${stdout}${stderr}`.trimEnd();
}

/** Shows command output as a page, for Test Cases that check files and not the web. */
export async function showText(s, text) {
  const safe = text.split("\n").slice(-30).join("\n").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  await s.page.setContent(`<body style="margin:0;background:#0b0f14"><pre style="color:#d6e2ee;font:14px/1.45 monospace;padding:18px;white-space:pre-wrap">${safe}</pre></body>`);
  await sleep(1800);
}

export async function terminal(s, command, cwd) {
  const text = await shell(command, cwd);
  await showText(s, text);
  return text;
}
