/** Test Cases of CoolerCheck (problem 10 · track A). The same list generates TEST-PLAN.md and TEST-REPORT.md. */
import fs from "node:fs";
import { tc, api, reset, pause, compose, terminal, shell, showText, expect, equal, until, sleep, tid, BASE, FINAL } from "./lib.mjs";

const APP = new URL("../../app/", import.meta.url).pathname;
const sql = (q) => compose(["exec", "-T", "db", "psql", "-U", "postgres", "-d", "hw", "-At", "-c", `"${q}"`]).trim().split("\n");
const HERE = new URL(".", import.meta.url).pathname;
const MB5 = 5 * 1024 * 1024;
const counts = (name) => {
  const m = name.match(/^a(\d+)_f(\d+)_s(\d+)/);
  return m && m.slice(1).every((n) => n <= 999) ? m.slice(1).map(Number) : [8, 8, 8];
};

/** Draws a cooler with the number of bottles in the file name, so the recorded images match the scenario. */
const drawn = new Map();
async function photo(s, name, { type = "jpeg", bytes } = {}) {
  const key = `${counts(name)}|${type}`;
  if (!drawn.has(key)) {
    const ctx = await s.context.browser().newContext();
    const page = await ctx.newPage();
    const b64 = await page.evaluate(([list, kind]) => {
      const c = Object.assign(document.createElement("canvas"), { width: 640, height: 640 });
      const g = c.getContext("2d");
      g.fillStyle = "#e9eef2"; g.fillRect(0, 0, 640, 640);
      const all = list.flatMap((n, i) => Array(n).fill(["#8b1a1a", "#f08a1c", "#2e9e4f"][i]));
      all.forEach((color, i) => {
        const x = 24 + (i % 12) * 50, y = 30 + Math.floor(i / 12) * 150;
        g.fillStyle = color; g.fillRect(x, y + 34, 32, 86); g.fillRect(x + 10, y + 8, 12, 28);
        g.fillStyle = "#fff"; g.fillRect(x, y + 66, 32, 18);
      });
      g.fillStyle = "#9aa7b1"; for (let y = 156; y < 640; y += 150) g.fillRect(0, y, 640, 8);
      return c.toDataURL(`image/${kind}`, 0.7).split(",")[1];
    }, [counts(name), type]);
    await ctx.close();
    drawn.set(key, Buffer.from(b64, "base64"));
  }
  let buffer = drawn.get(key);
  if (bytes) buffer = Buffer.concat([buffer, Buffer.alloc(bytes - buffer.length)]);
  return { name, mimeType: `image/${type}`, buffer };
}
const photos = (s, names, opt) => Promise.all(names.map((n) => photo(s, n, opt)));
const series = (prefix, n, from = 1) => Array.from({ length: n }, (_, i) => `${prefix}${String(i + from).padStart(2, "0")}.jpg`);

async function pick(s, files, urgent = false) {
  await s.open("/submit");
  await s.page.setInputFiles(tid("submit-files"), files);
  if (urgent) await s.page.check(tid("submit-urgent"));
  await sleep(300);
}
async function send(s, files, urgent = false) {
  await pick(s, files, urgent);
  await s.page.click(tid("submit-send"));
  await s.page.waitForURL("**/results");
}
/** Sends through the API: for preparing many items without filling the recording. */
async function sendApi(client, files, urgent = false) {
  const fd = new FormData();
  fd.append("urgent", String(urgent));
  for (const f of files) fd.append("files", new Blob([f.buffer], { type: f.mimeType }), f.name);
  return client.form("/api/batches", fd);
}
const settled = (client, n, timeout = 60_000) => until(async () => {
  const items = await client.items();
  return items.length >= n && items.every((x) => FINAL.includes(x.status)) ? items : null;
}, `${n} รายการได้สถานะสุดท้าย`, timeout, 250);
const table = (s) => s.page.getByRole("button", { name: "ตาราง" }).click();
const TINY = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==", "base64");
const tiny = (name) => ({ name, mimeType: "image/jpeg", buffer: TINY });

