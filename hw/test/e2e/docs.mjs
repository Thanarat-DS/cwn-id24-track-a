/**
 * Writes TEST-PLAN.md and TEST-REPORT.md from the same case list that Playwright runs,
 * so the plan, the script and the report cannot drift apart.
 *   node docs.mjs plan     → ../TEST-PLAN.md
 *   node docs.mjs report   → ../TEST-REPORT.md (from ../evidence/results.json and ../evidence/rounds.json)
 *   node docs.mjs bughunt  → ../BUG-HUNT.md (from ../evidence/bughunt/results.json and findings.json)
 *   node docs.mjs check    → every FR and BR has a case, every minimum case exists
 */
import fs from "node:fs";
import path from "node:path";
import { allCases } from "./lib.mjs";
import "./cases.mjs";
import { track } from "./track.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const testDir = path.join(here, "..");
const cases = allCases();
const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");
const covering = (ref) => cases.filter((c) => c.refs.includes(ref)).map((c) => c.id);

function check() {
  const problems = [];
  for (const [id] of [...track.fr, ...track.br]) if (!covering(id).length) problems.push(`${id} ไม่มี Test Case`);
  for (const id of track.minimum) if (!cases.some((c) => c.id === id)) problems.push(`ขาด Test Case ขั้นต่ำ ${id}`);
  const known = new Set([...track.fr, ...track.br, ...track.nfr].map(([id]) => id));
  for (const c of cases) for (const r of c.refs) if (!known.has(r)) problems.push(`${c.id} อ้าง ${r} ที่ไม่มีในข้อกำหนด`);
  return problems;
}

function plan() {
  const groups = track.groups.map(([title, re]) => {
    const list = cases.filter((c) => re.test(c.id));
    return `### ${title}\n\n${table(["รหัส", "ชื่อ", "เงื่อนไขก่อนทดสอบ", "ขั้นตอน", "ผลที่คาด", "ครอบคลุม"],
      list.map((c) => [c.id, c.title, c.pre, c.steps, c.expected, c.refs.join(" ")]))}`;
  });
  const grouped = cases.filter((c) => track.groups.some(([, re]) => re.test(c.id))).length;
  if (grouped !== cases.length) throw new Error(`${cases.length - grouped} cases are in no group`);
  const trace = (list) => table(["รหัส", "เรื่อง", "Test Case"], list.map(([id, name, other]) => [id, name, [covering(id).join(" "), other].filter(Boolean).join(" · ")]));
  return `# Test Plan · ${track.name}

${track.intro}

มี **${cases.length} Test Case** ครอบคลุม FR ${track.fr.length} ข้อ และ BR ${track.br.length} ข้อครบ รวม Test Case ขั้นต่ำของโจทย์ทั้ง ${track.minimum.length} ข้อ ทุกข้อรันอัตโนมัติด้วย Playwright จาก [\`e2e/cases.mjs\`](e2e/cases.mjs) ซึ่งเป็นแหล่งเดียวกับตารางในไฟล์นี้

${track.planHead}

## Exit Criteria

${table(["ข้อ", "เงื่อนไข", "ค่าที่ต้องได้"], track.exit(cases.length))}

ถ้าข้อ 1–4 ไม่ผ่านแม้ข้อเดียว ยังไม่ส่งมอบ

## Test Case

${groups.join("\n\n")}

## ตารางตรวจย้อน (Traceability)

### Functional Requirements

${trace(track.fr)}

### Business Rules

${trace(track.br)}

### Non-functional Requirements

${trace(track.nfr)}

${track.planTail}
`;
}

function report() {
  const res = JSON.parse(fs.readFileSync(path.join(testDir, "evidence/results.json"), "utf8"));
  const roundsFile = path.join(testDir, "evidence/rounds.json");
  const rounds = fs.existsSync(roundsFile) ? JSON.parse(fs.readFileSync(roundsFile, "utf8")) : { rounds: [], defects: [] };
  const byId = new Map(res.results.map((r) => [r.id, r]));
  const missing = cases.filter((c) => !byId.has(c.id)).map((c) => c.id);
  if (missing.length) throw new Error(`no result for ${missing}`);
  const size = res.results.reduce((n, r) => n + (r.gifBytes || 0), 0) / 1048576;
  const failed = res.results.filter((r) => !r.ok);
  const bkk = (iso) => new Date(iso).toLocaleString("sv-SE", { timeZone: "Asia/Bangkok" });
  return `# Test Report · ${track.name}

**ผลรอบสุดท้าย: ผ่าน ${res.passed} จาก ${res.total} ข้อ**${failed.length ? ` · ไม่ผ่าน ${failed.map((r) => r.id).join(" ")}` : " · ผ่านทุกข้อ"}

${table(["รายการ", "ค่า"], [
    ["เวลารัน", `${bkk(res.started_utc)} ถึง ${bkk(res.finished_utc)} (Asia/Bangkok)`],
    ["เว็บที่ทดสอบ", `\`${res.base_url}\` โหมดจำลอง · \`BUG_MODE=0\``],
    ["เบราว์เซอร์", res.browser],
    ["GIF", `${res.results.filter((r) => r.gif).length} ไฟล์ ใน \`../evidence/gif/\` · รวม ${size.toFixed(1)} MB · ใหญ่สุด ${(Math.max(...res.results.map((r) => r.gifBytes || 0)) / 1048576).toFixed(2)} MB`],
    ["ผลดิบ", "[`evidence/results.json`](evidence/results.json)"],
    ["รันซ้ำ", "`cd hw/test/e2e && npm install && npx playwright install chromium && node run.mjs --gif`"],
  ])}

