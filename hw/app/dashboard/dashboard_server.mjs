#!/usr/bin/env node
/**
 * Live Training Dashboard (1280x720, 4 panels) — reusable for ALL 10 problems (Track A & Track B).
 *
 * Panels per README.md:
 *   1 (Top-Left)     : Latest screenshot of Modal Apps (with CSS blur applied by capture script)
 *   2 (Top-Right)    : Live nvidia-smi of GPU 0 & GPU 1 (util %, VRAM used/total, temp, power) <= 5s
 *   3 (Bottom-Left)  : Live SVG charts of train_loss, val_loss, val_metric from train-log.csv & val-log.csv
 *   4 (Bottom-Right) : Eval progress (completed / total, errors, per-upstream counts) from baseline & trained predictions
 *   Header/Corner    : Live UTC clock (seconds), NONCE, short git SHA of ~/evidence, current PHASE
 *
 * Usage:
 *   NONCE=l278muwx838i TAG=hw-24a-l278mu METRICS_URL=http://<modal-container>:9000 \
 *     node hw/app/dashboard/dashboard_server.mjs   # run from the repo root
 */
import http from "http";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

// Default locations, resolved from this file (app/dashboard/ -> app); every one can be overridden by its env var.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOLS_DIR = path.join(REPO_ROOT, ".evidence_tools"); // raw frames / screenshots / videos (gitignored; they go to evidence-live, not main)

const PORT = Number(process.env.DASHBOARD_PORT || 3499);
const NONCE = process.env.NONCE || "l278muwx838i";
const TAG = process.env.TAG || "hw-24a-l278mu";
const METRICS_URL = (process.env.METRICS_URL || "http://127.0.0.1:9000").replace(/\/$/, "");
const MODAL_SHOT_PATH = process.env.MODAL_SHOT_PATH || path.join(TOOLS_DIR, "latest_modal.jpg");
const EXPECTED_EVAL_TOTAL = Number(process.env.EVAL_TOTAL || 200);

let cachedMetrics = {
  utc: new Date().toISOString(),
  nonce: NONCE,
  tag: TAG,
  phase: "idle",
  evidence_sha: "—",
  gpus: [],
  train_log: [],
  val_log: [],
  eval_progress: { baseline: { done: 0, errors: 0, upstreams: {} }, trained: { done: 0, errors: 0, upstreams: {} }, total: EXPECTED_EVAL_TOTAL },
  last_poll_error: null,
};

async function pollMetrics() {
  cachedMetrics.utc = new Date().toISOString();
  try {
    const response = await fetch(`${METRICS_URL}/metrics`, { signal: AbortSignal.timeout(4500), cache: "no-store" });
    if (!response.ok) throw new Error(`metrics HTTP ${response.status}`);
    const parsed = await response.json();
    cachedMetrics = {
      ...cachedMetrics,
      ...parsed,
      utc: parsed.utc || new Date().toISOString(),
      nonce: parsed.nonce || NONCE,
      tag: parsed.tag || TAG,
      eval_progress: { ...parsed.eval_progress, total: EXPECTED_EVAL_TOTAL },
      last_poll_error: null,
    };
  } catch (err) {
    cachedMetrics.last_poll_error = String(err.message || err).slice(0, 160);
  }
}

setInterval(pollMetrics, 4000);
pollMetrics();