// ───────────── ระบบและการเข้าสู่ระบบ
tc("TC-SYS-1", "Health check และ build-stamp ทุกหน้า", {
  refs: ["FR-11", "FR-12", "NFR-04", "NFR-08"], pre: "เปิดโหมดจำลองด้วย .env.example",
  steps: "เรียก /api/health · เปิดทุกหน้าด้วยบัญชีที่มีสิทธิ์ · อ่าน build-stamp",
  expected: "health ตอบ ok · ทุกหน้ามีป้ายเครื่อง mode=mock commit และเวลา UTC",
}, async (s) => {
  const h = await fetch(`${BASE}/api/health`);
  equal([h.status, (await h.json()).status], [200, "ok"], "health");
  for (const [user, page] of [["staff1", "/login"], ["staff1", "/submit"], ["staff1", "/results"], ["reviewer1", "/report"], ["admin1", "/telemetry"]]) {
    await s.as(user);
    await s.open(page);
    const stamp = await until(async () => {
      const t = await s.page.locator(tid("build-stamp")).innerText();
      const at = t.match(/UTC (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/);
      return /tag=hw-24a-l278mu/.test(t) && /mode=mock/.test(t) && /commit=\S+/.test(t) && at && Math.abs(Date.parse(`${at[1]}T${at[2]}Z`) - Date.now()) < 10_000 && t;
    }, `build-stamp ของ ${page}`, 8000);
    expect(stamp, page);
    await sleep(500);
  }
});

tc("TC-AUTH-1", "ล็อกอินได้ครบ 4 บัญชี", {
  refs: ["FR-01", "G12"], pre: "อยู่หน้า /login", steps: "กรอกชื่อและรหัสผ่านของ staff1 staff2 reviewer1 admin1 ทีละบัญชี",
  expected: "staff ไป /submit · reviewer1 ไป /results · admin1 ไป /telemetry",
}, async (s) => {
  for (const [user, dest] of [["staff1", "/submit"], ["staff2", "/submit"], ["reviewer1", "/results"], ["admin1", "/telemetry"]]) {
    await s.loginForm(user, "Hw-test-pass");
    await s.page.waitForURL(`**${dest}`);
    await sleep(500);
    await s.context.clearCookies();
  }
});

tc("TC-AUTH-2", "รหัสผ่านผิดเข้าไม่ได้", {
  refs: ["FR-01", "NFR-05"], pre: "อยู่หน้า /login", steps: "กรอก staff1 กับรหัสผ่านผิด แล้วกดเข้าสู่ระบบ",
  expected: "แสดง login-error · ยังอยู่หน้า /login",
}, async (s) => {
  await s.loginForm("staff1", "wrong-pass");
  const text = await s.errorText("login-error");
  expect(s.page.url().endsWith("/login"), `ไปหน้า ${s.page.url()}`);
  return `login-error: ${text}`;
});

tc("TC-SEC-1", "Test API ต้องมีกุญแจ และ cookie เป็น HttpOnly", {
  refs: ["FR-12", "NFR-05"], pre: "ENABLE_TEST_API=1", steps: "เรียก /api/test/reset แบบไม่มี header และแบบกุญแจผิด · ดู cookie หลังล็อกอิน",
  expected: "ไม่มีกุญแจหรือกุญแจผิดถูกปฏิเสธ · cookie มี HttpOnly และ SameSite=Lax",
}, async (s) => {
  const codes = [];
  for (const headers of [{}, { "X-Test-Key": "wrong" }]) codes.push((await fetch(`${BASE}/api/test/reset`, { method: "POST", headers })).status);
  expect(codes.every((c) => c === 401 || c === 403), `ได้ HTTP ${codes}`);
  await s.loginForm("staff1", "Hw-test-pass");
  await s.page.waitForURL("**/submit");
  const c = (await s.context.cookies())[0];
  equal([c.httpOnly, c.sameSite], [true, "Lax"], "cookie");
  return `HTTP ${codes.join(" และ ")} · HttpOnly SameSite=Lax`;
});

tc("TC-SYS-2", "งานเก่าที่ค้างอยู่ตอนล้างข้อมูลไม่เขียนทับรายการใหม่", {
  refs: ["FR-12", "NFR-06"], pre: "มีงานกำลังประมวลผล", steps: "ส่ง 20 รูป · ล้างข้อมูลทันที · หยุด Dispatcher · ส่งใหม่ 4 รูป · รอ 2 วินาที",
  expected: "ทั้ง 4 รายการยังเป็น QUEUED และ seq ว่าง",
}, async (s) => {
  await reset(); const c = await api("staff1");
  await sendApi(c, await photos(s, series("a3_f3_s3_old", 20))); await sleep(150);
  await reset(); await pause(true);
  await s.as("staff1"); await send(s, await photos(s, series("a8_f8_s8_new", 4))); await sleep(2000);
  equal((await c.items()).map((x) => [x.status, x.seq]), Array(4).fill(["QUEUED", null]), "สถานะและ seq");
  await pause(false); await settled(c, 4); await sleep(700);
});

// ───────────── G1–G3 การส่งชุด
tc("TC-G1-1", "ชุดว่างถูกปฏิเสธ", {
  refs: ["FR-02", "G1"], pre: "ล้างข้อมูล · staff1", steps: "เปิด /submit โดยไม่เลือกไฟล์ · ส่งชุด 0 ไฟล์ตรงไปที่ API",
  expected: "ปุ่มส่งกดไม่ได้ · API ตอบ 400 · ไม่มีรายการเพิ่ม",
}, async (s) => {
  await reset(); await s.as("staff1"); await s.open("/submit");
  expect(await s.page.locator(tid("submit-send")).isDisabled(), "ปุ่มส่งกดได้ทั้งที่ไม่มีไฟล์");
  const c = await api("staff1");
  equal((await sendApi(c, [])).status, 400, "HTTP");
  equal((await c.items()).length, 0, "จำนวนรายการ");
});

tc("TC-G1-2", "ชุด 30 รูปรับ และเสร็จใน 60 วินาที", {
  refs: ["FR-02", "FR-03", "G1", "NFR-04"], pre: "ล้างข้อมูล · staff1", steps: "ส่ง 30 รูปผ่านหน้า /submit แล้วจับเวลาจนครบ",
  expected: "รับครบ 30 รายการ · ทุกรายการเป็น OK ภายใน 60 วินาที",
}, async (s) => {
  await reset(); await s.as("staff1");
  await send(s, await photos(s, series("a8_f8_s8_", 30)));
  const t0 = Date.now();
  const items = await settled(await api("staff1"), 30);
  const sec = (Date.now() - t0) / 1000;
  equal([items.length, items.every((x) => x.status === "OK")], [30, true], "ผล");
  expect(sec <= 60, `ใช้ ${sec} วินาที`);
  await sleep(1200);
  return `30 รายการ OK ใน ${sec.toFixed(1)} วินาที`;
});

tc("TC-G1-4", "ชุด 1 · 2 · 29 รูปรับ", {
  refs: ["FR-02", "G1"], pre: "ล้างข้อมูล · staff1", steps: "ส่งชุด 1 รูป 2 รูป และ 29 รูป ทีละชุดผ่านหน้า /submit", expected: "รับทุกชุด · จำนวนรายการรวม 1 · 3 · 32",
}, async (s) => {
  await reset(); await s.as("staff1"); const c = await api("staff1"), got = [];
  for (const n of [1, 2, 29]) {
    await send(s, await photos(s, series(`a8_f8_s8_b${n}_`, n)));
    got.push((await c.items()).length); await sleep(400);
  }
  equal(got, [1, 3, 32], "จำนวนรายการรวม"); await settled(c, 32);
});

tc("TC-G1-3", "ชุด 31 รูปถูกปฏิเสธทั้งชุด", {
  refs: ["FR-02", "G1"], pre: "ล้างข้อมูล · staff1", steps: "เลือก 31 รูปแล้วกดส่ง",
  expected: "แสดง submit-error · ไม่บันทึกรายการใด",
}, async (s) => {
  await reset(); await s.as("staff1");
  await pick(s, await photos(s, series("a8_f8_s8_", 31)));
  const [res] = await Promise.all([s.page.waitForResponse("**/api/batches"), s.page.click(tid("submit-send"))]);
  equal(res.status(), 400, "HTTP");
  const text = await s.errorText("submit-error");
  await s.page.locator(tid("submit-error")).scrollIntoViewIfNeeded();
  equal((await (await api("staff1")).items()).length, 0, "จำนวนรายการ");
  return `HTTP 400 · ${text}`;
});

tc("TC-G2-1", "ไฟล์ 5 MB พอดีและน้อยกว่า 1 ไบต์รับ", {
  refs: ["FR-02", "G2"], pre: "ล้างข้อมูล · staff1", steps: "ส่ง JPEG ขนาด 5,242,879 และ 5,242,880 ไบต์",
  expected: "รับทั้ง 2 ไฟล์ และได้ OK",
}, async (s) => {
  await reset(); await s.as("staff1");
  await send(s, [await photo(s, "a8_f8_s8_below.jpg", { bytes: MB5 - 1 }), await photo(s, "a8_f8_s8_equal.jpg", { bytes: MB5 })]);
  for (const n of ["a8_f8_s8_below.jpg", "a8_f8_s8_equal.jpg"]) equal((await s.finalRow(n)).status, "OK", n);
});

tc("TC-G2-2", "ไฟล์เกิน 5 MB 1 ไบต์ ปฏิเสธทั้งชุด", {
  refs: ["FR-02", "G2"], pre: "ล้างข้อมูล · staff1", steps: "ส่งไฟล์ปกติ 1 ไฟล์ปนกับ JPEG ขนาด 5,242,881 ไบต์",
  expected: "แสดง submit-error · ไฟล์ปกติก็ไม่ถูกบันทึก",
}, async (s) => {
  await reset(); await s.as("staff1");
  await pick(s, [await photo(s, "a8_f8_s8_good.jpg"), await photo(s, "a8_f8_s8_over.jpg", { bytes: MB5 + 1 })]);
  const [res] = await Promise.all([s.page.waitForResponse("**/api/batches"), s.page.click(tid("submit-send"))]);
  equal(res.status(), 400, "HTTP");
  const text = await s.errorText("submit-error");
  equal((await (await api("staff1")).items()).length, 0, "จำนวนรายการ");
  return `HTTP 400 · ${text}`;
});

tc("TC-G2-3", "ไฟล์ข้อความปลอมนามสกุล .jpg ปฏิเสธทั้งชุด", {
  refs: ["FR-02", "G2"], pre: "ล้างข้อมูล · staff1", steps: "ส่งไฟล์ปกติปนกับไฟล์ข้อความชื่อ a8_f8_s8_fake.jpg",
  expected: "แสดง submit-error · ไม่บันทึกรายการใด",
}, async (s) => {
  await reset(); await s.as("staff1");
  await pick(s, [await photo(s, "a8_f8_s8_good.jpg"), { name: "a8_f8_s8_fake.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not an image") }]);
  await s.page.click(tid("submit-send"));
  const text = await s.errorText("submit-error");
  equal((await (await api("staff1")).items()).length, 0, "จำนวนรายการ");
  return text;
});

tc("TC-G2-4", "ไฟล์ PNG รับ", {
  refs: ["FR-02", "G2"], pre: "ล้างข้อมูล · staff1", steps: "ส่ง a8_f8_s8.png", expected: "ได้ OK",
}, async (s) => {
  await reset(); await s.as("staff1");
  await send(s, [await photo(s, "a8_f8_s8.png", { type: "png" })]);
  equal((await s.finalRow("a8_f8_s8.png")).status, "OK", "สถานะ");
});

for (const [id, n, ok] of [["TC-G3-1", 4, true], ["TC-G3-2", 5, true], ["TC-G3-3", 6, false]]) {
  tc(id, `ชุดด่วน ${n} รูป${ok ? "รับ" : "ถูกปฏิเสธทั้งชุด"}`, {
    refs: ["FR-02", "G3"], pre: "ล้างข้อมูล · staff1", steps: `เลือก ${n} รูป ติ๊กด่วน แล้วส่ง`,
    expected: ok ? `${n} แถวมี data-urgent=true และได้ OK` : "แสดง submit-error · ไม่บันทึกรายการใด",
  }, async (s) => {
    await reset(); await s.as("staff1");
    await pick(s, await photos(s, series("a8_f8_s8_u", n)), true);
    const [res] = await Promise.all([s.page.waitForResponse("**/api/batches"), s.page.click(tid("submit-send"))]);
    const c = await api("staff1");
    if (!ok) {
      equal((await c.items()).length, 0, "จำนวนรายการที่บันทึก");
      equal(res.status(), 400, "HTTP");
      return await s.errorText("submit-error");
    }
    await s.page.waitForURL("**/results");
    await settled(c, n);
    await until(async () => (await s.page.locator(`${tid("result-row")}[data-urgent="true"][data-status="OK"]`).count()) === n, `${n} แถวด่วน OK`);
  });
}