## ข้อที่ไม่ผ่านระหว่างทาง และสาเหตุ

${rounds.intro || ""}

${rounds.defects.length ? table(["พบเมื่อ", "Test Case", "อาการ", "จัดเป็น", "การแก้"], rounds.defects.map((d) => [d.round, d.tc, d.symptom, d.kind, d.fix])) : "ไม่มีข้อที่ไม่ผ่าน"}

${rounds.rounds.length ? `### จำนวนที่ผ่านแต่ละรอบ\n\n${table(["รอบ", "เวลา (Asia/Bangkok)", "ผ่าน", "หมายเหตุ"], rounds.rounds.map((r) => [r.name, r.time, r.passed, r.note]))}` : ""}

## ผลรายข้อ

${table(["รหัส", "ชื่อ", "ผลที่คาด", "ผลที่ได้", "ผล", "เวลา", "GIF"], cases.map((c) => {
    const r = byId.get(c.id);
    return [c.id, c.title, c.expected, r.actual === c.expected ? "ตรงตามที่คาด" : r.actual, r.ok ? "ผ่าน" : `**ไม่ผ่าน** (${r.cause || "ยังไม่จัดสาเหตุ"})`, `${(r.ms / 1000).toFixed(1)} วิ`, r.gif ? `[ดู](../evidence/gif/${r.gif})` : "ไม่มี"];
  }))}

${track.reportTail || ""}
`;
}

/** Every failed case must belong to a finding and every case named in a finding must really have failed. */
function bughunt() {
  const dir = path.join(testDir, "evidence/bughunt");
  const res = JSON.parse(fs.readFileSync(path.join(dir, "results.json"), "utf8"));
  const { caught, missed, notes } = JSON.parse(fs.readFileSync(path.join(dir, "findings.json"), "utf8"));
  const failed = res.results.filter((r) => !r.ok);
  const claimed = caught.flatMap((c) => c.tc);
  const wrong = [...failed.map((r) => r.id).filter((id) => !claimed.includes(id)), ...claimed.filter((id) => !failed.some((r) => r.id === id))];
  if (wrong.length || caught.length + missed.length !== 3) throw new Error(`findings.json does not match results.json: ${wrong}`);
  const actual = (id) => failed.find((r) => r.id === id).actual;
  const bkk = (iso) => new Date(iso).toLocaleString("sv-SE", { timeZone: "Asia/Bangkok" });
  return `# Bug Hunt · ${track.name}

**จับได้ ${caught.length} จาก 3 ข้อ** ด้วยชุดทดสอบเดิมโดยไม่ได้แก้ให้เข้ากับบั๊ก และยังไม่ได้เปิดดู \`../docs/BUGS-SECRET.md\`

${table(["รายการ", "ค่า"], [
    ["เว็บที่ทดสอบ", `\`${res.base_url}\` · \`BUG_MODE=1\` · โค้ดชุดเดียวกับรอบสุดท้ายใน [TEST-REPORT.md](TEST-REPORT.md)`],
    ["เวลารัน", `${bkk(res.started_utc)} ถึง ${bkk(res.finished_utc)} (Asia/Bangkok)`],
    ["ผล", `รัน ${res.total} ข้อ ผ่าน ${res.passed} ไม่ผ่าน ${failed.length}`],
    ["หลักฐาน", "[`evidence/bughunt/results.json`](evidence/bughunt/results.json) และภาพหน้าจอของข้อที่ไม่ผ่าน"],
  ])}

## ข้อที่จับได้

${table(["ข้อ", "กติกา", "Test Case ที่จับได้", "ค่าที่ต้องได้", "ค่าที่ได้จริง", "สรุปบั๊กจากอาการ"], caught.map((c, i) => [i + 1, c.rule, c.tc.map((id) => `[${id}](evidence/bughunt/${id}.png)`).join(" "), c.expected, c.tc.map(actual).join(" / "), c.symptom]))}

## ข้อที่จับไม่ได้

${missed.length ? table(["ข้อ", "สาเหตุ", "Test Case ที่ควรเพิ่ม"], missed.map((m, i) => [caught.length + i + 1, m.cause, m.add])) : "ไม่มี จับได้ครบ 3 ข้อ"}

## วิธีทดสอบ

${notes}
`;
}

const problems = check();
const what = process.argv[2] || "check";
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
if (what === "plan") fs.writeFileSync(path.join(testDir, "TEST-PLAN.md"), plan().replace(/\n{3,}/g, "\n\n"));
if (what === "report") fs.writeFileSync(path.join(testDir, "TEST-REPORT.md"), report().replace(/\n{3,}/g, "\n\n"));
if (what === "bughunt") fs.writeFileSync(path.join(testDir, "BUG-HUNT.md"), bughunt().replace(/\n{3,}/g, "\n\n"));
console.log(`${what}: ${cases.length} cases, FR ${track.fr.length}, BR ${track.br.length}, minimum ${track.minimum.length} → ครบ`);
