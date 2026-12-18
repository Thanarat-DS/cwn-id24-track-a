#!/usr/bin/env node
/**
 * Reusable Playwright E2E Verification Suite covering grading checks V1–V16
 * (tested against RoadCount on http://127.0.0.1:3430 in AI_MODE=mock).
 *
 * Run from the repo root, with the mock stack up (cd hw/app && docker compose up -d):
 *   npm install --no-save playwright     # once; ESM import needs "playwright" resolvable from here (NODE_PATH is ignored)
 *   node hw/test/e2e/v1_to_v16.mjs       # COMPOSE_DIR defaults to hw/app
 */
import { chromium } from "playwright";
import assert from "assert";
import zlib from "zlib";
import { execSync } from "child_process";
import { fileURLToPath } from "url";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3430";
const TEST_KEY = process.env.TEST_KEY || "hw-test-key";
const COMPOSE_DIR =
  process.env.COMPOSE_DIR ||
  fileURLToPath(new URL("../../app/", import.meta.url)); // hw/test/e2e -> hw/app

function makePngBuf(width = 640, height = 640) {
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) {
      c ^= b;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (tag, data) => {
    const t = Buffer.from(tag);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([t, data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(body), 0);
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 120)]);
  const raw = Buffer.concat(Array(height).fill(row));
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const PNG_640 = makePngBuf(640, 640);
const PNG_319 = makePngBuf(640, 319);
const PNG_320 = makePngBuf(640, 320);

async function resetDb() {
  const r = await fetch(`${BASE}/api/test/reset`, {
    method: "POST",
    headers: { "X-Test-Key": TEST_KEY },
  });
  assert.strictEqual(r.status, 200, "reset failed");
}

async function setDispatcher(paused) {
  const r = await fetch(`${BASE}/api/test/dispatcher`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Key": TEST_KEY },
    body: JSON.stringify({ paused }),
  });
  assert.strictEqual(r.status, 200, "dispatcher toggle failed");
}

async function loginApi(username, password = "Hw-test-pass") {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  return { status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0] || "" };
}

async function uploadApi(cookie, files, urgent = false) {
  const fd = new FormData();
  fd.append("urgent", String(urgent));
  for (const { name, buf, mime } of files) {
    fd.append("files", new Blob([buf], { type: mime || "image/png" }), name);
  }
  const r = await fetch(`${BASE}/api/batches`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: fd,
  });
  return {
    status: r.status,
    retryAfter: r.headers.get("retry-after"),
    body: await r.json().catch(() => ({})),
  };
}

