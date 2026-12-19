#!/usr/bin/env node
/**
 * Step C1: sends the first 10 items of ORDER through the local web (AI_MODE=gpu), records gpu-e2e.gif and
 * writes E2E.md. The items are fetched from the Modal volume into a private temp folder, deleted at the end,
 * never printed, and blurred on the recorded pages.
 *
 *   node dashboard/run_c1.mjs --manifest MANIFEST.csv --e2e ../results/deploy/E2E.md --gif ../evidence/gif/gpu-e2e.gif
 *   --dir DIR   use the files of DIR instead of the volume (rehearsal with made-up items)
 * Env: BASE_URL (http://127.0.0.1:3430). Needs playwright, ffmpeg, gifsicle and the modal CLI.
 */
import { chromium } from "playwright";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const TRACK = "a"; // a = images, b = texts
const { nonce, tag, remote, ext, groups } = {
  a: { nonce: "l278muwx838i", tag: "hw-24a-l278mu", remote: "/hidden_eval_p10", ext: ".jpg", groups: [/:81\d\d$/, /:82\d\d$/] },
  b: { nonce: "hjtve19osqrc", tag: "hw-24b-hjtve1", remote: "/hidden_eval_p05", ext: ".txt", groups: [/:8001$/, /:8002$/] },
}[TRACK];
const BASE = (process.env.BASE_URL || "http://127.0.0.1:3430").replace(/\/$/, "");
const args = process.argv.slice(2);
const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null);
const need = (name) => opt(name) || (console.error(`--${name} is required`), process.exit(2));
const manifest = need("manifest"), e2e = path.resolve(need("e2e")), gif = path.resolve(need("gif"));
const WAITING = new Set(["QUEUED", "PROCESSING", "PENDING"]), SIZE = { width: 1280, height: 853 };

