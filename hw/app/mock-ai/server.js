const http = require("http");
const PORT = Number(process.env.PORT || 8101);
const DELAY_MS = Number(process.env.MOCK_DELAY_MS || 200);
const UPSTREAM_NAME = process.env.UPSTREAM_NAME || `mock-ai:${PORT}`;
const fail2Counts = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseFilename(filename) {
  const base = String(filename || "").split(/[\\/]/).pop().replace(/\.[^.]*$/, "");
  const m = base.match(/^a(\d+)_f(\d+)_s(\d+)/);
  const counts = m ? m.slice(1).map(Number) : [];
  if (m && counts.every((n) => n <= 999)) return { cola: counts[0], fanta: counts[1], sprite: counts[2] };
  return { cola: 8, fanta: 8, sprite: 8 };
}

function buildBoxes(ans) {
  const boxes = [];
  let idx = 0;
  for (const [cls, count] of Object.entries(ans)) {
    for (let i = 0; i < count; i++) {
      const x1 = (idx * 23) % 520, y1 = (idx * 31) % 520;
      boxes.push({ cls, conf: 0.9123, xyxy: [x1, y1, x1 + 36, y1 + 80] });
      idx++;
    }
  }
  return boxes;
}

http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ status: "ok", upstream: UPSTREAM_NAME }));
  }
  if (req.method === "POST" && req.url === "/v1/detect") {
    let body = "";
    for await (const c of req) body += c;
    const payload = JSON.parse(body || "{}");
    const filename = String(payload.filename || "");
    const itemKey = String(payload.item_id || filename);
    // Extra words for the edges of G5: fail1 fails only the first attempt, slow59 answers it after 59 s.
    const first = Number(payload.attempt || 1) === 1;
    const slow = filename.match(/slow(\d{1,2})/i);
    if (slow && first) await sleep(Number(slow[1]) * 1000);
    else if (DELAY_MS > 0) await sleep(DELAY_MS);
    if (/fail1/i.test(filename) && first) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "mock fail1 (attempt 1)" }));
    }
    if (/poison/i.test(filename)) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "mock poison failure" }));
    }
    if (/fail2/i.test(filename)) {
      const attempt = Number(payload.attempt || 0) || ((fail2Counts.get(itemKey) || 0) + 1);
      fail2Counts.set(itemKey, attempt);
      if (attempt <= 2) {
        res.writeHead(500, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: `mock fail2 (attempt ${attempt})` }));
      }
    }
    const answer = parseFilename(filename);
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ raw: { boxes: buildBoxes(answer), conf_threshold: 0.25, imgsz: 640 }, answer, upstream: UPSTREAM_NAME }));
  }
  res.writeHead(404); res.end();
}).listen(PORT, "0.0.0.0", () => console.log(`[mock-ai CoolerCheck] ${UPSTREAM_NAME} :${PORT}`));