const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Live Training Dashboard · 1280x720</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1280px; height: 720px; overflow: hidden;
    background: #0b1120; color: #e2e8f0;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    display: flex; flex-direction: column;
  }
  header {
    height: 44px; padding: 0 16px;
    background: #111827; border-bottom: 1px solid #334155;
    display: flex; align-items: center; justify-content: space-between; font-size: 13px;
  }
  .pill { background: #1e293b; border: 1px solid #38bdf8; color: #7dd3fc; padding: 3px 10px; border-radius: 999px; font-weight: 700; }
  .grid {
    flex: 1; display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-rows: 1fr 1fr;
    gap: 8px; padding: 8px;
  }
  .panel {
    background: #111827; border: 1px solid #334155; border-radius: 8px;
    padding: 10px 12px; display: flex; flex-direction: column; overflow: hidden;
  }
  .panel h3 { font-size: 13px; color: #94a3b8; margin-bottom: 8px; display: flex; justify-content: space-between; }
  .bar-bg { background: #1e293b; height: 14px; border-radius: 4px; overflow: hidden; margin-top: 3px; }
  .bar-fill { height: 100%; background: #22c55e; }
  .bar-mem { background: #38bdf8; }
  .gpu-card { background: #0f172a; border: 1px solid #1e293b; border-radius: 6px; padding: 8px; margin-bottom: 8px; font-size: 12px; }
  .modal-img { width: 100%; height: 270px; object-fit: contain; background: #020617; border-radius: 4px; }
</style>
</head>
<body>
  <header>
    <div><strong>LIVE TRAINING DASHBOARD</strong> · tag=<span id="tag"></span> · nonce=<span id="nonce"></span> · sha=<span id="sha"></span></div>
    <div style="display:flex;gap:12px;align-items:center;">
      <span class="pill" id="phase">phase</span>
      <span id="utc" style="font-weight:700;color:#fde047;"></span>
    </div>
  </header>
  <div class="grid">
    <div class="panel">
      <h3><span>1 · Modal Apps (Private Info Blurred)</span><span id="modal-ts"></span></h3>
      <img id="modal-img" class="modal-img" src="/modal.jpg" alt="Modal Apps" />
    </div>
    <div class="panel">
      <h3><span>2 · nvidia-smi (2× GPU Live ≤ 5s)</span><span id="poll-err" style="color:#f87171;"></span></h3>
      <div id="gpus"></div>
    </div>
    <div class="panel">
      <h3><span>3 · Train Loss / Val Loss / Val Metric</span><span id="loss-latest"></span></h3>
      <svg id="chart" viewBox="0 0 600 260" style="width:100%;height:260px;background:#0f172a;border-radius:4px;"></svg>
    </div>
    <div class="panel">
      <h3><span>4 · Eval Progress (Baseline vs Trained)</span><span id="eval-tot"></span></h3>
      <div id="eval-box" style="font-size:13px;line-height:1.7;"></div>
    </div>
  </div>
<script>
function polyline(vals, color, maxV) {
  if (!vals.length) return "";
  const pts = vals.map((v, i) => {
    const x = 30 + (i / Math.max(1, vals.length - 1)) * 550;
    const y = 240 - (Math.min(v, maxV) / Math.max(0.0001, maxV)) * 210;
    return x.toFixed(1) + "," + y.toFixed(1);
  }).join(" ");
  return '<polyline fill="none" stroke="' + color + '" stroke-width="2" points="' + pts + '" />';
}
async function refresh() {
  const m = await fetch("/api/metrics", { cache: "no-store" }).then(r => r.json());
  document.getElementById("tag").textContent = m.tag;
  document.getElementById("nonce").textContent = m.nonce;
  document.getElementById("sha").textContent = m.evidence_sha;
  document.getElementById("phase").textContent = "PHASE: " + m.phase;
  document.getElementById("utc").textContent = (m.utc || new Date().toISOString()).slice(0, 19) + "Z";
  document.getElementById("poll-err").textContent = m.last_poll_error ? m.last_poll_error.slice(0, 40) : "";
  document.getElementById("modal-img").src = "/modal.jpg?t=" + Date.now();

  const gHtml = (m.gpus || []).map(g => {
    const mp = g.mem_total ? Math.round((g.mem_used / g.mem_total) * 100) : 0;
    return '<div class="gpu-card">' +
      '<div><strong>GPU ' + g.index + '</strong>' + (g.name ? ' · ' + g.name : '') + ' · ' + g.temp + '°C · ' + g.power + 'W</div>' +
      '<div style="margin-top:4px;">Util: ' + g.util + '%<div class="bar-bg"><div class="bar-fill" style="width:' + g.util + '%"></div></div></div>' +
      '<div style="margin-top:4px;">VRAM: ' + g.mem_used + ' / ' + g.mem_total + ' MB (' + mp + '%)<div class="bar-bg"><div class="bar-fill bar-mem" style="width:' + mp + '%"></div></div></div>' +
      '</div>';
  }).join("") || '<div style="color:#64748b;">Waiting for nvidia-smi...</div>';
  document.getElementById("gpus").innerHTML = gHtml;

  const tLoss = (m.train_log || []).map(r => Number(r.train_loss)).filter(v => !isNaN(v));
  const vLoss = (m.val_log || []).map(r => Number(r.val_loss)).filter(v => !isNaN(v));
  const vMet = (m.val_log || []).map(r => Number(r.val_metric)).filter(v => !isNaN(v));
  const maxL = Math.max(1, ...tLoss, ...vLoss);
  document.getElementById("loss-latest").textContent =
    "train_loss=" + (tLoss.at(-1)?.toFixed(4) ?? "—") +
    " · val_loss=" + (vLoss.at(-1)?.toFixed(4) ?? "—") +
    " · val_metric=" + (vMet.at(-1)?.toFixed(3) ?? "—");
  document.getElementById("chart").innerHTML =
    '<text x="10" y="16" fill="#38bdf8" font-size="11">■ train_loss</text>' +
    '<text x="110" y="16" fill="#f97316" font-size="11">■ val_loss</text>' +
    '<text x="200" y="16" fill="#22c55e" font-size="11">■ val_metric (0–1/100)</text>' +
    polyline(tLoss, "#38bdf8", maxL) +
    polyline(vLoss, "#f97316", maxL);

  const ep = m.eval_progress || {};
  const b = ep.baseline || { done: 0, errors: 0, upstreams: {} };
  const t = ep.trained || { done: 0, errors: 0, upstreams: {} };
  const tot = ep.total || 200;
  document.getElementById("eval-tot").textContent = "Target: " + tot + " items";
  document.getElementById("eval-box").innerHTML =
    '<div><strong>Baseline:</strong> ' + b.done + ' / ' + tot + ' · errors=' + b.errors + '</div>' +
    '<div style="font-size:11px;color:#94a3b8;margin-bottom:10px;">upstreams: ' + JSON.stringify(b.upstreams) + '</div>' +
    '<div><strong>Trained:</strong> ' + t.done + ' / ' + tot + ' · errors=' + t.errors + '</div>' +
    '<div style="font-size:11px;color:#94a3b8;">upstreams: ' + JSON.stringify(t.upstreams) + '</div>';
}
setInterval(refresh, 2000);
refresh();
</script>
</body>
</html>`;

http
  .createServer((req, res) => {
    if (req.url?.startsWith("/api/metrics")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(cachedMetrics));
      return;
    }
    if (req.url?.startsWith("/modal.jpg")) {
      if (fs.existsSync(MODAL_SHOT_PATH)) {
        res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" });
        fs.createReadStream(MODAL_SHOT_PATH).pipe(res);
      } else {
        res.writeHead(404);
        res.end();
      }
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(HTML);
  })
  .listen(PORT, "127.0.0.1", () => {
    console.log(`[dashboard] Listening on http://127.0.0.1:${PORT} (1280x720)`);
  });