async function waitDone(cookie, expectedCount) {
  for (let i = 0; i < 120; i++) {
    const r = await fetch(`${BASE}/api/results`, { headers: { Cookie: cookie } }).then((x) =>
      x.json()
    );
    const items = r.items || [];
    if (
      items.length >= expectedCount &&
      items.every((x) => !["QUEUED", "PROCESSING"].includes(x.status))
    ) {
      return items;
    }
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error("Timed out waiting for items to finish");
}

const results = [];
async function runTest(code, desc, fn) {
  try {
    await fn();
    results.push({ code, desc, ok: true });
    console.log(`PASS  ${code.padEnd(4)} | ${desc}`);
  } catch (err) {
    results.push({ code, desc, ok: false, err: err.message });
    console.error(`FAIL  ${code.padEnd(4)} | ${desc} -> ${err.message}`);
  }
}

const browser = await chromium.launch({ headless: true });

try {
  // V1: Health + 4 accounts login + bad password + OK item + UI check
  await runTest("V1", "Health, 4 accounts login, bad pass rejected, UI build-stamp", async () => {
    const h = await fetch(`${BASE}/api/health`).then((r) => r.json());
    assert.strictEqual(h.status, "ok");
    for (const u of ["staff1", "staff2", "reviewer1", "admin1"]) {
      const r = await loginApi(u);
      assert.strictEqual(r.status, 200, `login failed for ${u}`);
    }
    const bad = await loginApi("staff1", "wrong-pass");
    assert.strictEqual(bad.status, 401);

    const page = await browser.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('[data-testid="login-username"]', "staff1");
    await page.fill('[data-testid="login-password"]', "Hw-test-pass");
    await page.click('[data-testid="login-submit"]');
    await page.waitForURL("**/submit");
    const stamp = await page.textContent('[data-testid="build-stamp"]');
    assert.ok(stamp && stamp.includes("tag="), "build-stamp missing");
    await page.close();
  });

  // V2-V6: RoadCount R1-R4 3-point boundaries + G7 precedence
  await runTest("V2-6", "R1–R4 3-point boundaries + G7 precedence", async () => {
    await resetDb();
    const { cookie } = await loginApi("staff1");
    const cases = [
      ["c15_b0_t0.png", PNG_640, "OK"],
      ["c16_b0_t0.png", PNG_640, "WARN"],
      ["c30_b0_t0.png", PNG_640, "WARN"],
      ["c31_b0_t0.png", PNG_640, "ALERT"],
      ["c6_b4_t0.png", PNG_640, "OK"],
      ["c5_b5_t0.png", PNG_640, "WARN"],
      ["c9_b0_t7.png", PNG_640, "WARN"],
      ["c8_b0_t8.png", PNG_640, "ALERT"],
      ["c5_b0_t0_319.png", PNG_319, "INVALID"],
      ["c5_b0_t0_320.png", PNG_320, "OK"],
      ["c2_b0_t8_319.png", PNG_319, "INVALID"], // G7: INVALID > ALERT
    ];
    const up = await uploadApi(
      cookie,
      cases.map(([name, buf]) => ({ name, buf }))
    );
    assert.strictEqual(up.status, 201);
    const items = await waitDone(cookie, cases.length);
    const byName = Object.fromEntries(items.map((x) => [x.item_name, x.status]));
    for (const [name, , exp] of cases) {
      assert.strictEqual(byName[name], exp, `${name}: expected ${exp}, got ${byName[name]}`);
    }
  });

  // V7: G1 (30 ok, 31 reject) & G2 (file type / size)
  await runTest("V7", "G1 batch size 30/31 & G2 file type/size", async () => {
    await resetDb();
    const { cookie } = await loginApi("staff1");
    const f31 = Array.from({ length: 31 }, (_, i) => ({ name: `c5_b0_t0_${i}.png`, buf: PNG_640 }));
    assert.strictEqual((await uploadApi(cookie, f31)).status, 400);
    const badTxt = [{ name: "bad.txt", buf: Buffer.from("hello"), mime: "text/plain" }];
    assert.strictEqual((await uploadApi(cookie, badTxt)).status, 400);
    const f30 = Array.from({ length: 30 }, (_, i) => ({ name: `c5_b0_t0_${i}.png`, buf: PNG_640 }));
    assert.strictEqual((await uploadApi(cookie, f30)).status, 201);
    await waitDone(cookie, 30);
  });

  // V8: G3 urgent max 5 (5 ok, 6 reject)
  await runTest("V8", "G3 urgent batch size 5 ok / 6 reject", async () => {
    await resetDb();
    const { cookie } = await loginApi("staff1");
    const f6 = Array.from({ length: 6 }, (_, i) => ({ name: `c5_b0_t0_u${i}.png`, buf: PNG_640 }));
    assert.strictEqual((await uploadApi(cookie, f6, true)).status, 400);
    const f5 = f6.slice(0, 5);
    assert.strictEqual((await uploadApi(cookie, f5, true)).status, 201);
    const items = await waitDone(cookie, 5);
    assert.ok(items.every((x) => x.urgent === true));
  });

  // V9: G4 4:1 priority order
  await runTest("V9", "G4 4:1 urgent:normal priority via data-seq", async () => {
    await resetDb();
    await setDispatcher(true);
    const { cookie } = await loginApi("staff1");
    const norm10 = Array.from({ length: 10 }, (_, i) => ({ name: `c5_b0_t0_n${i}.png`, buf: PNG_640 }));
    const urg5a = Array.from({ length: 5 }, (_, i) => ({ name: `c5_b0_t0_ua${i}.png`, buf: PNG_640 }));
    const urg5b = Array.from({ length: 5 }, (_, i) => ({ name: `c5_b0_t0_ub${i}.png`, buf: PNG_640 }));
    assert.strictEqual((await uploadApi(cookie, norm10, false)).status, 201);
    assert.strictEqual((await uploadApi(cookie, urg5a, true)).status, 201);
    assert.strictEqual((await uploadApi(cookie, urg5b, true)).status, 201);
    await setDispatcher(false);
    const items = await waitDone(cookie, 20);
    const ordered = items.sort((a, b) => a.seq - b.seq);
    // Check no >4 consecutive urgent while normal still remaining
    let consec = 0;
    let normalSeen = 0;
    for (const it of ordered) {
      if (it.urgent) {
        consec++;
        assert.ok(consec <= 4 || normalSeen === 10, `G4 violated at seq=${it.seq} consec=${consec}`);
      } else {
        consec = 0;
        normalSeen++;
      }
    }
    // Every urgent item picked before 3rd normal item
    const normalSeqs = ordered.filter((x) => !x.urgent).map((x) => x.seq);
    const maxUrgentSeq = Math.max(...ordered.filter((x) => x.urgent).map((x) => x.seq));
    assert.ok(maxUrgentSeq < normalSeqs[2], `maxUrgentSeq=${maxUrgentSeq} >= 3rd normal seq=${normalSeqs[2]}`);
  });

  // V10: G5 retry 3 times (fail2 -> OK attempts=3, poison -> ERROR attempts=3)
  await runTest("V10", "G5 fail2 succeeds on 3rd attempt, poison -> ERROR attempts=3", async () => {
    await resetDb();
    const { cookie } = await loginApi("staff1");
    const files = [
      { name: "fail2_c5_b0_t0.png", buf: PNG_640 },
      { name: "poison_c5_b0_t0.png", buf: PNG_640 },
      { name: "c5_b0_t0_ok.png", buf: PNG_640 },
    ];
    assert.strictEqual((await uploadApi(cookie, files)).status, 201);
    const items = await waitDone(cookie, 3);
    const byName = Object.fromEntries(items.map((x) => [x.item_name, x]));
    assert.strictEqual(byName["fail2_c5_b0_t0.png"].status, "OK");
    assert.strictEqual(byName["fail2_c5_b0_t0.png"].attempts, 3);
    assert.strictEqual(byName["poison_c5_b0_t0.png"].status, "ERROR");
    assert.strictEqual(byName["poison_c5_b0_t0.png"].attempts, 3);
  });

  // V11: G6 queue cap 200 + HTTP 429 + Retry-After: 60 + urgent still accepted
  await runTest("V11", "G6 queue cap 200 -> 429 Retry-After:60 & urgent bypass", async () => {
    await resetDb();
    await setDispatcher(true);
    const { cookie } = await loginApi("staff1");
    const batch20 = Array.from({ length: 20 }, (_, i) => ({ name: `c5_b0_t0_q${i}.png`, buf: PNG_640 }));
    for (let b = 0; b < 10; b++) {
      assert.strictEqual((await uploadApi(cookie, batch20, false)).status, 201);
    }
    const over = await uploadApi(cookie, [{ name: "c5_b0_t0_201.png", buf: PNG_640 }], false);
    assert.strictEqual(over.status, 429);
    assert.strictEqual(over.retryAfter, "60");
    const urg = await uploadApi(cookie, [{ name: "c5_b0_t0_urg.png", buf: PNG_640 }], true);
    assert.strictEqual(urg.status, 201);
    await resetDb();
  });

  // V12-V14: G8 override (9/10/11 chars), G9-G11 report + CSV, G12 RBAC
  await runTest("V12-14", "G8 override 9/10 chars, G9–G11 report & CSV, G12 RBAC", async () => {
    await resetDb();
    const s1 = await loginApi("staff1");
    const s2 = await loginApi("staff2");
    const rev = await loginApi("reviewer1");
    const adm = await loginApi("admin1");

    // Upload 2 items as staff1 (1 OK, 1 ALERT) -> ok_rate = 50.0 (< 70.0 -> red)
    await uploadApi(s1.cookie, [
      { name: "c5_b0_t0_a.png", buf: PNG_640 },
      { name: "c31_b0_t0_b.png", buf: PNG_640 },
    ]);
    const items = await waitDone(s1.cookie, 2);

    // G12: staff2 cannot see U1 items; staff1 cannot view /api/telemetry; admin cannot submit
    const s2Res = await fetch(`${BASE}/api/results`, { headers: { Cookie: s2.cookie } }).then((r) => r.json());
    assert.strictEqual(s2Res.items.length, 0, "staff2 saw U1 items");
    assert.strictEqual((await fetch(`${BASE}/api/telemetry`, { headers: { Cookie: s1.cookie } })).status, 403);
    assert.strictEqual((await uploadApi(adm.cookie, [{ name: "c5_b0_t0.png", buf: PNG_640 }])).status, 403);

    // G8: override reason 9 chars rejected, 10 chars accepted
    const alertItem = items.find((x) => x.status === "ALERT");
    const r9 = await fetch(`${BASE}/api/results/${alertItem.id}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: rev.cookie },
      body: JSON.stringify({ status: "OK", reason: "123456789" }),
    });
    assert.strictEqual(r9.status, 400);
    const r10 = await fetch(`${BASE}/api/results/${alertItem.id}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: rev.cookie },
      body: JSON.stringify({ status: "OK", reason: "1234567890" }),
    });
    assert.strictEqual(r10.status, 200);
    const ovData = await r10.json();
    assert.strictEqual(ovData.original_status, "ALERT");

    // G9-G11: report ok_rate now 100.0 (not red) + CSV header matches
    const rep = await fetch(`${BASE}/api/report`, { headers: { Cookie: rev.cookie } }).then((r) => r.json());
    const u1 = rep.rows.find((x) => x.unit === "U1");
    assert.strictEqual(u1.ok_rate, "100.0");
    assert.strictEqual(u1.alert_color, "none");
    const csv = await fetch(`${BASE}/api/report/csv`, { headers: { Cookie: rev.cookie } }).then((r) => r.text());
    assert.ok(csv.startsWith("date,unit,total,ok,warn,alert,invalid,error,ok_rate\n"));
  });

  // V15: Load balancing across 2 mock upstreams
  await runTest("V15", "NGINX least_conn balances across both mock-ai-0 & mock-ai-1", async () => {
    await resetDb();
    const s1 = await loginApi("staff1");
    const adm = await loginApi("admin1");
    const f30 = Array.from({ length: 30 }, (_, i) => ({ name: `c5_b0_t0_lb${i}.png`, buf: PNG_640 }));
    assert.strictEqual((await uploadApi(s1.cookie, f30)).status, 201);
    await waitDone(s1.cookie, 30);
    const tel = await fetch(`${BASE}/api/telemetry`, { headers: { Cookie: adm.cookie } }).then((r) => r.json());
    assert.ok(tel.upstreams.length >= 2, `expected >= 2 upstreams, got ${tel.upstreams.length}`);
    assert.ok(tel.upstreams.every((u) => u.count > 0), "not all upstreams received traffic");
  });

  // V16: Failover when mock-ai-1 stops
  await runTest("V16", "Failover: stop mock-ai-1 -> 20 items finish with 0 ERROR", async () => {
    await resetDb();
    const s1 = await loginApi("staff1");
    execSync("docker compose stop mock-ai-1", { cwd: COMPOSE_DIR, stdio: "ignore" });
    try {
      await new Promise((r) => setTimeout(r, 2000));
      const f20 = Array.from({ length: 20 }, (_, i) => ({ name: `c5_b0_t0_fo${i}.png`, buf: PNG_640 }));
      assert.strictEqual((await uploadApi(s1.cookie, f20)).status, 201);
      const items = await waitDone(s1.cookie, 20);
      const errs = items.filter((x) => x.status === "ERROR");
      assert.strictEqual(errs.length, 0, `expected 0 ERROR during failover, got ${errs.length}`);
    } finally {
      execSync("docker compose start mock-ai-1", { cwd: COMPOSE_DIR, stdio: "ignore" });
    }
  });
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} PASS`);
process.exit(failed.length ? 1 : 0);