// ───────────── G4–G6 คิว
tc("TC-G4-1", "คิวด่วน 4 ต่อปกติ 1", {
  refs: ["FR-04", "G4"], pre: "หยุด Dispatcher", steps: "ส่งปกติ 10 · ด่วน 5 · ด่วน 5 · เปิด Dispatcher · อ่าน data-seq",
  expected: "ลำดับ UUUUN UUUUN UU แล้วปกติ 8 รายการ ตามเวลาที่รับ",
}, async (s) => {
  await reset(); await pause(true);
  const c = await api("staff1");
  for (const [prefix, n, from, urgent] of [["a8_f8_s8_n", 10, 1, false], ["a8_f8_s8_u", 5, 1, true], ["a8_f8_s8_u", 5, 6, true]]) {
    equal((await sendApi(c, await photos(s, series(prefix, n, from)), urgent)).status, 201, "HTTP");
  }
  await s.as("staff1"); await s.open("/results"); await table(s); await sleep(800);
  await pause(false);
  const items = (await settled(c, 20)).sort((a, b) => a.seq - b.seq);
  equal(items.map((x) => x.seq), Array.from({ length: 20 }, (_, i) => i + 1), "seq");
  const order = items.map((x) => x.item_name.replace("a8_f8_s8_", "").replace(".jpg", ""));
  const u = (a, b) => series("u", b - a + 1, a).map((x) => x.replace(".jpg", "")), n = (a, b) => series("n", b - a + 1, a).map((x) => x.replace(".jpg", ""));
  equal(order, [...u(1, 4), ...n(1, 1), ...u(5, 8), ...n(2, 2), ...u(9, 10), ...n(3, 10)], "ลำดับ");
  await sleep(1200);
  return order.join(" ");
});

tc("TC-G4-2", "ไม่มีงานปกติรอ ด่วนติดกันเกิน 4 ได้", {
  refs: ["FR-04", "G4"], pre: "หยุด Dispatcher", steps: "ส่งด่วน 5 + 1 โดยไม่มีงานปกติ แล้วเปิด Dispatcher",
  expected: "ทั้ง 6 รายการได้ seq 1–6 และ OK",
}, async (s) => {
  await reset(); await pause(true);
  const c = await api("staff1");
  await sendApi(c, await photos(s, series("a8_f8_s8_u", 5)), true);
  await sendApi(c, await photos(s, series("a8_f8_s8_u", 1, 6)), true);
  await s.as("staff1"); await s.open("/results"); await table(s); await sleep(600);
  await pause(false);
  const items = await settled(c, 6);
  equal(items.map((x) => x.seq).sort(), [1, 2, 3, 4, 5, 6], "seq");
  equal(items.map((x) => x.status), Array(6).fill("OK"), "สถานะ");
  await sleep(1000);
});

tc("TC-G5-1", "ล้ม 2 ครั้งแล้วสำเร็จในครั้งที่ 3", {
  refs: ["FR-04", "G5"], pre: "ล้างข้อมูล · staff1", steps: "ส่ง a8_f8_s8_fail2.jpg พร้อมไฟล์ปกติ",
  expected: "fail2 ได้ OK data-attempts=3 · ไฟล์ปกติได้ OK data-attempts=1",
}, async (s) => {
  await reset(); await s.as("staff1");
  await send(s, await photos(s, ["a8_f8_s8_fail2.jpg", "a8_f8_s8_ok.jpg"]));
  const f = await s.finalRow("a8_f8_s8_fail2.jpg"), o = await s.finalRow("a8_f8_s8_ok.jpg");
  equal([f.status, f.attempts, o.status, o.attempts], ["OK", "3", "OK", "1"], "ผล");
});

tc("TC-G5-2", "ล้มครบ 3 ครั้งเป็น ERROR และไม่กระทบรายการอื่น", {
  refs: ["FR-04", "G5"], pre: "ล้างข้อมูล · staff1", steps: "ส่ง a8_f8_s8_poison.jpg พร้อมไฟล์ปกติ 2 ไฟล์ · รออีก 2 วินาที",
  expected: "poison ได้ ERROR data-attempts=3 ไม่มีครั้งที่ 4 · อีก 2 ไฟล์ได้ OK",
}, async (s) => {
  await reset(); await s.as("staff1");
  await send(s, await photos(s, ["a8_f8_s8_poison.jpg", "a8_f8_s8_x.jpg", "a8_f8_s8_y.jpg"]));
  await s.finalRow("a8_f8_s8_poison.jpg");
  await sleep(2000);
  const p = await s.finalRow("a8_f8_s8_poison.jpg");
  equal([p.status, p.attempts], ["ERROR", "3"], "poison");
  for (const n of ["a8_f8_s8_x.jpg", "a8_f8_s8_y.jpg"]) equal((await s.finalRow(n)).status, "OK", n);
});

tc("TC-G5-3", "ส่งรายการที่ ERROR ใหม่ได้", {
  refs: ["FR-04", "G5"], pre: "มีรายการ ERROR 1 รายการ", steps: "ส่งไฟล์ชื่อเดิมอีกครั้ง",
  expected: "รับเป็นรายการใหม่ แถวเดิมยังอยู่",
}, async (s) => {
  await reset(); await s.as("staff1");
  const c = await api("staff1"), f = await photos(s, ["a8_f8_s8_poison.jpg"]);
  await sendApi(c, f); await settled(c, 1);
  await send(s, f);
  const items = await settled(c, 2);
  equal([items.length, new Set(items.map((x) => x.id)).size], [2, 2], "จำนวนรายการ");
  await sleep(1200);
});

tc("TC-G5-4", "ล้ม 1 ครั้งแล้วสำเร็จในครั้งที่ 2", {
  refs: ["FR-04", "G5"], pre: "ล้างข้อมูล · staff1", steps: "ส่ง a8_f8_s8_fail1.jpg", expected: "OK · data-attempts=2",
}, async (s) => {
  await reset(); await s.as("staff1"); await send(s, await photos(s, ["a8_f8_s8_fail1.jpg"]));
  const d = await s.finalRow("a8_f8_s8_fail1.jpg"); equal([d.status, d.attempts], ["OK", "2"], "ผล"); await sleep(900);
});
tc("TC-G5-5", "คำตอบที่ 59 วินาทีรับ ที่ 61 วินาทีหมดเวลาและลองใหม่", {
  refs: ["FR-04", "G5"], pre: "ล้างข้อมูล · mock หน่วงเฉพาะครั้งแรก", steps: "ส่ง a8_f8_s8_slow59.jpg และ a8_f8_s8_slow61.jpg ในชุดเดียว",
  expected: "slow59 ได้ OK data-attempts=1 · slow61 ได้ OK data-attempts=2",
}, async (s) => {
  await reset(); await s.as("staff1"); await send(s, await photos(s, ["a8_f8_s8_slow59.jpg", "a8_f8_s8_slow61.jpg"]));
  const a = await s.finalRow("a8_f8_s8_slow59.jpg", 90_000), b = await s.finalRow("a8_f8_s8_slow61.jpg", 90_000);
  equal([a.status, a.attempts, b.status, b.attempts], ["OK", "1", "OK", "2"], "ผล"); await sleep(1500);
});

async function fillQueue(total) {
  await reset(); await pause(true);
  const c1 = await api("staff1"), c2 = await api("staff2");
  for (let done = 0, i = 0; done < total; i++) {
    const n = Math.min(30, total - done);
    const r = await sendApi(i % 2 ? c2 : c1, series(`a8_f8_s8_q${i}_`, n).map(tiny));
    if (r.status !== 201) throw new Error(`เติมคิวไม่สำเร็จ HTTP ${r.status}`);
    done += n;
  }
}