const all = fs.readFileSync(manifest, "utf8").trim().split(/\r?\n/).slice(1).map((l) => l.split(",")[0]);
const key = (id) => createHash("sha256").update(`${nonce}:${id}`).digest("hex");
const ids = all.map((id) => [key(id), id]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, 10).map((x) => x[1]);
console.log("ORDER[:10]", ids.join(" "));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "c1-")); // mode 0700
const t0 = Date.now(), say = (m) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s  ${m}`);
let browser;
try {
  const dir = opt("dir") || tmp;
  if (!opt("dir")) for (const id of ids) {
    // One file at a time: Modal limits how often a volume may be listed, so a refused fetch is tried again after a pause.
    for (let n = 1; ; n++) {
      try { await promisify(execFile)("modal", ["volume", "get", "--force", "hw-data", `${remote}/${id}${ext}`, path.join(tmp, id + ext)]); break; }
      catch (e) { if (n === 6 || !/rate limit/i.test(String(e.stderr))) throw e; await new Promise((r) => setTimeout(r, n * 3000)); }
    }
  }
  const files = ids.map((id) => path.join(dir, id + ext));
  for (const f of files) if (!fs.statSync(f).size) throw new Error(`${path.basename(f)} is empty`);
  say("10 items ready");

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: SIZE, locale: "th-TH", recordVideo: { dir: tmp, size: SIZE } });
  const login = async (username) => {
    const res = await context.request.post(`${BASE}/api/auth/login`, { data: { username, password: "Hw-test-pass" } });
    if (!res.ok()) throw new Error(`login ${username}: HTTP ${res.status()}`);
  };
  await login("staff1");
  // Hidden content stays unreadable on the video; the build stamp stays in view.
  await context.addInitScript(() => {
    const css = `img, textarea, .fname, tr[data-testid=result-row] td:nth-child(2) { filter: blur(12px) !important; }
      footer.footer-stamp { position: fixed !important; left: 0; right: 0; bottom: 0; z-index: 99; background: #fff; padding: 8px 16px !important; }`;
    const add = () => document.documentElement.append(Object.assign(document.createElement("style"), { textContent: css }));
    document.documentElement ? add() : addEventListener("DOMContentLoaded", add);
  });
  const page = await context.newPage(), videoStart = Date.now();
  let from = 0, texts = [];
  // Stops before any GIF is written if a hidden image or text is on the page without the blur.
  const guard = async (where) => {
    const open = await page.evaluate((heads) => {
      const blurred = (el) => { for (; el; el = el.parentElement) if (getComputedStyle(el).filter.includes("blur")) return true; return false; };
      const leaks = [...document.querySelectorAll("img, textarea")].filter((el) => !blurred(el)).length;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n = leaks;
      while (walk.nextNode()) {
        const el = walk.currentNode.parentElement;
        if (!el || /^(SCRIPT|STYLE)$/.test(el.tagName)) continue;
        const t = walk.currentNode.data.replace(/\s+/g, " ");
        if (heads.some((h) => t.includes(h)) && !blurred(el)) n++;
      }
      return n;
    }, texts.map((t) => t.replace(/\s+/g, " ").slice(0, 24)));
    if (open) throw new Error(`${open} hidden item(s) readable on ${where}; no GIF was written`);
  };
  const sec = () => (Date.now() - videoStart) / 1000;
  await page.goto(`${BASE}/submit`);
  await page.locator('[data-testid="submit-send"]').waitFor();
  from = sec();
  if (TRACK === "a") await page.locator('[data-testid="submit-files"]').setInputFiles(files);
  else {
    texts = files.map((f) => fs.readFileSync(f, "utf8").trim());
    if (texts.some((t) => /[\r\n]/.test(t))) throw new Error("an item has several lines; the form would split it");
    await page.locator('[data-testid="submit-text"]').fill(texts.join("\n"));
  }
  await page.waitForTimeout(1200);
  await guard("/submit");
  const [post] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/batches") && r.request().method() === "POST"),
    page.locator('[data-testid="submit-send"]').click()]);
  if (post.status() !== 201) throw new Error(`submit: HTTP ${post.status()} (nothing was changed or cut; report it)`);
  const batch = (await post.json()).batch_id;
  say(`sent as batch ${batch}`);
  await page.waitForURL("**/results");
  await page.getByRole("button", { name: "ตาราง", exact: true }).click();
  let rows = [];
  for (const end = Date.now() + 300_000; ; await page.waitForTimeout(300)) {
    await guard("/results");
    const { items } = await (await context.request.get(`${BASE}/api/results`)).json();
    rows = items.filter((i) => i.batch_id === batch).sort((a, b) => a.id - b.id);
    if (rows.length === 10 && rows.every((r) => !WAITING.has(r.status))) break;
    if (Date.now() > end) throw new Error("not every item got a status within 5 min");
  }
  say("10 statuses: " + rows.map((r) => r.status).join(" "));
  const failed = rows.filter((r) => r.status === "ERROR");
  if (failed.length) throw new Error(`${failed.length} item(s) ended in ERROR: ${[...new Set(failed.map((r) => String(r.error_text).slice(0, 120)))].join(" | ")}; no GIF was written`);
  await page.locator('[data-testid="result-row"]').filter({ hasText: rows[9].status }).first().waitFor();
  for (const part of [0, 0.5, 1]) {
    await page.evaluate((x) => scrollTo({ top: x * (document.body.scrollHeight - innerHeight), behavior: "smooth" }), part);
    await page.waitForTimeout(1800);
    await guard("/results");
  }
  await login("admin1");
  await page.goto(`${BASE}/telemetry`);
  await page.locator("table tbody tr").nth(1).waitFor();
  if (await page.evaluate(() => [...document.querySelectorAll("table *")].some((el) => getComputedStyle(el).filter !== "none"))) throw new Error("the /telemetry table is blurred; no GIF was written");
  await page.waitForTimeout(2500);
  const stamp = (await page.locator('[data-testid="build-stamp"]').innerText()).replace(/\s+/g, " ");
  const { upstreams } = await (await context.request.get(`${BASE}/api/telemetry`)).json();
  const length = sec() - from, video = page.video();
  await context.close();
  const webm = path.join(tmp, "c1.webm");
  await video.saveAs(webm);

  const speed = Math.max(1, length / 19.5);
  fs.mkdirSync(path.dirname(gif), { recursive: true });
  for (const [colors, lossy] of [[96, 40], [64, 80], [32, 160]]) {
    execFileSync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-ss", String(from), "-t", String(length), "-i", webm, "-filter_complex",
      `setpts=PTS/${speed},fps=10,scale=960:-2,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, gif]);
    execFileSync("gifsicle", ["-b", "-O3", `--lossy=${lossy}`, gif]);
    if (fs.statSync(gif).size <= 2.9e6) break;
  }
  say(`${gif} · ${(fs.statSync(gif).size / 1e6).toFixed(2)} MB · ${(length / speed).toFixed(1)} s · speed ${speed.toFixed(2)}x`);

  // Track A keeps the file name, so the id of each row can be checked; track B keeps the line number.
  rows.forEach((r, i) => { if (r.item_name !== (TRACK === "a" ? ids[i] + ext : String(i + 1))) throw new Error(`row ${i + 1} is out of order`); });
  const last = (u) => String(u || "").split(",").at(-1).trim();
  const seen = groups.map((g) => rows.filter((r) => g.test(last(r.upstream))).length);
  fs.mkdirSync(path.dirname(e2e), { recursive: true });
  fs.writeFileSync(e2e, `# C1 · 10 รายการแรกของ ORDER ผ่านเว็บ (โหมด GPU)

- ป้ายเครื่อง: \`${tag}\` · build-stamp ขณะอัด: \`${stamp}\`
- เวลาเขียนไฟล์: ${new Date().toISOString()} · batch \`${batch}\` · ภาพ: \`evidence/gif/gpu-e2e.gif\`
- \`request_id\` และ \`x_upstream\` คือค่าที่ NGINX บนเครื่อง GPU ตอบกลับมา และเว็บบันทึกไว้ ตรวจซ้ำได้ใน \`results/serving/nginx_access.log\`
- จำนวนรายการต่อกลุ่ม GPU: GPU 0 = ${seen[0]} · GPU 1 = ${seen[1]}

| # | id | request_id | x_upstream | status |
|--:|---|---|---|---|
${rows.map((r, i) => `| ${i + 1} | ${ids[i]} | ${r.request_id || "—"} | ${r.upstream || "—"} | ${r.status} |`).join("\n")}
`);
  say(`wrote ${e2e}`);
  console.log("telemetry", upstreams.map((u) => `${u.upstream} ${u.state} ${u.count}`).join(" · "));
  const bad = [];
  if (rows.some((r) => !r.request_id || !r.upstream)) bad.push("a row has no request_id or upstream");
  if (seen.includes(0)) bad.push("only one GPU group answered");
  if (groups.some((g) => !upstreams.some((u) => g.test(u.upstream) && u.state === "up"))) bad.push("a GPU group is not up on /telemetry");
  console.log(bad.length ? `C1 PROBLEM: ${bad.join("; ")}` : "C1 OK");
  process.exitCode = bad.length ? 1 : 0;
} finally {
  await browser?.close().catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
