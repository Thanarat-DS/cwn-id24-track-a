// explainStatus (shown on /results) must agree with evaluateRoadCount (what the dispatcher stores).
// Run: node --test hw/test/rules-explain.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// rules.js is ESM inside a non-module package, so load its source as a module directly.
const src = fs.readFileSync(new URL("../app/web/lib/rules.js", import.meta.url), "utf8");
const rules = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));

const PID = 10;

const grid = (axes) =>
  Object.entries(axes).reduce((acc, [k, vals]) => acc.flatMap((o) => vals.map((v) => ({ ...o, [k]: v }))), [{}]);

const CASES = {
  1: () => grid({ car: [0, 5, 15, 16, 30, 31], bus: [0, 1, 6], truck: [0, 1, 7, 8], side: [319, 320, 640] }),
  2: () => grid({ label: ["pos", "neu", "neg", "q", "other"], conf_pct: [0, 49, 50, 79, 80, 100], text_len: [2, 3, 10] }),
  3: () => grid({ gross_c: [null, 0, 1000, 999999, 1000000], net_c: [null, 900], vat_c: [null, 99, 100, 101, 102], missing: [0, 1, 2, 4] }).map((o) => {
    const h = { invoice_no: "A", invoice_date: "B", seller: "C", client: "D" };
    Object.keys(h).slice(0, o.missing).forEach((k) => { h[k] = null; });
    return { ...o, ...h };
  }),
  4: () => grid({ side: [49, 50, 640], conf_pct: [0, 49, 50, 79, 80, 100], desc_len: [19, 20, 200, 201], category: ["Apparel", "Personal Care"] }),
  5: () => grid({ category: ["ORDER", "CANCEL", "REFUND", "PAYMENT", "INVOICE", "MADEUP"], conf_pct: [0, 59, 60, 74, 75, 100], reply_len: [19, 20], text_len: [4, 5] }),
  6: () => grid({ side: [99, 100, 640], p_pct: Array.from({ length: 101 }, (_, i) => i), cloud: [0, 60, 61] }).map((o) => ({ ...o, white_pixels: o.cloud, total_pixels: 100 })),
  7: () => grid({ P: [0, 1, 2, 15, 16], NH: [0, 1], NM: [0, 1, 2], NV: [0, 1, 2, 3] }),
  8: () => grid({ total: [null, 0, 1000, 499999, 500000], n_items: [0, 1, 3], ratio: [1, 0.99, 0.989, 1.02] }).map((o) => ({ ...o, sum_items: o.total == null ? 0 : Math.round(o.total * o.ratio) })),
  9: () => grid({ rbc: [0, 4, 5, 7, 8, 38], wbc: [0, 1, 2, 3], plt: [0, 3, 4] }),
  10: () => grid({ cola: [0, 1, 2, 3, 9, 20], fanta: [0, 2, 3, 10], sprite: [0, 3, 30] }),
};

function statusOf(reasons) {
  if (reasons.some((r) => r.level === "INVALID")) return "INVALID";
  if (reasons.some((r) => r.level === "ALERT")) return "ALERT";
  return reasons.length ? "WARN" : "OK";
}

test(`problem ${PID}: explainStatus agrees with evaluateRoadCount`, () => {
  const cases = CASES[PID]();
  assert.ok(cases.length > 20);
  for (const c of cases) {
    const side = c.side ?? 640;
    const expected = rules.evaluateRoadCount(c, side, false);
    const reasons = rules.explainStatus(c, side);
    assert.equal(statusOf(reasons), expected, JSON.stringify({ c, reasons }));
    for (const r of reasons) assert.match(r.rule, /^R[1-4]$/);
  }
});