tc("TC-G6-1", "คิวปกติค้าง 199 แล้วส่งอีก 1 รับเป็น 200", {
  refs: ["FR-03", "FR-09", "G6"], pre: "หยุด Dispatcher · คิวปกติค้าง 199 จากทั้ง 2 เขต", setup: () => fillQueue(199),
  steps: "staff1 ส่ง 1 รูป · admin1 เปิด /telemetry", expected: "รับ · telemetry-pending = 200",
}, async (s) => {
  await s.as("staff1"); await send(s, await photos(s, ["a8_f8_s8_last.jpg"]));
  await s.as("admin1"); await s.open("/telemetry");
  await until(async () => (await s.page.locator(tid("telemetry-pending")).innerText()).trim() === "200", "telemetry-pending = 200", 8000);
  await sleep(800);
});

tc("TC-G6-2", "รายการที่ 201 ได้ 429 พร้อม Retry-After 60", {
  refs: ["FR-02", "G6"], pre: "หยุด Dispatcher · คิวปกติค้าง 200", setup: () => fillQueue(200),
  steps: "staff1 ส่ง 1 รูปผ่านหน้า /submit", expected: "HTTP 429 · Retry-After: 60 · แสดง submit-error · คิวยัง 200",
}, async (s) => {
  await s.as("staff1"); await pick(s, await photos(s, ["a8_f8_s8_201.jpg"]));
  const [res] = await Promise.all([s.page.waitForResponse("**/api/batches"), s.page.click(tid("submit-send"))]);
  equal([res.status(), res.headers()["retry-after"]], [429, "60"], "คำตอบ");
  const text = await s.errorText("submit-error");
  equal((await (await api("admin1")).get("/api/telemetry")).json.pending, 200, "คิวค้าง");
  return `429 · Retry-After 60 · ${text}`;
});

tc("TC-G6-3", "Retry-After เพิ่มตามจำนวนที่เกิน", {
  refs: ["FR-02", "G6"], pre: "หยุด Dispatcher · คิวปกติค้าง 200", setup: () => fillQueue(200),
  steps: "ส่งชุด 1 · 7 · 8 · 9 · 16 · 17 รูป", expected: "Retry-After 60 · 60 · 60 · 120 · 120 · 180",
}, async (s) => {
  const c = await api("staff1"), got = [];
  for (const n of [1, 7, 8, 9, 16]) {
    const r = await sendApi(c, series("a8_f8_s8_r", n).map(tiny));
    equal(r.status, 429, `ชุด ${n}`); got.push(r.retryAfter);
  }
  await s.as("staff1"); await pick(s, await photos(s, series("a8_f8_s8_r", 17)));
  const [res] = await Promise.all([s.page.waitForResponse("**/api/batches"), s.page.click(tid("submit-send"))]);
  got.push(res.headers()["retry-after"]);
  await s.errorText("submit-error");
  equal(got, ["60", "60", "60", "120", "120", "180"], "Retry-After");
  return `Retry-After ${got.join(" · ")}`;
});

tc("TC-G6-4", "คิวปกติเต็มแล้วชุดด่วนยังรับ", {
  refs: ["FR-02", "G6", "G3"], pre: "หยุด Dispatcher · คิวปกติค้าง 200", setup: () => fillQueue(200),
  steps: "staff1 ส่งชุดด่วน 5 รูป แล้วเปิด Dispatcher", expected: "รับ 5 รายการ · ถูกหยิบก่อน (seq ≤ 6)",
}, async (s) => {
  await s.as("staff1"); await send(s, await photos(s, series("a8_f8_s8_u", 5)), true);
  await pause(false);
  for (const n of series("a8_f8_s8_u", 5)) {
    const d = await s.finalRow(n);
    equal([d.status, d.urgent], ["OK", "true"], n);
    expect(Number(d.seq) <= 6, `${n} ได้ seq ${d.seq}`);
  }
});

tc("TC-G6-5", "หลายคนส่งพร้อมกันแล้วคิวไม่เกิน 200", {
  refs: ["FR-03", "G6", "NFR-06"], pre: "หยุด Dispatcher · คิวปกติค้าง 190", setup: () => fillQueue(190),
  steps: "staff1 และ staff2 ส่งชุด 10 รูปพร้อมกัน 8 คำขอ · admin1 เปิด /telemetry", expected: "รับ 1 ชุด · 429 อีก 7 ชุด · telemetry-pending = 200",
}, async (s) => {
  const c = [await api("staff1"), await api("staff2")];
  const codes = (await Promise.all(Array.from({ length: 8 }, (_, i) => sendApi(c[i % 2], series(`a8_f8_s8_c${i}_`, 10).map(tiny))))).map((x) => x.status);
  equal([codes.filter((x) => x === 201).length, codes.filter((x) => x === 429).length], [1, 7], "จำนวนที่รับและที่ได้ 429");
  await s.as("admin1"); await s.open("/telemetry");
  await until(async () => (await s.page.locator(tid("telemetry-pending")).innerText()).trim() === "200", "telemetry-pending = 200", 8000);
  await sleep(800);
});

tc("TC-OUT-2", "รีสตาร์ตเว็บกลางทางแล้วไม่มีงานหายหรือค้าง", {
  refs: ["FR-03", "FR-04", "G5", "NFR-06"], pre: "ล้างข้อมูล",
  steps: "ส่ง 30 รูป · รีสตาร์ต container ของเว็บขณะมีงาน PROCESSING · เปิด /results", expected: "ครบ 30 รายการเป็น OK · data-attempts ไม่เกิน 3",
}, async (s) => {
  await reset(); const c = await api("staff1");
  await sendApi(c, await photos(s, series("a8_f8_s8_rs", 30)));
  await until(async () => (await c.items()).some((x) => x.status === "PROCESSING"), "มีงาน PROCESSING", 5000, 50);
  compose(["restart", "-t", "1", "web"]);
  await until(() => fetch(`${BASE}/api/health`).then((r) => r.ok, () => false), "เว็บกลับมา", 60_000);
  await s.as("staff1"); await s.open("/results");
  const items = await settled(c, 30);
  equal([items.length, items.every((x) => x.status === "OK" && x.attempts <= 3)], [30, true], "ผล");
  await sleep(1000);
});

tc("TC-OUT-1", "รายการใหม่ใน Outbox เริ่มที่ QUEUED", {
  refs: ["FR-03", "NFR-06"], pre: "หยุด Dispatcher", steps: "ส่ง 2 รูป · ดูแถว · เปิด Dispatcher",
  expected: "QUEUED attempts=0 seq ว่าง · หลังเปิดได้ OK และ seq 1–2",
}, async (s) => {
  await reset(); await pause(true); await s.as("staff1");
  await send(s, await photos(s, ["a8_f8_s8_1.jpg", "a8_f8_s8_2.jpg"]));
  await s.row("a8_f8_s8_1.jpg").waitFor();
  const d = await s.attrs(s.row("a8_f8_s8_1.jpg"));
  equal([d.status, d.attempts, d.seq, d.unit], ["QUEUED", "0", "", "U1"], "ก่อนหยิบ");
  await sleep(700); await pause(false);
  const seqs = [await s.finalRow("a8_f8_s8_1.jpg"), await s.finalRow("a8_f8_s8_2.jpg")].map((x) => x.seq).sort();
  equal(seqs, ["1", "2"], "seq");
});

