export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_BATCH_SIZE = 30;
export const MAX_NORMAL_PENDING = 200;
export const OK_RATE_RED_THRESHOLD = 60.0; // G10 for RoadCount (< 70.0 -> red)

export function isBugMode() {
  return process.env.BUG_MODE === "1";
}

export function imageInfo(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { type: "png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: "jpeg", height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
    return { type: "jpeg", width: 0, height: 0 };
  }
  return null;
}

export function validateBatchMeta(count, urgent, bugMode = isBugMode()) {
  if (count < 1 || count > MAX_BATCH_SIZE) {
    return `ขนาดชุดต้องอยู่ระหว่าง 1–${MAX_BATCH_SIZE} รายการ (G1)`;
  }
  // G3: urgent max 5 (BUG-03 when BUG_MODE=1: allows 6)
  const urgentLimit = bugMode ? 6 : 5;
  if (urgent && count > urgentLimit) {
    return `ชุดด่วนส่งได้ไม่เกิน 5 รายการ (G3)`;
  }
  return null;
}

export function evaluateRoadCount(answer, _shortSide, bugMode = isBugMode()) {
  const cola = Number(answer?.cola ?? 0);
  const fanta = Number(answer?.fanta ?? 0);
  const sprite = Number(answer?.sprite ?? 0);
  const T = cola + fanta + sprite;
  const N = Math.min(cola, fanta, sprite);

  // R4: T == 0 || T > 45 -> INVALID (BUG-02: T > 44)
  const tMax = bugMode ? 44 : 45;
  if (T === 0 || T > tMax) return "INVALID";

  let rank = 0; // OK=0, WARN=1, ALERT=2
  // R1: T >= 20 -> OK (BUG-01: T >= 21), 10..19 -> WARN, < 10 -> ALERT
  if (T < 10) rank = Math.max(rank, 2);
  else if (T < (bugMode ? 21 : 20)) rank = Math.max(rank, 1);
  // R2: N == 0 -> ALERT
  if (N === 0) rank = Math.max(rank, 2);
  // R3: N == 1 || N == 2 -> at least WARN
  else if (N <= 2) rank = Math.max(rank, 1);

  return ["OK", "WARN", "ALERT"][rank];
}

export function unicodeLength(str) {
  return Array.from(String(str || "").trim()).length;
}

export function computeOkRate(ok, warn, alert) {
  const denom = ok + warn + alert;
  if (denom === 0) return "NA";
  // Half-up rounding to 1 decimal place
  const scaled = Math.floor((ok * 1000) / denom + 0.5);
  return (scaled / 10).toFixed(1);
}

export function isReportRed(okRateStr) {
  if (okRateStr === "NA") return false;
  // Compare as integer tenths to avoid float drift (70.0 -> 700)
  const tenths = Math.round(Number(okRateStr) * 10);
  return tenths < Math.round(OK_RATE_RED_THRESHOLD * 10);
}

export function bangkokToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// Which R1–R4 rules this answer triggers, for the results page. Mirrors evaluateRoadCount (without BUG_MODE).
export function explainStatus(answer) {
  const c = { cola: Number(answer?.cola ?? 0), fanta: Number(answer?.fanta ?? 0), sprite: Number(answer?.sprite ?? 0) };
  const T = c.cola + c.fanta + c.sprite;
  const [lowName, N] = Object.entries(c).sort((x, y) => x[1] - y[1])[0];
  if (T === 0 || T > 45) return [{ rule: "R4", level: "INVALID", text: T === 0 ? "ไม่พบขวด (T = 0)" : `ขวด ${T} > 45` }];
  const out = [];
  if (T < 10) out.push({ rule: "R1", level: "ALERT", text: `ขวดรวม ${T} < 10` });
  else if (T < 20) out.push({ rule: "R1", level: "WARN", text: `ขวดรวม ${T} อยู่ช่วง 10–19` });
  if (N === 0) out.push({ rule: "R2", level: "ALERT", text: `${lowName} หมด` });
  else if (N <= 2) out.push({ rule: "R3", level: "WARN", text: `${lowName} เหลือ ${N}` });
  return out;
}
