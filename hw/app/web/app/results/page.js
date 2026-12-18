"use client";
import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import AppShell from "../../components/AppShell.js";
import { explainStatus, computeOkRate, isReportRed, OK_RATE_RED_THRESHOLD } from "../../lib/rules.js";

const PID = 10;

const n = (v) => Number(v ?? 0) || 0;
const pct = (a, b) => (b > 0 ? `${Math.round((a * 100) / b)}%` : "—");
const usd = (c) => (c == null ? "—" : `$${(Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const num = (v) => (v == null ? "—" : Number(v).toLocaleString("en-US"));
const orDash = (v) => (v == null || String(v).trim() === "" ? "—" : String(v));

// Per-problem view: what the model answered, how to group it, and the R1–R4 names from the spec.
const CONFIG = {
  1: {
    sub: "ข้อ 1 · Track A · ภาพ", title: "ผลการตรวจนับจราจร",
    rules: { R1: "ความหนาแน่น", R2: "สัดส่วนรถใหญ่", R3: "รถบรรทุกกีดขวาง", R4: "ภาพเล็กเกิน" },
    cats: ["car", "bus", "truck"],
    counts: (a) => ({ car: n(a.car), bus: n(a.bus), truck: n(a.truck) }),
    distTitle: "รถที่ตรวจพบ",
    fields: (a) => {
      const T = n(a.car) + n(a.bus) + n(a.truck), H = n(a.bus) + n(a.truck);
      return [["car", n(a.car)], ["bus", n(a.bus)], ["truck", n(a.truck)], ["รวม T", T], ["รถใหญ่ H/T", pct(H, T)]];
    },
  },
  2: {
    sub: "ข้อ 2 · Track B · ข้อความ", title: "ผลการวิเคราะห์อารมณ์ลูกค้า",
    rules: { R1: "ข้อความเชิงลบ", R2: "คำถาม", R3: "ไม่มั่นใจ", R4: "ใช้ไม่ได้" },
    cats: ["pos", "neu", "neg", "q"],
    catOf: (a) => a.label,
    distTitle: "ป้ายอารมณ์",
    fields: (a) => [["label", orDash(a.label)], ["conf", `${n(a.conf_pct)}%`], ["ความยาว L", n(a.text_len)]],
  },
  3: {
    sub: "ข้อ 3 · Track B · ภาพ", title: "ผลการอ่านใบแจ้งหนี้",
    rules: { R1: "ยอดไม่ลงตัว", R2: "ยอดสูง", R3: "หัวใบไม่ครบ", R4: "อ่านยอดรวมไม่ได้" },
    group: (a) => {
      const M = ["invoice_no", "invoice_date", "seller", "client"].filter((k) => a[k] == null).length;
      return M === 0 ? "หัวใบครบ" : M === 1 ? "ขาด 1 ช่อง" : "ขาด ≥ 2 ช่อง";
    },
    groups: ["หัวใบครบ", "ขาด 1 ช่อง", "ขาด ≥ 2 ช่อง"],
    distTitle: "ความครบของหัวใบ",
    fields: (a) => {
      const D = a.net_c != null && a.vat_c != null && a.gross_c != null ? Math.abs(n(a.net_c) + n(a.vat_c) - n(a.gross_c)) : null;
      return [
        ["invoice_no", orDash(a.invoice_no)], ["date", orDash(a.invoice_date)], ["seller", orDash(a.seller)], ["client", orDash(a.client)],
        ["net", usd(a.net_c)], ["vat", usd(a.vat_c)], ["gross", usd(a.gross_c)], ["ส่วนต่าง D", D == null ? "—" : `${D} เซนต์`], ["conf", `${n(a.conf_pct)}%`],
      ];
    },
  },
  4: {
    sub: "ข้อ 4 · Track B · ภาพ", title: "ผลการจำแนกสินค้า",
    rules: { R1: "ความมั่นใจของหมวด", R2: "ความยาวคำบรรยาย", R3: "หมวดต้องตรวจฉลาก", R4: "ภาพเล็กเกิน" },
    cats: ["Apparel", "Accessories", "Footwear", "Personal Care"],
    catOf: (a) => a.category,
    distTitle: "หมวดหมู่สินค้า",
    fields: (a) => [["category", orDash(a.category)], ["gender", orDash(a.gender)], ["colour", orDash(a.colour)], ["conf", `${n(a.conf_pct)}%`], ["ความยาวคำบรรยาย", n(a.desc_len)]],
    gen: (a) => a.description,
    genLabel: "คำบรรยายสินค้า",
  },
  5: {
    sub: "ข้อ 5 · Track B · ข้อความ", title: "ผลการคัดแยกเรื่องลูกค้า",
    rules: { R1: "เรื่องเงิน", R2: "ไม่มั่นใจ", R3: "คำตอบร่างสั้น", R4: "ใช้ไม่ได้" },
    cats: ["ACCOUNT", "CANCEL", "CONTACT", "DELIVERY", "FEEDBACK", "INVOICE", "ORDER", "PAYMENT", "REFUND", "SHIPPING", "SUBSCRIPTION"],
    catOf: (a) => a.category,
    distTop: 6,
    distTitle: "หมวดเรื่อง",
    fields: (a) => [["category", orDash(a.category)], ["intent", orDash(a.intent)], ["conf", `${n(a.conf_pct)}%`], ["ความยาวคำตอบร่าง", n(a.reply_len)], ["ความยาวข้อความ L", n(a.text_len)]],
    gen: (a) => a.reply,
    genLabel: "คำตอบร่าง",
  },
  6: {
    sub: "ข้อ 6 · Track B · ภาพ", title: "ผลการประเมินความเสียหาย",
    rules: { R1: "ระดับความเสียหาย", R2: "ผลก้ำกึ่ง", R3: "เมฆบัง", R4: "ภาพเล็กเกิน" },
    cats: ["damaged", "undamaged"],
    catOf: (a) => a.label,
    distTitle: "ผลประเมินอาคาร",
    fields: (a) => {
      const out = [["label", orDash(a.label)], ["p_pct (โอกาสเสียหาย)", `${n(a.p_pct)}%`], ["ความยาวสรุป", n(a.summary_len)]];
      if (n(a.total_pixels) > 0) out.push(["เมฆ W/P", pct(n(a.white_pixels), n(a.total_pixels))]);
      return out;
    },
    gen: (a) => a.summary_th,
    genLabel: "สรุปภาษาไทย",
  },
  7: {
    sub: "ข้อ 7 · Track A · ภาพ", title: "ผลการตรวจอุปกรณ์ความปลอดภัย",
    rules: { R1: "หมวกนิรภัย", R2: "หน้ากาก", R3: "เสื้อสะท้อนแสง", R4: "จำนวนคน" },
    cats: ["NH", "NM", "NV"],
    counts: (a) => ({ NH: n(a.NH), NM: n(a.NM), NV: n(a.NV) }),
    distTitle: "การฝ่าฝืน (NH หมวก · NM หน้ากาก · NV เสื้อ)",
    fields: (a) => [["คน P", n(a.P)], ["ไม่สวมหมวก NH", n(a.NH)], ["ไม่สวมหน้ากาก NM", n(a.NM)], ["ไม่สวมเสื้อ NV", n(a.NV)], ["NV/P", pct(n(a.NV), n(a.P))]],
  },
  8: {
    sub: "ข้อ 8 · Track B · ภาพ", title: "ผลการอ่านใบเสร็จ",
    rules: { R1: "เกินวงเงินต่อใบ", R2: "รายการไม่ตรงยอดรวม", R3: "ไม่มีรายการ", R4: "อ่านยอดรวมไม่ได้" },
    group: (a) => (n(a.n_items) === 0 ? "ไม่มีรายการ" : Math.abs(n(a.sum_items) - n(a.total)) * 100 > n(a.total) ? "ต่างเกิน 1%" : "ยอดตรง"),
    groups: ["ยอดตรง", "ต่างเกิน 1%", "ไม่มีรายการ"],
    distTitle: "รายการเทียบยอดรวม",
    fields: (a) => [["total T", num(a.total)], ["จำนวนรายการ I", n(a.n_items)], ["ผลรวมรายการ S", num(a.sum_items)], ["|S − T|", a.total ? pct(Math.abs(n(a.sum_items) - n(a.total)), n(a.total)) : "—"], ["conf", `${n(a.conf_pct)}%`]],
  },
  9: {
    sub: "ข้อ 9 · Track A · ภาพ", title: "ผลการนับเซลล์เม็ดเลือด",
    rules: { R1: "เม็ดเลือดขาวมาก", R2: "เกล็ดเลือดจับกลุ่ม", R3: "เม็ดเลือดแดงน้อย", R4: "ภาพใช้ไม่ได้" },
    cats: ["rbc", "wbc", "plt"],
    counts: (a) => ({ rbc: n(a.rbc), wbc: n(a.wbc), plt: n(a.plt) }),
    distTitle: "เซลล์ที่ตรวจพบ",
    fields: (a) => [["rbc", n(a.rbc)], ["wbc", n(a.wbc)], ["plt", n(a.plt)], ["รวม T", n(a.rbc) + n(a.wbc) + n(a.plt)]],
  },
  10: {
    sub: "ข้อ 10 · Track A · ภาพ", title: "ผลการตรวจสต็อกตู้แช่",
    rules: { R1: "สต็อกรวม", R2: "ยี่ห้อหมด", R3: "ยี่ห้อใกล้หมด", R4: "ภาพใช้ไม่ได้" },
    cats: ["cola", "fanta", "sprite"],
    counts: (a) => ({ cola: n(a.cola), fanta: n(a.fanta), sprite: n(a.sprite) }),
    distTitle: "ขวดที่ตรวจพบ",
    fields: (a) => {
      const c = { cola: n(a.cola), fanta: n(a.fanta), sprite: n(a.sprite) };
      const low = Object.entries(c).sort((x, y) => x[1] - y[1])[0];
      return [["cola", c.cola], ["fanta", c.fanta], ["sprite", c.sprite], ["รวม T", c.cola + c.fanta + c.sprite], ["น้อยสุด N", `${low[0]} ${low[1]}`]];
    },
  },
};
const CFG = CONFIG[PID];
const RULE_KEYS = ["R1", "R2", "R3", "R4"];
const LEVEL_COLOR = { WARN: "var(--warn)", ALERT: "var(--red)", INVALID: "var(--muted)" };
const BOX_COLORS = {
  car: "#111111", bus: "#c98a12", truck: "#ee3b3b",
  RBC: "#ee3b3b", WBC: "#111111", Platelets: "#c98a12", rbc: "#ee3b3b", wbc: "#111111", plt: "#c98a12",
  person: "#111111", Person: "#111111", no_hardhat: "#ee3b3b", "NO-Hardhat": "#ee3b3b", no_mask: "#c98a12", "NO-Mask": "#c98a12", no_vest: "#ee3b3b", "NO-Safety Vest": "#ee3b3b",
  cola: "#ee3b3b", fanta: "#c98a12", sprite: "#111111",
};

function viewOf(it) {
  const a = it.answer_json || {};
  const shortSide = Math.min(it.width || 640, it.height || 640); // same input the dispatcher gives evaluateRoadCount
  return {
    a,
    counts: CFG.counts ? CFG.counts(a) : null,
    cat: CFG.catOf ? CFG.catOf(a) : CFG.group ? CFG.group(a) : null,
    fields: CFG.fields(a),
    gen: CFG.gen ? CFG.gen(a) : null,
    reasons: it.answer_json ? explainStatus(a, shortSide) : [],
  };
}

function AnnotatedImage({ item, maxWidth = 52, showLabels = false }) {
  const w = item.width || 640;
  const h = item.height || 640;
  const boxes = item.raw_json?.boxes || [];
  const confThr = item.raw_json?.conf_threshold ?? 0.25;
  const visibleBoxes = boxes.filter((b) => (b.conf ?? 1) >= confThr);

  if (!item.has_image) {
    return <span style={{ color: "var(--muted)", fontSize: 11 }}>TXT</span>;
  }

  return (
    <div style={{ position: "relative", display: "inline-block", width: maxWidth, maxWidth: "100%", lineHeight: 0 }}>
      <img src={`/api/results/${item.id}/image`} alt={item.item_name} style={{ width: "100%", height: "auto", display: "block" }} />
      {visibleBoxes.length > 0 && (
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
          {visibleBoxes.map((b, idx) => {
            const [x1, y1, x2, y2] = b.xyxy || [0, 0, 0, 0];
            const color = BOX_COLORS[b.cls] || "#ee3b3b";
            return (
              <g key={idx}>
                <rect x={x1} y={y1} width={Math.max(1, x2 - x1)} height={Math.max(1, y2 - y1)} fill="none" stroke={color} strokeWidth={showLabels ? 3 : 6} />
                {showLabels && (
                  <>
                    <rect x={x1} y={Math.max(0, y1 - 18)} width={Math.min(w - x1, 90)} height={18} fill={color} fillOpacity="0.9" />
                    <text x={x1 + 4} y={Math.max(13, y1 - 4)} fill="#fff" fontSize="12" fontWeight="600" fontFamily="Inter, sans-serif">
                      {b.cls} {b.conf != null ? b.conf.toFixed(2) : ""}
                    </text>
                  </>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

function SemiGauge({ value, red }) {
  const pctNum = value === "NA" ? 0 : Number(value);
  const cx = 120, cy = 120, R = 96;
  const arc = (r) => `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const ticks = [];
  for (let i = 0; i <= 60; i++) {
    const a = Math.PI * (1 - i / 60);
    const c = Math.cos(a), s = Math.sin(a);
    ticks.push(
      <line key={i} x1={cx + c * 112} y1={cy - s * 112} x2={cx + c * (i % 5 ? 106 : 102)} y2={cy - s * (i % 5 ? 106 : 102)} stroke={i % 5 ? "#c8c8c4" : "#888"} strokeWidth="1" />
    );
  }
  return (
    <div style={{ flex: 1, position: "relative" }}>
      <svg className="gauge" viewBox="0 0 240 130">
        {ticks}
        <path d={arc(R - 12)} fill="none" stroke="var(--grey)" strokeWidth="22" />
        <path className="arc" d={arc(R - 12)} fill="none" stroke={red ? "var(--red)" : "var(--ink)"} strokeWidth="22" pathLength="100" strokeDasharray={`${pctNum} 100`} />
      </svg>
      <div className="g-val" style={{ color: red ? "var(--red)" : undefined }}>
        <b>{value}</b>
        {value !== "NA" && <span>%</span>}
      </div>
    </div>
  );
}