// ───────────── R1–R4 · G7 ตามตารางค่าขอบของโจทย์
const rule = (id, refs, name, expected, note) => tc(id, `${name.replace(/\.jpg$/, "")} → ${expected}`, {
  refs, pre: "ล้างข้อมูล · staff1", steps: `ส่ง ${name} (${note}) ผ่านหน้า /submit`, expected,
}, async (s) => {
  await reset(); await s.as("staff1");
  const c = await api("staff1");
  const before = new Set((await c.items()).map((x) => x.id));
  await send(s, await photos(s, [name]));
  const item = await until(async () => (await c.items()).find((x) => !before.has(x.id) && FINAL.includes(x.status)), `${name} ได้สถานะ`);
  const row = await s.finalRow(name);
  equal([item.status, row.status], [expected, expected], "สถานะ");
  await sleep(900);
  return row.status;
});
const R = [
  ["TC-R1-1", ["R1"], "a3_f3_s3.jpg", "ALERT", "T = 9"], ["TC-R1-2", ["R1"], "a4_f3_s3.jpg", "WARN", "T = 10"],
  ["TC-R1-3", ["R1"], "a5_f3_s3.jpg", "WARN", "T = 11"], ["TC-R1-4", ["R1"], "a7_f6_s6.jpg", "WARN", "T = 19"],
  ["TC-R1-5", ["R1"], "a8_f6_s6.jpg", "OK", "T = 20"], ["TC-R1-6", ["R1"], "a9_f6_s6.jpg", "OK", "T = 21"],
  ["TC-R2-1", ["R2"], "a12_f12_s0.jpg", "ALERT", "N = 0"],
  ["TC-R3-1", ["R2", "R3"], "a12_f12_s1.jpg", "WARN", "N = 1"], ["TC-R3-2", ["R2", "R3"], "a12_f12_s2.jpg", "WARN", "N = 2"],
  ["TC-R3-3", ["R3"], "a12_f12_s3.jpg", "OK", "N = 3"], ["TC-R3-4", ["R3"], "a12_f12_s4.jpg", "OK", "N = 4"],
  ["TC-R4-1", ["R4"], "a0_f0_s0.jpg", "INVALID", "T = 0"], ["TC-R4-2", ["R4", "R1", "R2"], "a1_f0_s0.jpg", "ALERT", "T = 1"],
  ["TC-R4-3", ["R4", "R1", "R2"], "a1_f1_s0.jpg", "ALERT", "T = 2"], ["TC-R4-4", ["R4"], "a20_f18_s6.jpg", "OK", "T = 44"],
  ["TC-R4-5", ["R4"], "a20_f19_s6.jpg", "OK", "T = 45"], ["TC-R4-6", ["R4"], "a20_f20_s6.jpg", "INVALID", "T = 46"],
  ["TC-PRI-1", ["G7", "R4", "R2"], "a0_f0_s0_pri.jpg", "INVALID", "เข้า R1 R2 R4"],
  ["TC-PRI-2", ["G7", "R4", "R3"], "a30_f15_s1.jpg", "INVALID", "T = 46 · N = 1"],
  ["TC-PRI-3", ["G7", "R1", "R3"], "a3_f3_s2.jpg", "ALERT", "T = 8 · N = 2 เข้า R1 และ R3"],
  ["TC-PRI-4", ["G7", "R4", "R2"], "a0_f46_s0.jpg", "INVALID", "T = 46 · N = 0 เข้า R4 และ R2"],
  ["TC-MOCK-1", ["FR-12"], "cooler.jpg", "OK", "ชื่อไม่ตรงรูปแบบ ใช้ a8_f8_s8"],
  ["TC-MOCK-2", ["FR-12"], "shelf_a1_f0_s0.jpg", "OK", "รูปแบบไม่ได้อยู่ต้นชื่อ ใช้ a8_f8_s8"],
  ["TC-MOCK-3", ["FR-12"], "a1000_f0_s0.jpg", "OK", "เกิน 999 ใช้ a8_f8_s8"],
];
for (const [id, refs, ...rest] of R) rule(id, ["FR-05", ...refs], ...rest);

// ───────────── G8 การแก้ผล
async function warnItem(s) {
  await reset();
  const c = await api("staff1");
  await sendApi(c, await photos(s, ["a7_f6_s6.jpg"])); await settled(c, 1);
}
async function override(s, status, reason) {
  await s.row("a7_f6_s6.jpg").locator(tid("override-open")).click();
  await s.page.selectOption(tid("override-status"), status);
  await s.page.fill(tid("override-reason"), reason);
  await sleep(500);
  await s.page.click(tid("override-submit"));
}
tc("TC-G8-1", "เหตุผล 9 ตัวอักษรถูกปฏิเสธ", {
  refs: ["FR-07", "G8"], pre: "มีรายการ WARN 1 รายการ · reviewer1", steps: "แก้เป็น OK ด้วยเหตุผล 123456789",
  expected: "แสดง override-error · สถานะยังเป็น WARN",
}, async (s) => {
  await warnItem(s); await s.as("reviewer1"); await s.open("/results");
  await override(s, "OK", "123456789");
  const text = await s.errorText("override-error");
  equal((await (await api("reviewer1")).items())[0].status, "WARN", "สถานะ");
  return text;
});
for (const [id, n, reason] of [["TC-G8-2", 10, "  1234567890  "], ["TC-G8-3", 11, "ตรวจสอบแล้ว"]]) {
  tc(id, `เหตุผล ${n} ตัวอักษรรับ และเก็บสถานะเดิม`, {
    refs: ["FR-07", "G8"], pre: "มีรายการ WARN 1 รายการ · reviewer1",
    steps: `แก้เป็น OK ด้วยเหตุผล ${n} ตัวอักษร${n === 10 ? " ที่มีช่องว่างหัวท้าย" : " ภาษาไทย"}`,
    expected: "data-status=OK · data-original-status=WARN",
  }, async (s) => {
    equal([...reason.trim()].length, n, "ความยาวเหตุผลในข้อมูลทดสอบ");
    await warnItem(s); await s.as("reviewer1"); await s.open("/results");
    await override(s, "OK", reason);
    await until(async () => (await s.attrs(s.row("a7_f6_s6.jpg"))).status === "OK", "สถานะเป็น OK", 8000);
    const d = await s.attrs(s.row("a7_f6_s6.jpg"));
    equal([d.status, d["original-status"]], ["OK", "WARN"], "ผล");
    await sleep(800);
  });
}
tc("TC-G8-4", "ผู้ส่งงานแก้ผลไม่ได้", {
  refs: ["FR-07", "FR-10", "G8", "G12"], pre: "มีรายการ WARN 1 รายการ", steps: "staff1 เปิด /results · staff1 และ admin1 เรียก API แก้ผลตรง",
  expected: "ไม่มีปุ่ม override-open · API ตอบ 403 ทั้งคู่",
}, async (s) => {
  await warnItem(s); await s.as("staff1"); await s.open("/results");
  await s.row("a7_f6_s6.jpg").waitFor();
  equal(await s.page.locator(tid("override-open")).count(), 0, "จำนวนปุ่มแก้ผล");
  const id = (await (await api("staff1")).items())[0].id, codes = [];
  for (const u of ["staff1", "admin1"]) codes.push((await (await api(u)).json(`/api/results/${id}/override`, { status: "OK", reason: "1234567890" })).status);
  equal(codes, [403, 403], "HTTP");
  await sleep(700);
});
tc("TC-G8-5", "แก้ผลของรายการที่ยังไม่เสร็จไม่ได้", {
  refs: ["FR-07", "G8"], pre: "หยุด Dispatcher · มีรายการ QUEUED 1 รายการ", steps: "reviewer1 เรียก API แก้ผลเป็น ALERT · เปิด Dispatcher · ดู /results",
  expected: "API ตอบ 409 · รายการได้ OK จากโมเดล และ data-original-status=OK",
}, async (s) => {
  await reset(); await pause(true);
  await sendApi(await api("staff1"), await photos(s, ["a8_f8_s8_wait.jpg"]));
  const c = await api("reviewer1"), id = (await c.items())[0].id;
  equal((await c.json(`/api/results/${id}/override`, { status: "ALERT", reason: "ทดลองแก้ก่อนมีผล" })).status, 409, "HTTP");
  await s.as("reviewer1"); await s.open("/results"); await sleep(700); await pause(false);
  const d = await s.finalRow("a8_f8_s8_wait.jpg");
  equal([d.status, d["original-status"]], ["OK", "OK"], "สถานะ");
  await sleep(700);
});
tc("TC-AUD-1", "แก้ผล 2 ครั้ง เก็บประวัติครบและสถานะเดิมไม่เปลี่ยน", {
  refs: ["FR-07", "G8", "NFR-06"], pre: "มีรายการ WARN 1 รายการ · reviewer1", steps: "แก้เป็น OK แล้วแก้เป็น ALERT · อ่านตาราง overrides",
  expected: "original WARN · ประวัติ 2 แถวมีผู้แก้ เวลา และเหตุผล",
}, async (s) => {
  await warnItem(s); await s.as("reviewer1"); await s.open("/results");
  for (const st of ["OK", "ALERT"]) {
    await override(s, st, `ตรวจซ้ำครั้งที่ ${st}`);
    await until(async () => (await s.attrs(s.row("a7_f6_s6.jpg"))).status === st, `สถานะเป็น ${st}`, 8000);
  }
  equal((await s.attrs(s.row("a7_f6_s6.jpg")))["original-status"], "WARN", "สถานะเดิม");
  const out = sql("SELECT old_status, new_status, overridden_by, created_at IS NOT NULL, length(reason) >= 10 FROM overrides ORDER BY id");
  equal(out, ["WARN|OK|reviewer1|t|t", "OK|ALERT|reviewer1|t|t"], "ประวัติ");
});

// ───────────── G9–G11 รายงาน
const reportRow = async (s, unit = "U1") => s.attrs(s.page.locator(`${tid("report-row")}[data-unit="${unit}"]`));
async function prepare(list) {
  await reset();
  const c = await api("staff1");
  const names = list.flatMap(([base, n], k) => Array.from({ length: n }, (_, i) => `${base}_${k}_${i}.jpg`));
  for (let i = 0; i < names.length; i += 30) {
    await until(async () => (await sendApi(c, names.slice(i, i + 30).map(tiny))).status === 201, "ส่งชุดเตรียมข้อมูล", 60_000, 1000);
  }
  return settled(c, names.length, 300_000);
}
tc("TC-G9-1", "อัตราปกติไม่นับ INVALID/ERROR และเปลี่ยนตามการแก้ผล", {
  refs: ["FR-08", "G9", "G10"], pre: "5 OK · 5 WARN · 1 INVALID · 1 ERROR",
  setup: () => prepare([["a8_f8_s8", 5], ["a7_f6_s6", 5], ["a0_f0_s0", 1], ["a8_f8_s8_poison", 1]]),
  steps: "เปิด /report · แก้ WARN 1 รายการเป็น OK · เปิด /report อีกครั้ง", expected: "50.0 แดง → 60.0 ไม่แดง · total 12 ทั้งสองครั้ง",
}, async (s) => {
  await s.as("reviewer1"); await s.open("/report");
  await s.page.locator(`${tid("report-row")}[data-total="12"]`).waitFor();
  const a = await reportRow(s);
  equal([a["ok-rate"], a.alert, a.total, a["n-invalid"], a["n-error"]], ["50.0", "red", "12", "1", "1"], "ก่อนแก้");
  await sleep(900);
  const c = await api("reviewer1");
  const w = (await c.items()).find((x) => x.status === "WARN");
  equal((await c.json(`/api/results/${w.id}/override`, { status: "OK", reason: "ตรวจด้วยตาแล้วครบ" })).status, 200, "แก้ผล");
  await s.open("/report"); await s.page.locator(`${tid("report-row")}[data-ok-rate="60.0"]`).waitFor();
  const b = await reportRow(s);
  equal([b["ok-rate"], b.alert, b.total], ["60.0", "none", "12"], "หลังแก้");
  await sleep(900);
});
tc("TC-G9-2", "ตัวหารเป็น 0 แสดง NA", {
  refs: ["FR-08", "G9", "G10"], pre: "1 INVALID · 1 ERROR", setup: () => prepare([["a0_f0_s0", 1], ["a8_f8_s8_poison", 1]]),
  steps: "reviewer1 เปิด /report", expected: "data-ok-rate=NA · ไม่แดง · total 2",
}, async (s) => {
  await s.as("reviewer1"); await s.open("/report"); await s.page.locator(`${tid("report-row")}[data-total="2"]`).waitFor();
  const a = await reportRow(s);
  equal([a["ok-rate"], a.alert, a.total], ["NA", "none", "2"], "รายงาน"); await sleep(900);
});
tc("TC-G9-3", "ปัดครึ่งขึ้นทศนิยม 1 ตำแหน่ง", {
  refs: ["FR-08", "G9"], pre: "1 OK · 15 WARN (6.25%)", setup: () => prepare([["a8_f8_s8", 1], ["a7_f6_s6", 15]]),
  steps: "reviewer1 เปิด /report", expected: "6.3",
}, async (s) => {
  await s.as("reviewer1"); await s.open("/report"); await s.page.locator(`${tid("report-row")}[data-total="16"]`).waitFor();
  equal((await reportRow(s))["ok-rate"], "6.3", "อัตราปกติ"); await sleep(900);
});
tc("TC-G9-4", "ปัดครึ่งขึ้นที่ค่าขอบ 0.04 · 0.05 · 0.06%", {
  refs: ["FR-08", "G9"], pre: "10,000 รายการของ U1 ใส่ตรงในฐานข้อมูล · OK 4 รายการ ที่เหลือ WARN",
  setup: async () => {
    await reset();
    sql(`INSERT INTO items (batch_id, item_name, unit, status, original_status, submitted_by) SELECT 'tenk', g::text, 'U1', s, s, 'staff1' FROM (SELECT g, CASE WHEN g <= 4 THEN 'OK' ELSE 'WARN' END AS s FROM generate_series(1, 10000) g) q`);
  },
  steps: "เปิด /report · เพิ่ม OK ทีละ 1 รายการ 2 ครั้ง", expected: "0.0 · 0.1 · 0.1 ทั้งหมดเป็นสีแดง",
}, async (s) => {
  const got = [];
  await s.as("reviewer1");
  for (const ok of [4, 5, 6]) {
    if (ok > 4) sql(`UPDATE items SET status = 'OK' WHERE batch_id = 'tenk' AND item_name = '${ok}'`);
    await s.open("/report"); await s.page.locator(`${tid("report-row")}[data-total="10000"][data-n-ok="${ok}"]`).waitFor();
    const r = await reportRow(s); got.push(`${r["ok-rate"]}/${r.alert}`); await sleep(900);
  }
  await reset();
  equal(got, ["0.0/red", "0.1/red", "0.1/red"], "อัตราและสี");
  return got.join(" · ");
});
tc("TC-G10-1", "สีแดงที่ค่าขอบ 59.9 · 60.0 · 60.1", {
  refs: ["FR-08", "G9", "G10"], pre: "599 OK · 401 WARN (1,000 รายการ)", setup: () => prepare([["a8_f8_s8", 599], ["a7_f6_s6", 401]]),
  steps: "เปิด /report · แก้ WARN เป็น OK ทีละ 1 รายการ 2 ครั้ง", expected: "59.9 แดง · 60.0 ไม่แดง · 60.1 ไม่แดง",
}, async (s) => {
  const c = await api("reviewer1"), got = [];
  const warn = (await c.items()).filter((x) => x.status === "WARN");
  await s.as("reviewer1");
  for (const [i, rate] of ["59.9", "60.0", "60.1"].entries()) {
    if (i) equal((await c.json(`/api/results/${warn[i].id}/override`, { status: "OK", reason: "ตรวจด้วยตาแล้วครบ" })).status, 200, "แก้ผล");
    await s.open("/report"); await s.page.locator(`${tid("report-row")}[data-total="1000"]`).waitFor();
    const r = await reportRow(s); got.push(`${r["ok-rate"]}/${r.alert}`);
    await sleep(900);
  }
  equal(got, ["59.9/red", "60.0/none", "60.1/none"], "อัตราและสี");
  return got.join(" · ");
});
tc("TC-G11-1", "ไฟล์ CSV ตรงคอลัมน์และตรงกับหน้ารายงาน", {
  refs: ["FR-08", "G11"], pre: "3 OK · 1 WARN · 1 ALERT · 1 INVALID · 1 ERROR",
  setup: () => prepare([["a8_f8_s8", 3], ["a7_f6_s6", 1], ["a3_f3_s3", 1], ["a0_f0_s0", 1], ["a8_f8_s8_poison", 1]]),
  steps: "กดดาวน์โหลด CSV แล้วเทียบกับ report-row", expected: "9 คอลัมน์ตามลำดับ · ตัวเลขตรงทุกช่อง",
}, async (s) => {
  await s.as("reviewer1"); await s.open("/report"); await s.page.locator(`${tid("report-row")}[data-total="7"]`).waitFor();
  const [dl] = await Promise.all([s.page.waitForEvent("download"), s.page.click(tid("report-export-csv"))]);
  const lines = fs.readFileSync(await dl.path(), "utf8").trim().split(/\r?\n/);
  equal(lines[0], "date,unit,total,ok,warn,alert,invalid,error,ok_rate", "หัวตาราง");
  const date = await s.page.inputValue(tid("report-date"));
  equal(dl.suggestedFilename(), `coolercheck-report-${date}.csv`, "ชื่อไฟล์");
  for (const unit of ["U1", "U2"]) {
    const r = await reportRow(s, unit);
    const want = [date, unit, r.total, r["n-ok"], r["n-warn"], r["n-alert"], r["n-invalid"], r["n-error"], r["ok-rate"]].join(",");
    equal(lines.find((l) => l.split(",")[1] === unit), want, unit);
  }
  await sleep(700);
  return lines[1];
});