function LollipopChart({ counts }) {
  const keys = Object.keys(counts);
  const vals = keys.map((k) => counts[k] || 0);
  const max = Math.max(...vals, 1);
  const total = vals.reduce((a, b) => a + b, 0);
  const avg = keys.length ? total / keys.length : 0;
  const topIdx = vals.indexOf(Math.max(...vals));
  const topKey = keys[topIdx] || "—";
  const W = 400, H = 170, base = 140;
  const h = (v) => (v / max) * 100;
  const gap = W / Math.max(keys.length, 1);

  return (
    <svg className="lolli" viewBox="0 0 400 170" preserveAspectRatio="none">
      <line x1="0" y1={base - h(avg)} x2={W} y2={base - h(avg)} stroke="#999" strokeDasharray="3 4" strokeWidth="1" />
      <rect x="0" y={base - h(avg) - 9} width="64" height="18" rx="4" fill="#111" />
      <text x="32" y={base - h(avg) + 4} fontSize="10" fill="#fff" textAnchor="middle" fontFamily="Inter">
        เฉลี่ย {avg.toFixed(1)}
      </text>
      {keys.map((k, i) => {
        const x = gap * i + gap / 2;
        const isTop = k === topKey && vals[i] > 0;
        const y = base - h(vals[i]);
        return (
          <g key={k}>
            <line x1={x} y1={y} x2={x} y2={base} stroke={isTop ? "var(--red)" : "#555"} strokeWidth={isTop ? 2 : 1.4} />
            {isTop ? (
              <g>
                <circle cx={x} cy={y} r="9" fill="var(--red)" />
                <text x={x} y={y + 3.5} fontSize="9.5" fill="#fff" textAnchor="middle" fontFamily="Inter" fontWeight="600">
                  {vals[i]}
                </text>
              </g>
            ) : (
              <circle cx={x} cy={y} r="3.5" fill="#555" />
            )}
            <text x={x} y={H - 16} fontSize="10" fill="#8c8c8c" textAnchor="middle" fontFamily="Inter">
              {k}
            </text>
            <text x={x} y={H - 3} fontSize="10" fill="#111" textAnchor="middle" fontFamily="Inter">
              {vals[i]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Fields({ fields }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 12.5 }}>
      {fields.map(([k, v]) => (
        <span key={k}>
          <span style={{ color: "var(--muted)" }}>{k}</span> <b style={{ fontWeight: 500 }}>{v}</b>
        </span>
      ))}
    </div>
  );
}

function Reasons({ reasons }) {
  if (!reasons.length) return <span style={{ color: "var(--muted)", fontSize: 12 }}>ไม่ติดกฎ</span>;
  return (
    <div style={{ display: "grid", gap: 3 }}>
      {reasons.map((r, i) => (
        <span key={i} data-testid="reason" style={{ fontSize: 12, color: LEVEL_COLOR[r.level] }}>
          <b style={{ fontWeight: 600 }}>{r.rule}</b> {CFG.rules[r.rule]} · {r.text}
        </span>
      ))}
    </div>
  );
}

const clip = (s, max) => {
  const chars = Array.from(String(s || ""));
  return chars.length > max ? chars.slice(0, max).join("") + "…" : chars.join("");
};


const PORTRAIT_PIDS = new Set([3, 4, 8]);
const LEGEND_BY_PID = {
  1: [["car", "#111111"], ["bus", "#c98a12"], ["truck", "#ee3b3b"]],
  7: [["person", "#111111"], ["NO-Hardhat", "#ee3b3b"], ["NO-Mask", "#c98a12"], ["NO-Vest", "#ee3b3b"]],
  9: [["RBC", "#ee3b3b"], ["WBC", "#111111"], ["Platelets", "#c98a12"]],
  10: [["cola", "#ee3b3b"], ["fanta", "#c98a12"], ["sprite", "#111111"]],
};

function CardInsights({ it }) {
  const a = it.answer_json || {};
  const [copied, setCopied] = useState(false);

  // Archetype 1: Track A Object Counting (1, 7, 9, 10)
  if (PID === 1) {
    const c = n(a.car), b = n(a.bus), t = n(a.truck), tot = c + b + t;
    return (
      <div className="m-strip">
        <div className="m-cell"><b>{c}</b><span>Car</span></div>
        <div className="m-cell"><b>{b}</b><span>Bus</span></div>
        <div className={`m-cell ${t >= 8 ? "warn" : ""}`}><b>{t}</b><span>Truck</span></div>
        <div className={`m-cell ${tot >= 30 ? "warn" : ""}`}><b>{tot}</b><span>รวม</span></div>
      </div>
    );
  }
  if (PID === 7) {
    const P = n(a.P), NH = n(a.NH), NM = n(a.NM), NV = n(a.NV);
    return (
      <div className="m-strip">
        <div className="m-cell"><b>{P}</b><span>คน</span></div>
        <div className={`m-cell ${NH > 0 ? "warn" : ""}`}><b>{NH}</b><span>ไม่สวมหมวก</span></div>
        <div className={`m-cell ${NM > 0 ? "warn" : ""}`}><b>{NM}</b><span>ไม่สวมหน้ากาก</span></div>
        <div className={`m-cell ${NV > 0 ? "warn" : ""}`}><b>{NV}</b><span>ไม่สวมเสื้อ</span></div>
      </div>
    );
  }
  if (PID === 9) {
    const r = n(a.rbc), w = n(a.wbc), pl = n(a.plt);
    return (
      <div className="m-strip">
        <div className={`m-cell ${r < 5 ? "warn" : ""}`}><b>{r}</b><span>RBC</span></div>
        <div className={`m-cell ${w >= 5 ? "warn" : ""}`}><b>{w}</b><span>WBC</span></div>
        <div className={`m-cell ${pl >= 5 ? "warn" : ""}`}><b>{pl}</b><span>Platelets</span></div>
      </div>
    );
  }
  if (PID === 10) {
    const co = n(a.cola), fa = n(a.fanta), sp = n(a.sprite);
    return (
      <div className="m-strip">
        <div className={`m-cell ${co <= 2 ? "warn" : ""}`}><b>{co}</b><span>Cola</span></div>
        <div className={`m-cell ${fa <= 2 ? "warn" : ""}`}><b>{fa}</b><span>Fanta</span></div>
        <div className={`m-cell ${sp <= 2 ? "warn" : ""}`}><b>{sp}</b><span>Sprite</span></div>
      </div>
    );
  }

  // Archetype 2: Financial Documents (3 InvoiceFlow, 8 ReceiptRush)
  if (PID === 3) {
    const D = a.net_c != null && a.vat_c != null && a.gross_c != null ? Math.abs(n(a.net_c) + n(a.vat_c) - n(a.gross_c)) : null;
    const headers = [
      ["เลขที่", a.invoice_no],
      ["วันที่", a.invoice_date],
      ["ผู้ขาย", a.seller],
      ["ลูกค้า", a.client],
    ];
    return (
      <div style={{ display: "grid", gap: 8 }}>
        <div className="eq-box">
          <div className="eq-row">
            <span>{usd(a.net_c)} + {usd(a.vat_c)}</span>
            <b>= {usd(a.gross_c)}</b>
          </div>
          <div className="eq-row" style={{ fontSize: 11 }}>
            <span>ส่วนต่าง D</span>
            <span className={D === 0 ? "eq-ok" : "eq-bad"}>
              {D == null ? "อ่านยอดไม่ได้" : D === 0 ? "✓ ตรงยอด" : `ต่าง ${D} เซนต์`}
            </span>
          </div>
        </div>
        <div className="chk-row">
          {headers.map(([lbl, val]) => (
            <span key={lbl} className={`chk ${val ? "" : "miss"}`}>
              {val ? "✓" : "✗"} {lbl}{val ? `: ${clip(val, 14)}` : ""}
            </span>
          ))}
        </div>
      </div>
    );
  }
  if (PID === 8) {
    const ni = n(a.n_items ?? a.items_count);
    const si = n(a.sum_items ?? a.items_sum);
    const tot = n(a.total);
    const diffOk = tot > 0 && Math.abs(si - tot) * 100 <= tot;
    return (
      <div className="eq-box">
        <div className="eq-row">
          <span>ยอดใบเสร็จ (T)</span>
          <b>{num(a.total)}</b>
        </div>
        <div className="eq-row">
          <span>รวม {ni} รายการ (S)</span>
          <span className={diffOk ? "eq-ok" : "eq-bad"}>{num(si)} ({diffOk ? "✓ ตรง" : "ต่าง >1%"})</span>
        </div>
      </div>
    );
  }

  // Archetype 3: Visual Classification + AI Text (4 ShopSnap, 6 StormEye)
  if (PID === 4) {
    const conf = n(a.conf_pct);
    return (
      <div style={{ display: "grid", gap: 8 }}>
        <div className="tag-row">
          <span className="tag-pill dark">{orDash(a.category)}</span>
          <span className="tag-pill">{orDash(a.gender)}</span>
          <span className="tag-pill">{orDash(a.colour)}</span>
        </div>
        <div className="meter-wrap">
          <div className="meter-head"><span>ความมั่นใจ</span><b>{conf}%</b></div>
          <div className="meter-track"><i className={conf < 80 ? "red" : ""} style={{ width: `${Math.min(100, conf)}%` }} /></div>
        </div>
        {a.description && <div className="gen-box">{clip(a.description, 120)}</div>}
      </div>
    );
  }
  if (PID === 6) {
    const p = n(a.p_pct);
    const isDmg = String(a.label || "").toLowerCase() === "damaged" || String(a.label || "").toLowerCase() === "damage";
    const cloud = n(a.total_pixels) > 0 ? Math.round((n(a.white_pixels) * 100) / n(a.total_pixels)) : 0;
    return (
      <div style={{ display: "grid", gap: 8 }}>
        <div className="tag-row">
          <span className={`tag-pill ${isDmg ? "red" : "dark"}`}>{isDmg ? "DAMAGED" : "UNDAMAGED"}</span>
          {n(a.total_pixels) > 0 && <span className="tag-pill">เมฆ {cloud}%</span>}
        </div>
        <div className="meter-wrap">
          <div className="meter-head"><span>โอกาสเสียหาย (p)</span><b>{p}%</b></div>
          <div className="meter-track"><i className={p >= 50 ? "red" : ""} style={{ width: `${Math.min(100, p)}%` }} /></div>
        </div>
        {(a.summary_th || a.summary) && <div className="gen-box">{clip(a.summary_th || a.summary, 120)}</div>}
      </div>
    );
  }

  // Archetype 4: Text NLP (2 VoC, 5 SupportTriage)
  if (PID === 2) {
    const conf = n(a.conf_pct);
    return (
      <div style={{ display: "grid", gap: 8 }}>
        <div className="tag-row">
          <span className={`tag-pill ${a.label === "neg" ? "red" : "dark"}`}>{orDash(a.label)}</span>
          <span className="tag-pill">conf {conf}%</span>
        </div>
        <div className="meter-wrap">
          <div className="meter-track"><i className={conf < 70 ? "red" : ""} style={{ width: `${Math.min(100, conf)}%` }} /></div>
        </div>
      </div>
    );
  }
  const conf = n(a.conf_pct);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div className="tag-row">
        <span className="tag-pill dark">{orDash(a.category)}</span>
        {a.intent && <span className="tag-pill">{a.intent}</span>}
        <span className="tag-pill">{conf}%</span>
      </div>
      {a.reply && (
        <div className="gen-box" style={{ display: "grid", gap: 6 }}>
          <div>{clip(a.reply, 140)}</div>
          <div>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: "3px 10px", fontSize: 11 }}
              onClick={() => {
                navigator.clipboard?.writeText(a.reply);
                setCopied(true);
                setTimeout(() => setCopied(false), 1400);
              }}
            >
              {copied ? "✓ คัดลอกแล้ว" : "คัดลอกคำตอบ"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ResultsPage() {
  const [items, setItems] = useState([]);
  const [user, setUser] = useState(null);
  const [fStatus, setFStatus] = useState("all");
  const [fCat, setFCat] = useState("all");
  const [fRule, setFRule] = useState("all");
  const [q, setQ] = useState("");
  const [view, setView] = useState(PID === 2 || PID === 5 ? "table" : "cards");
  const [detailItem, setDetailItem] = useState(null);
  const quickRef = useRef(null);
  const [quickSending, setQuickSending] = useState(false);

  async function clearAll() {
    await fetch("/api/results", { method: "DELETE" });
    load();
  }

  async function onQuickUpload(fileList) {
    const arr = Array.from(fileList || []);
    if (!arr.length) return;
    setQuickSending(true);
    try {
      const fd = new FormData();
      fd.append("urgent", "false");
      for (const f of arr) fd.append("files", f);
      await fetch("/api/batches", { method: "POST", body: fd });
      load();
    } finally {
      setQuickSending(false);
      if (quickRef.current) quickRef.current.value = "";
    }
  }
  const [modalItem, setModalItem] = useState(null);
  const [ovStatus, setOvStatus] = useState("OK");
  const [ovReason, setOvReason] = useState("");
  const [ovError, setOvError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/results", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    setItems(data.items || []);
    setUser(data.user || null);
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, 900);
    return () => clearInterval(id);
  }, [load]);

  const enriched = useMemo(() => items.map((it) => ({ ...it, _v: viewOf(it) })), [items]);
  const doneItems = enriched.filter((x) => !["PENDING", "PROCESSING", "QUEUED"].includes(x.status));
  const byStatus = (s) => enriched.filter((x) => x.status === s).length;
  const okRate = computeOkRate(byStatus("OK"), byStatus("WARN"), byStatus("ALERT"));
  const okRed = isReportRed(okRate);
  const urgentCount = enriched.filter((x) => x.urgent).length;

  const dist = useMemo(() => {
    const keys = CFG.cats || CFG.groups;
    const map = Object.fromEntries(keys.map((c) => [c, 0]));
    for (const it of doneItems) {
      if (!it.answer_json) continue;
      if (it._v.counts) for (const [k, v] of Object.entries(it._v.counts)) map[k] += v;
      else if (it._v.cat in map) map[it._v.cat] += 1;
    }
    if (!CFG.distTop) return map;
    const sorted = Object.entries(map).sort((x, y) => y[1] - x[1]);
    const top = Object.fromEntries(sorted.slice(0, CFG.distTop));
    top["อื่น ๆ"] = sorted.slice(CFG.distTop).reduce((s, [, v]) => s + v, 0);
    return top;
  }, [doneItems]);
  const topCat = Object.entries(dist).sort((a, b) => b[1] - a[1])[0]?.[0] || "—";

  const ruleHits = useMemo(() => {
    const m = { R1: 0, R2: 0, R3: 0, R4: 0 };
    for (const it of doneItems) for (const r of new Set(it._v.reasons.map((x) => x.rule))) m[r] += 1;
    return m;
  }, [doneItems]);

  const statusRows = [
    ["OK", "ปกติ", "var(--ink)"],
    ["WARN", "ต้องดู", "#c98a12"],
    ["ALERT", "จัดการทันที", "var(--red)"],
    ["INVALID", "ไม่ผ่านเงื่อนไข", "var(--muted)"],
    ["PENDING", "กำลังประมวลผล", "var(--red)"],
  ];

  const chipKeys = CFG.cats || CFG.groups;
  const filtered = enriched.filter((it) => {
    if (fStatus !== "all") {
      if (fStatus === "PENDING") {
        if (!["PENDING", "PROCESSING", "QUEUED"].includes(it.status)) return false;
      } else if (fStatus === "INVALID") {
        if (!["INVALID", "ERROR"].includes(it.status)) return false;
      } else if (it.status !== fStatus) return false;
    }
    if (fCat !== "all") {
      if (it._v.counts ? !(it._v.counts[fCat] > 0) : it._v.cat !== fCat) return false;
    }
    if (fRule !== "all" && !it._v.reasons.some((r) => r.rule === fRule)) return false;
    const needle = q.trim().toLowerCase();
    if (needle && ![it.item_name, it.input_text].some((s) => String(s || "").toLowerCase().includes(needle))) return false;
    return true;
  });

  function openOverride(item) {
    setModalItem(item);
    setOvStatus(item.status === "OK" ? "WARN" : "OK");
    setOvReason("");
    setOvError("");
  }

  async function submitOverride(e) {
    e.preventDefault();
    setOvError("");
    const res = await fetch(`/api/results/${modalItem.id}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: ovStatus, reason: ovReason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setOvError(data.error || "แก้ผลไม่สำเร็จ");
      return;
    }
    setModalItem(null);
    load();
  }

  const needAction = byStatus("WARN") + byStatus("ALERT");
  const detail = (detailItem && enriched.find((x) => x.id === detailItem)) || null;

  return (
    <AppShell requiredRoles={["staff", "reviewer"]}>
      <div className="page-head">
        <div>
          <small>{CFG.sub}</small>
          <h1>{CFG.title}</h1>
        </div>
        <div className="quick-bar">
          {user?.role === "staff" && PID !== 2 && PID !== 5 && (
            <>
              <input
                ref={quickRef}
                type="file"
                accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                multiple
                hidden
                onChange={(e) => onQuickUpload(e.target.files)}
              />
              <button
                type="button"
                className="pill"
                style={{ background: "var(--red)" }}
                disabled={quickSending}
                onClick={() => quickRef.current?.click()}
              >
                {quickSending ? "กำลังส่ง…" : "+ ส่งภาพเพิ่มทันที"}
              </button>
            </>
          )}
          {items.length > 0 && (
            <button type="button" className="pill ghost" onClick={clearAll}>
              ล้างรายการ
            </button>
          )}
          <button className="pill ghost" onClick={load}>
            ↻ รีเฟรช
          </button>
        </div>
      </div>

      {items.length > doneItems.length && (
        <div className="proc-banner">
          <span className="proc-dot" />
          <div style={{ fontSize: 13.5 }}>
            <b>กำลังประมวลผลด้วย AI…</b>{" "}
            <span style={{ color: "#bbb", fontSize: 12.5 }}>
              เสร็จแล้ว {doneItems.length} / {items.length} รายการ (เหลือ {items.length - doneItems.length})
            </span>
          </div>
          <div className="proc-bar">
            <i style={{ width: `${Math.max(8, Math.round((doneItems.length / Math.max(items.length, 1)) * 100))}%` }} />
          </div>
          <span style={{ fontFamily: "var(--mono)", fontSize: 12, color: "#ff8d8d" }}>
            {Math.round((doneItems.length / Math.max(items.length, 1)) * 100)}%
          </span>
        </div>
      )}


      <div className="panel">
        <div className="toolbar">
          <h3>รายการทั้งหมด ({filtered.length})</h3>
          <div className="chips">
            {["all", ...chipKeys].map((c) => (
              <button key={c} className={`chip ${fCat === c ? "active" : ""}`} onClick={() => setFCat(c)}>
                {c === "all" ? "ทั้งหมด" : c}
              </button>
            ))}
          </div>
          <div className="view-seg" role="group" aria-label="รูปแบบการแสดงผล">
            <button type="button" className={view === "cards" ? "active" : ""} onClick={() => setView("cards")}>การ์ด</button>
            <button type="button" className={view === "table" ? "active" : ""} onClick={() => setView("table")}>ตาราง</button>
          </div>
          <div className="search">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#8c8c8c" strokeWidth="2.5">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาชื่อไฟล์หรือข้อความ" />
          </div>
        </div>

        {view === "cards" ? (
          <>
            <div className="res-cards">
              {filtered.map((it) => {
                const isProc = ["PENDING", "PROCESSING", "QUEUED"].includes(it.status);
                return (
                  <article
                    key={it.id}
                    className={`res-card ${isProc ? "scanning" : ""}`}
                    data-testid="result-row"
                    data-item={it.item_name}
                    data-unit={it.unit}
                    data-urgent={String(Boolean(it.urgent))}
                    data-status={it.status}
                    data-original-status={it.original_status || ""}
                    data-seq={it.seq != null ? String(it.seq) : ""}
                    data-attempts={String(it.attempts ?? 0)}
                    data-upstream={it.upstream || ""}
                    data-request-id={it.request_id || ""}
                  >
                    {it.has_image && (
                      <>
                        <div className={`rc-media ${PORTRAIT_PIDS.has(PID) ? "portrait" : "wide"}`} onClick={() => setDetailItem(it.id)} title="คลิกเพื่อขยายดูรายละเอียด">
                          <AnnotatedImage item={it} maxWidth="100%" showLabels={false} />
                          {isProc && (
                          <div className="rc-mark-layer">
                            <div className="rc-mbox m1" data-lbl="MARK 01 · DETECT" />
                            <div className="rc-mbox m2" data-lbl="MARK 02 · ANALYZE" />
                            <div className="rc-mbox m3" data-lbl="MARK 03 · VERIFY" />
                          </div>
                        )}
                        <span className="rc-seq">#{it.seq != null ? String(it.seq).padStart(2, "0") : "—"}</span>
                          <span className="rc-st">
                            <span className={`st ${it.status}`}>{it.status}</span>
                          </span>
                        </div>
                        {LEGEND_BY_PID[PID] && (
                          <div className="rc-legend">
                            {LEGEND_BY_PID[PID].map(([lbl, col]) => (
                              <span key={lbl}><i style={{ background: col }} />{lbl}</span>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    <div className="rc-body">
                      <div className="rc-title">
                        <div style={{ cursor: "pointer", flex: 1 }} onClick={() => setDetailItem(it.id)}>
                          <div className="fname">
                            {it.has_image ? it.item_name : `#${it.item_name} ${clip(it.input_text, 80)}`}
                          </div>
                          <div className="fmeta">
                            {it.unit} · {it.urgent ? <span className="urg">ด่วน</span> : "ปกติ"}
                            {it.width ? ` · ${it.width}×${it.height}px` : ""}
                            {it.original_status && it.original_status !== it.status ? ` · เดิม ${it.original_status}` : ""}
                          </div>
                        </div>
                        {!it.has_image && <span className={`st ${it.status}`}>{it.status}</span>}
                      </div>

                      <div className="rc-section">
                        {isProc ? (
                          <div style={{ display: "grid", gap: 6 }}>
                            <span className="st PROCESSING">กำลังวิเคราะห์ด้วย AI…</span>
                            <span className="sk-bar" style={{ width: "85%" }} />
                            <span className="sk-bar" style={{ width: "55%" }} />
                          </div>
                        ) : it.answer_json ? (
                          <CardInsights it={it} />
                        ) : (
                          <span style={{ color: "var(--muted)", fontSize: 12 }}>{it.error_text || "ไม่มีคำตอบจากโมเดล"}</span>
                        )}
                      </div>

                      {!isProc && (
                        <div className="rc-section">
                          <Reasons reasons={it._v.reasons} />
                        </div>
                      )}
                    </div>

                    <div className="rc-foot">
                      <span className="up">{it.upstream || "—"} · ลอง {it.attempts} ครั้ง</span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button type="button" className="btn-secondary" style={{ padding: "4px 10px", fontSize: 11.5 }} onClick={() => setDetailItem(it.id)}>
                          ขยาย
                        </button>
                        {user?.role === "reviewer" && (
                          <button type="button" data-testid="override-open" className="btn-secondary" style={{ padding: "4px 10px", fontSize: 11.5 }} onClick={() => openOverride(it)}>
                            แก้ผล
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
            {filtered.length === 0 && <div className="empty">ไม่พบรายการที่ตรงกับตัวกรอง</div>}
          </>
        ) : (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>รายการ</th>
                <th>ผลจากโมเดล</th>
                <th>เหตุผล (R1–R4)</th>
                <th>สถานะ</th>
                <th className="hide-md">upstream</th>
                {user?.role === "reviewer" && <th>แก้ผล</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((it) => {
                const isProc = ["PENDING", "PROCESSING", "QUEUED"].includes(it.status);
                return (
                  <tr
                    key={it.id}
                    data-testid="result-row"
                    data-item={it.item_name}
                    data-unit={it.unit}
                    data-urgent={String(Boolean(it.urgent))}
                    data-status={it.status}
                    data-original-status={it.original_status || ""}
                    data-seq={it.seq != null ? String(it.seq) : ""}
                    data-attempts={String(it.attempts ?? 0)}
                    data-upstream={it.upstream || ""}
                    data-request-id={it.request_id || ""}
                  >
                    <td className="idx">{it.seq != null ? String(it.seq).padStart(2, "0") : "—"}</td>
                    <td>
                      <div className="item-cell" style={{ cursor: "pointer" }} onClick={() => setDetailItem(it.id)} title="คลิกเพื่อดูรายละเอียด">
                        {it.has_image && (
                          <div className="thumb-box">
                            <AnnotatedImage item={it} maxWidth={52} showLabels={false} />
                          </div>
                        )}
                        <div>
                          <div className="fname" style={{ maxWidth: 280 }}>
                            {it.has_image ? it.item_name : `#${it.item_name} ${clip(it.input_text, 80)}`}
                          </div>
                          <div className="fmeta">
                            {it.unit} · {it.urgent ? <span className="urg">ด่วน</span> : "ปกติ"}
                            {it.width ? ` · ${it.width}×${it.height}px` : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      {isProc ? (
                        <span style={{ color: "var(--muted)" }}>กำลังวิเคราะห์…</span>
                      ) : it.answer_json ? (
                        <div style={{ display: "grid", gap: 4, maxWidth: 360, overflowWrap: "anywhere" }}>
                          <Fields fields={it._v.fields} />
                          {it._v.gen && <div style={{ fontSize: 12, color: "var(--ink-2)" }}>“{clip(it._v.gen, 90)}”</div>}
                        </div>
                      ) : (
                        <span style={{ color: "var(--muted)", fontSize: 12 }}>{it.error_text || "ไม่มีคำตอบจากโมเดล"}</span>
                      )}
                    </td>
                    <td style={{ minWidth: 220 }}>{!isProc && <Reasons reasons={it._v.reasons} />}</td>
                    <td>
                      <span className={`st ${it.status}`}>{it.status}</span>
                      {it.original_status && it.original_status !== it.status && (
                        <span style={{ color: "var(--muted)", fontSize: 11, marginLeft: 6 }}>
                          (เดิม: {it.original_status})
                        </span>
                      )}
                    </td>
                    <td className="hide-md up">
                      {it.upstream || "—"}
                      <br />
                      ลอง {it.attempts} ครั้ง
                    </td>
                    {user?.role === "reviewer" && (
                      <td>
                        <button data-testid="override-open" className="btn-secondary" style={{ whiteSpace: "nowrap" }} onClick={() => openOverride(it)}>
                          แก้ผล
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 && <div className="empty">ไม่พบรายการที่ตรงกับตัวกรอง</div>}
        </div>
        )}
      </div>

      {detail && (
        <div className="modal-backdrop" onClick={() => setDetailItem(null)}>
          <div className="card" style={{ width: 760, maxWidth: "94vw", maxHeight: "92vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div>
                <strong>{detail.has_image ? detail.item_name : `ข้อความ #${detail.item_name}`}</strong>
                <span className={`badge badge-${detail.status}`} style={{ marginLeft: 8 }}>{detail.status}</span>
                {detail.width ? <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>ขนาด {detail.width}×{detail.height}px</div> : null}
              </div>
              <button className="btn-secondary" onClick={() => setDetailItem(null)}>ปิด</button>
            </div>
            {detail.has_image ? (
              <div style={{ textAlign: "center", marginBottom: 16 }}>
                <AnnotatedImage item={detail} maxWidth={660} showLabels={true} />
              </div>
            ) : (
              <div style={{ background: "var(--bg)", borderRadius: 8, padding: 12, marginBottom: 16, whiteSpace: "pre-wrap", fontSize: 14 }}>
                {detail.input_text || "—"}
              </div>
            )}
            <div style={{ display: "grid", gap: 14 }}>
              <div>
                <small style={{ color: "var(--muted)" }}>ผลจากโมเดล</small>
                <Fields fields={detail._v.fields} />
              </div>
              {detail._v.gen != null && (
                <div>
                  <small style={{ color: "var(--muted)" }}>{CFG.genLabel}</small>
                  <div style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{detail._v.gen || "—"}</div>
                </div>
              )}
              <div>
                <small style={{ color: "var(--muted)" }}>เหตุผลของสถานะ</small>
                <Reasons reasons={detail._v.reasons} />
              </div>
              <details>
                <summary style={{ fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>answer_json</summary>
                <pre style={{ fontSize: 11, whiteSpace: "pre-wrap", fontFamily: "var(--mono)" }}>{JSON.stringify(detail.answer_json, null, 2)}</pre>
              </details>
            </div>
          </div>
        </div>
      )}

      {modalItem && (
        <div className="modal-backdrop">
          <div className="card modal">
            <h3 style={{ marginBottom: 12 }}>แก้ผล: {modalItem.item_name}</h3>
            <form onSubmit={submitOverride} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <label>
                สถานะใหม่
                <select data-testid="override-status" className="input" style={{ marginTop: 4 }} value={ovStatus} onChange={(e) => setOvStatus(e.target.value)}>
                  <option value="OK">OK</option>
                  <option value="WARN">WARN</option>
                  <option value="ALERT">ALERT</option>
                  <option value="INVALID">INVALID</option>
                </select>
              </label>
              <label>
                เหตุผล (อย่างน้อย 10 ตัวอักษร)
                <textarea data-testid="override-reason" className="input" rows={3} style={{ marginTop: 4 }} value={ovReason} onChange={(e) => setOvReason(e.target.value)} placeholder="ระบุเหตุผลการแก้สถานะอย่างน้อย 10 ตัวอักษร" />
              </label>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button type="button" className="btn-secondary" onClick={() => setModalItem(null)}>ยกเลิก</button>
                <button data-testid="override-submit" type="submit" className="btn">บันทึกการแก้ผล</button>
              </div>
              {ovError && <div data-testid="override-error" className="error-box">{ovError}</div>}
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