// ───────────── G12 สิทธิ์
tc("TC-G12-1", "แต่ละเขตเห็นเฉพาะรายการของตัวเอง", {
  refs: ["FR-06", "FR-10", "G12"], pre: "U1 และ U2 มีเขตละ 1 รายการ", steps: "staff1 staff2 reviewer1 เปิด /results ตามลำดับ",
  expected: "staff1 เห็น U1 · staff2 เห็น U2 · reviewer1 เห็นทั้งคู่",
}, async (s) => {
  await reset();
  for (const u of ["staff1", "staff2"]) { const c = await api(u); await sendApi(c, await photos(s, [`a8_f8_s8_${u}.jpg`])); await settled(c, 1); }
  for (const [user, units] of [["staff1", ["U1"]], ["staff2", ["U2"]], ["reviewer1", ["U1", "U2"]]]) {
    await s.as(user); await s.open("/results"); await s.page.locator(tid("result-row")).first().waitFor();
    const seen = await s.page.locator(tid("result-row")).evaluateAll((els) => els.map((e) => e.dataset.unit).sort());
    equal(seen, units, user); await sleep(800);
  }
});
const blocked = async (s, user, p) => {
  if (user) await s.as(user); else await s.context.clearCookies();
  const res = await s.page.goto(BASE + p);
  if (res.status() === 403) return;
  await until(() => s.page.url() !== BASE + p, `${user || "ผู้ไม่ล็อกอิน"} ถูกพาออกจาก ${p}`, 8000);
  expect(/\/login$/.test(s.page.url()), `${user} เปิด ${p} แล้วไปที่ ${s.page.url()}`);
  await sleep(350);
};
tc("TC-G12-2", "admin1 ส่งงาน ดูผล และดูรายงานไม่ได้", {
  refs: ["FR-10", "G12"], pre: "admin1", steps: "เปิด /submit /results /report · เรียก API ส่งงานและรายงาน",
  expected: "ถูกพาไป /login หรือ 403 · API ตอบ 403",
}, async (s) => {
  for (const p of ["/submit", "/results", "/report"]) await blocked(s, "admin1", p);
  const c = await api("admin1");
  equal([(await sendApi(c, [tiny("a8_f8_s8.jpg")])).status, (await c.get("/api/report")).status, (await c.get("/api/report/csv")).status], [403, 403, 403], "API");
});
tc("TC-G12-3", "staff และ reviewer เข้าหน้าที่ไม่มีสิทธิ์ไม่ได้", {
  refs: ["FR-09", "FR-10", "G12"], pre: "staff1 และ reviewer1", steps: "staff1 เปิด /telemetry /report · reviewer1 เปิด /telemetry /submit · เรียก API ตรง",
  expected: "ถูกพาไป /login หรือ 403 · API ตอบ 403",
}, async (s) => {
  for (const [u, p] of [["staff1", "/telemetry"], ["staff1", "/report"], ["reviewer1", "/telemetry"], ["reviewer1", "/submit"]]) await blocked(s, u, p);
  const a = await api("staff1"), b = await api("reviewer1");
  equal([(await a.get("/api/telemetry")).status, (await a.get("/api/report")).status, (await b.get("/api/telemetry")).status, (await sendApi(b, [tiny("a8_f8_s8.jpg")])).status], [403, 403, 403, 403], "API");
});
tc("TC-G12-4", "ไม่ล็อกอินเข้าหน้าใดไม่ได้", {
  refs: ["FR-01", "FR-10", "G12"], pre: "ไม่มี cookie", steps: "เปิด /submit /results /report /telemetry · เรียก API",
  expected: "ถูกพาไป /login · API ตอบ 401",
}, async (s) => {
  for (const p of ["/submit", "/results", "/report", "/telemetry"]) await blocked(s, null, p);
  const codes = await Promise.all(["/api/results", "/api/report", "/api/telemetry"].map(async (p) => (await fetch(BASE + p)).status));
  equal(codes, [401, 401, 401], "API");
});

// ───────────── หน้าผล upstream และล็อก
tc("TC-UI-1", "แสดง 300 รายการในหน้าเดียว ใหม่อยู่บน", {
  refs: ["FR-06", "NFR-08"], pre: "มี 300 รายการ", setup: () => prepare([["a8_f8_s8", 299], ["a9_f7_s5_newest", 1]]),
  steps: "staff1 เปิด /results แล้วเลื่อนจนสุด", expected: "result-row 300 แถว · แถวแรกเป็นรายการล่าสุด",
}, async (s) => {
  await s.as("staff1"); await s.open("/results"); await table(s);
  await until(async () => (await s.page.locator(tid("result-row")).count()) === 300, "300 แถว", 10_000);
  equal((await s.attrs(s.page.locator(tid("result-row")).first())).item, "a9_f7_s5_newest_1_0.jpg", "แถวแรก");
  for (let i = 0; i < 6; i++) { await s.page.mouse.wheel(0, 3000); await sleep(250); }
});
const logPath = () => process.env.NGINX_LOG || `${APP}logs/nginx_access.log`;
/** [address, answers, state] of every row on /telemetry, sorted by address. */
const upstreamRows = async (s) => (await s.page.locator(tid("upstream-row")).evaluateAll((els) => els.map((e) => [e.dataset.upstream, Number(e.dataset.count), e.dataset.state]))).sort();
tc("TC-LB-1", "งานกระจายไปทั้ง 2 upstream", {
  refs: ["FR-04", "FR-09", "FR-12"], pre: "ล้างข้อมูล", steps: "staff1 ส่ง 30 รูป · admin1 เปิด /telemetry · อ่าน nginx_access.log",
  expected: "upstream-row 2 แถว data-count > 0 สถานะ up · ที่อยู่ตรงกับในล็อก",
}, async (s) => {
  await reset();
  const from = fs.statSync(logPath()).size, c = await api("staff1");
  await sendApi(c, await photos(s, series("a8_f8_s8_lb", 30)));
  await s.as("admin1"); await s.open("/telemetry");
  await settled(c, 30); await sleep(1500);
  const rows = await upstreamRows(s);
  equal([rows.length, rows.every(([, n, st]) => n > 0 && st === "up")], [2, true], `upstream-row ${JSON.stringify(rows)}`);
  const log = fs.readFileSync(logPath(), "utf8").slice(from).trim().split("\n").map((l) => l.split("|"));
  equal(rows.map(([a]) => a), [...new Set(log.map((f) => f[2]))].sort(), "data-upstream เทียบกับที่อยู่ในล็อก");
  return `${rows.map(([, n]) => n).join(" + ")} คำตอบ`;
});
tc("TC-LOG-1", "request_id และ upstream ตรงกับล็อก NGINX", {
  refs: ["FR-04", "FR-06", "NFR-06"], pre: "ล้างข้อมูล · staff1", steps: "ส่ง 1 รูป · นำ data-request-id ไปค้นใน nginx_access.log",
  expected: "พบ 1 บรรทัด สถานะ 200 · upstream ตรง · ลงท้ายด้วยป้าย hw-24a-l278mu",
}, async (s) => {
  await reset(); await s.as("staff1"); await send(s, await photos(s, ["a9_f7_s5.jpg"]));
  const d = await s.finalRow("a9_f7_s5.jpg");
  const hit = await until(() => fs.readFileSync(logPath(), "utf8").split("\n").filter((l) => l.startsWith(d["request-id"] + "|")), "บรรทัดในล็อก", 5000);
  equal(hit.length, 1, "จำนวนบรรทัด");
  const f = hit[0].split("|");
  equal(d.upstream, f[2], "data-upstream เทียบกับล็อก");
  equal([f[5], f[f.length - 1]], ["200", "hw-24a-l278mu"], "สถานะและป้าย");
  await sleep(900);
  return `request_id ${d["request-id"].slice(0, 12)}… → ${f[2]}`;
});
tc("TC-FO-1", "หยุด mock-ai-1 แล้วงานไม่ ERROR", {
  refs: ["FR-04", "FR-09", "NFR-03"], pre: "mock-ai-1 ถูกหยุดแล้ว 10 วินาที",
  setup: async () => { await reset(); compose(["stop", "mock-ai-1"]); await sleep(10_000); },
  steps: "staff1 ส่ง 20 รูป · admin1 ดู /telemetry", expected: "ครบ 20 รายการเป็น OK · /telemetry มี 2 แถว: mock-ai-1 เป็น down อีกแถวเป็น up",
}, async (s) => {
  try {
    const c = await api("staff1");
    await s.as("staff1"); await send(s, await photos(s, series("a8_f8_s8_fo", 20)));
    const items = await settled(c, 20);
    equal(items.filter((x) => x.status === "OK").length, 20, "จำนวน OK");
    await sleep(700); await s.as("admin1"); await s.open("/telemetry"); await sleep(1500);
    const rows = await upstreamRows(s), gone = rows.filter(([a]) => a.endsWith(":8201")), left = rows.filter(([a]) => !a.endsWith(":8201"));
    equal([gone, left].map((r) => r.map(([, n, st]) => [n, st])), [[[0, "down"]], [[20, "up"]]], `แถวใน /telemetry ${JSON.stringify(rows)}`);
    return `OK 20 รายการ · ${gone[0][0]} down · ${left[0][0]} up ${left[0][1]} คำตอบ`;
  } finally {
    compose(["start", "mock-ai-1"]);
    await sleep(3000);
  }
});
/** Address of each mock as Docker's DNS gives it now. */
const mockIps = () => compose(["exec", "-T", "nginx", "getent", "hosts", "mock-ai-0", "mock-ai-1"]).trim().split("\n").map((l) => l.trim().split(/\s+/)[0]);
let ips = [];
tc("TC-FO-2", "mock ทั้ง 2 ตัวเปิดใหม่แล้ว IP สลับกัน งานยังเดินต่อ", {
  refs: ["FR-04", "FR-09", "NFR-03"], pre: "หยุด mock ทั้ง 2 ตัว แล้วเปิดสลับลำดับเพื่อให้ได้ IP สลับกัน",
  setup: async () => {
    await reset(); ips = [mockIps()];
    for (const order of [["mock-ai-1", "mock-ai-0"], ["mock-ai-0", "mock-ai-1"]]) {
      compose(["stop", "-t", "1", "mock-ai-0", "mock-ai-1"]); for (const m of order) compose(["start", m]);
      ips[1] = mockIps(); if (ips[1][0] !== ips[0][0]) break;
    }
    await sleep(4000);
  },
  steps: "staff1 ส่ง 10 รูป", expected: "IP ของ mock เปลี่ยนจริง · ครบ 10 รายการเป็น OK ไม่มี ERROR",
}, async (s) => {
  expect(ips[1][0] !== ips[0][0], `IP ไม่เปลี่ยน: ${ips[0]} → ${ips[1]}`);
  const c = await api("staff1"); await s.as("staff1"); await send(s, await photos(s, series("a8_f8_s8_ip", 10)));
  equal((await settled(c, 10)).filter((x) => x.status === "OK").length, 10, "จำนวน OK"); await sleep(900);
  return `mock-ai-0 ${ips[0][0]} → ${ips[1][0]} · OK 10 รายการ`;
});

// ───────────── โหมดบั๊ก · ฝั่งเทรนและ Serving
const BUG_CMD = 'node run.mjs --out /tmp/e2e-bug-a --only "^TC-(R[1-4]|G[3-6])-"';
let bugOutput = "";
tc("TC-BUG-1", "BUG_MODE=1 ทำให้ค่าขอบผิดอย่างน้อย 3 กติกา โดยไม่บอกใบ้", {
  refs: ["FR-13"], pre: "เปิดเว็บอีกชุดด้วย BUG_MODE=1 ที่ BUG_BASE_URL",
  setup: async () => { bugOutput = await shell(`BASE_URL=${process.env.BUG_BASE_URL} ${BUG_CMD}`, HERE); },
  steps: "รันข้อค่าขอบของ R1–R4 และ G3–G6 กับชุดบั๊ก · เปิด /login ของชุดบั๊ก",
  expected: "มีข้อที่ได้ค่าผิดจาก ≥ 3 กติกา ไม่มีข้อที่หมดเวลา · หน้าเว็บไม่มีคำใบ้",
}, async (s) => {
  expect(process.env.BUG_BASE_URL, "ไม่ได้ตั้ง BUG_BASE_URL");
  await s.page.goto(`${process.env.BUG_BASE_URL}/login`); await s.page.locator(tid("build-stamp")).waitFor(); await sleep(700);
  expect(!/bug/i.test(await s.page.locator("body").innerText()), "หน้าเว็บมีคำว่า bug");
  await showText(s, bugOutput);
  // Only a wrong value counts as a caught bug. A timeout or a script error makes this case fail.
  const { results } = JSON.parse(fs.readFileSync("/tmp/e2e-bug-a/results.json", "utf8"));
  const failed = results.filter((r) => !r.ok), broken = failed.filter((r) => r.kind !== "expectation" || /^รอเกิน/.test(r.actual));
  equal(broken.map((r) => `${r.id} ${r.actual}`), [], "ข้อที่ไม่ผ่านเพราะสคริปต์หรือหมดเวลา");
  const groups = new Set(failed.map((r) => r.id.split("-")[1]));
  expect(groups.size >= 3, `ไม่ผ่านจาก ${groups.size} กลุ่มกติกา`);
  return `ไม่ผ่าน ${failed.length} ข้อ จาก ${groups.size} กลุ่มกติกา`;
});
tc("TC-ML-1", "แบ่งข้อมูลเทรนถูกจำนวนและไม่ซ้ำชุดลับ", {
  refs: ["FR-14", "NFR-07"], pre: "มี Dataset ที่ DATASET_DIR และ manifest.csv ของชุดลับ", steps: "รัน test_status_rules.py และ make_split.py --check กับ Dataset จริง",
  expected: "unit test ผ่าน · train 1,547 · validation 486 · ซ้ำชุดลับ 0",
}, async (s) => {
  const out = await terminal(s, "python3 ai/common/test_status_rules.py 2>&1 | tail -3; python3 ai/train/make_split.py --check --dataset $DATASET_DIR --hidden-manifest $HIDDEN_MANIFEST", APP);
  expect(/Ran \d+ tests/.test(out) && /^OK$/m.test(out) && /train=1547 val=486 .*K6_hidden=0 K6_test=0/.test(out) && /OK \(check only/.test(out), `ผลไม่ครบ: ${out.slice(-200)}`);
});
tc("TC-SRV-1", "NGINX ของแบบที่ 3 มี 8 upstream บน 2 GPU", {
  refs: ["FR-15", "NFR-03"], pre: "ไฟล์ ai/serve/nginx.conf", steps: "อ่าน least_conn · upstream · log_format ของไฟล์ที่ใช้จริง",
  expected: "least_conn · 8101–8104 และ 8201–8204 ที่ 127.0.0.1 · log_format ลงท้ายด้วยป้ายเครื่อง",
}, async (s) => {
  const out = await terminal(s, "grep -nE 'least_conn|server 127|log_format|proxy_next_upstream' ai/serve/nginx.conf", APP);
  const ports = [...out.matchAll(/server 127\.0\.0\.1:(\d+)/g)].map((m) => m[1]);
  equal(ports, ["8101", "8102", "8103", "8104", "8201", "8202", "8203", "8204"], "พอร์ต");
  expect(/least_conn;/.test(out) && /hw-24a-l278mu/.test(out), "ขาด least_conn หรือป้ายเครื่อง");
});
