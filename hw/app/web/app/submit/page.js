"use client";
import { useState, useRef, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AppShell from "../../components/AppShell.js";

const MAX = 30;
const MAX_URG = 5;
const MAX_SIZE = 5 * 1024 * 1024;

function SpeedGauge({ pct }) {
  const cx = 160, cy = 160, R = 118;
  const ticks = [];
  for (let i = 0; i <= 90; i++) {
    const a = Math.PI * (1 - i / 90);
    const c = Math.cos(a), s = Math.sin(a);
    const L = i % 10 ? 6 : 12;
    ticks.push(
      <line
        key={i}
        x1={cx + c * 150}
        y1={cy - s * 150}
        x2={cx + c * (150 - L)}
        y2={cy - s * (150 - L)}
        stroke={i % 10 ? "#c4c4c0" : "#777"}
        strokeWidth="1"
      />
    );
  }
  const d = `M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${cx + R} ${cy}`;
  return (
    <div className="gwrap">
      <svg className="gauge" viewBox="0 0 320 175">
        <g>{ticks}</g>
        <path d={d} fill="none" stroke="var(--grey)" strokeWidth="30" />
        <path
          className="garc"
          d={d}
          fill="none"
          stroke="var(--red)"
          strokeWidth="30"
          pathLength="100"
          strokeDasharray={`${Math.min(100, Math.max(0, pct))} 100`}
        />
        <g className="needle" style={{ transform: `rotate(${-90 + pct * 1.8}deg)` }}>
          <line x1="160" y1="160" x2="160" y2="138" stroke="#111" strokeWidth="2.5" strokeLinecap="round" />
        </g>
        <path d="M140 160 a20 20 0 0 1 40 0Z" fill="var(--red)" />
      </svg>
      <div className="gval" style={{ bottom: 48 }}>
        <b>{Math.round(pct)}</b>
        <span>%</span>
      </div>
    </div>
  );
}

export default function SubmitPage() {
  const router = useRouter();
  const [autoSend, setAutoSend] = useState(false);
  const fileRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [previews, setPreviews] = useState([]);
  const [drag, setDrag] = useState(false);
  const [urgent, setUrgent] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  // Live processing state
  const [proc, setProc] = useState(null); // { batchId, files: [{name, url}], results: [], done: false, step: 0 }

  useEffect(() => {
    const urls = files.map((f) => ({ name: f.name, size: f.size, url: URL.createObjectURL(f) }));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u.url));
  }, [files]);

  const lim = urgent ? MAX_URG : MAX;
  const n = files.length;
  const bad = files.filter((f) => f.size > MAX_SIZE).length;
  const totalMB = (files.reduce((a, f) => a + f.size, 0) / 1048576).toFixed(1);

  let clientErr = "";
  if (n > lim) clientErr = urgent ? `งานด่วนส่งได้ไม่เกิน ${MAX_URG} รูป` : `ส่งได้ไม่เกิน ${MAX} รูปต่อชุด`;
  else if (bad > 0) clientErr = "มีไฟล์เกิน 5 MB กรุณาลบออกก่อนส่ง";

  async function sendBatchDirect(batchFiles) {
    setError("");
    const fd = new FormData();
    fd.append("urgent", String(urgent));
    for (const f of batchFiles) fd.append("files", f);
    setSending(true);
    try {
      const res = await fetch("/api/batches", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `ส่งไม่สำเร็จ (HTTP ${res.status})`);
        return;
      }
      setFiles([]);
      if (fileRef.current) fileRef.current.value = "";
      router.push("/results");
    } finally {
      setSending(false);
    }
  }

  function addFiles(fileList) {
    const arr = Array.from(fileList || []);
    if (arr.length === 0) return;
    setError("");
    if (autoSend) {
      sendBatchDirect(arr);
      return;
    }
    setFiles((prev) => [...prev, ...arr]);
  }

  function removeAt(idx) {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  }

  const pollBatch = useCallback(async (batchId, expectedCount) => {
    try {
      const res = await fetch("/api/results", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const matched = (data.items || []).filter((x) => x.batch_id === batchId);
      const finished = matched.filter((x) => !["PENDING", "PROCESSING"].includes(x.status));
      const allDone = matched.length >= expectedCount && finished.length >= expectedCount;
      setProc((prev) =>
        prev && prev.batchId === batchId
          ? {
              ...prev,
              results: matched,
              done: allDone,
              step: allDone ? 4 : finished.length > 0 ? 2 : 1,
            }
          : prev
      );
    } catch {}
  }, []);

  useEffect(() => {
    if (!proc || proc.done) return;
    const id = setInterval(() => pollBatch(proc.batchId, proc.files.length), 900);
    pollBatch(proc.batchId, proc.files.length);
    return () => clearInterval(id);
  }, [proc, pollBatch]);

  async function onSubmit(e) {
    e.preventDefault();
    setError("");
    const activeFiles = files.length > 0 ? files : Array.from(fileRef.current?.files || []);
    if (activeFiles.length === 0) {
      setError("กรุณาเลือกไฟล์ภาพอย่างน้อย 1 ไฟล์ (G1)");
      return;
    }

    const fd = new FormData();
    fd.append("urgent", String(urgent));
    for (const f of activeFiles) {
      fd.append("files", f);
    }

    setSending(true);
    try {
      const res = await fetch("/api/batches", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `ส่งไม่สำเร็จ (HTTP ${res.status})`);
        return;
      }
      setFiles([]);
      if (fileRef.current) fileRef.current.value = "";
      router.push("/results");
    } finally {
      setSending(false);
    }
  }

  const finishedCount = proc
    ? proc.results.filter((x) => !["PENDING", "PROCESSING"].includes(x.status)).length
    : 0;
  const totalCount = proc ? proc.files.length : 0;
  const pct = proc
    ? proc.done
      ? 100
      : Math.min(94, 15 + (totalCount ? (finishedCount / totalCount) * 80 : 0))
    : 0;

  return (
    <AppShell requiredRoles={["staff"]} narrow>
      <div className="page-head">
        <div>
          <small>ข้อ 10 · Track A · ภาพ</small>
          <h1>ส่งชุดภาพชั้นตู้แช่เครื่องดื่ม</h1>
        </div>
      </div>

      {!proc ? (
        <form onSubmit={onSubmit} className="layout">
          <section className="tile">
            <div className="t-head">
              <div className="ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2.4">
                  <path d="M12 16V4M6 10l6-6 6 6M4 20h16" />
                </svg>
              </div>
              <h3>อัปโหลดภาพ</h3>
              <span className="r">JPG / PNG</span>
            </div>
            <div className="t-sub">ระบบจะนับขวดเครื่องดื่ม 3 ยี่ห้อ (Cola / Fanta / Sprite) และตรวจสต็อกอัตโนมัติ</div>

            <label
              className={`drop ${drag ? "drag" : ""}`}
              onDragEnter={(e) => { e.preventDefault(); setDrag(true); }}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={(e) => { e.preventDefault(); setDrag(false); }}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                addFiles(e.dataTransfer.files);
              }}
            >
              <input
                ref={fileRef}
                data-testid="submit-files"
                type="file"
                accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                multiple
                style={{ position: "absolute", opacity: 0, width: 1, height: 1, pointerEvents: "none" }}
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <div className="drop-in">
                <div className="plus">+</div>
                <b>ลากรูปมาวาง หรือคลิกเพื่อเลือก</b>
                <span>ได้สูงสุด 30 ภาพต่อชุด · ไม่เกิน 5 MB ต่อไฟล์</span>
              </div>
            </label>

            {previews.length > 0 && (
              <div className="thumbs">
                {previews.map((u, i) => (
                  <div key={i} className={`th ${u.size > MAX_SIZE ? "bad" : ""}`}>
                    <img src={u.url} alt={u.name} />
                    <button
                      type="button"
                      className="x"
                      onClick={(e) => { e.preventDefault(); removeAt(i); }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="tile">
            <div className="t-head">
              <div className="ico">
                <svg viewBox="0 0 24 24" fill="#111">
                  <rect x="4" y="4" width="7" height="7" />
                  <rect x="13" y="4" width="7" height="7" />
                  <rect x="4" y="13" width="7" height="7" />
                  <rect x="13" y="13" width="7" height="7" fill="#ee3b3b" />
                </svg>
              </div>
              <h3>ชุดนี้</h3>
              <span className="r">{lim} max</span>
            </div>

            <div className="counter">
              <b>{n}</b>
              <span>ภาพ</span>
            </div>

            <div className="cbar">
              {Array.from({ length: lim }, (_, i) => (
                <i key={i} className={i < n ? (n > lim ? "over" : "on") : ""} />
              ))}
              {n > lim &&
                Array.from({ length: Math.min(n - lim, 10) }, (_, i) => (
                  <i key={`ov-${i}`} className="over" />
                ))}
            </div>

            <div className="rules">
              <div>
                ขนาดรวม<b>{totalMB} MB</b>
              </div>
              <div>
                ไฟล์เกินขนาด
                <b style={{ color: bad ? "var(--red)" : undefined }}>{bad}</b>
              </div>
            </div>

            <label className={`urgent ${urgent ? "on" : ""}`}>
              <input
                data-testid="submit-urgent"
                type="checkbox"
                checked={urgent}
                onChange={(e) => setUrgent(e.target.checked)}
                style={{ width: 18, height: 18, accentColor: "var(--red)", cursor: "pointer", flex: "none" }}
              />
              <div>
                <strong>งานด่วน (G3 · ลัดคิว 4:1)</strong>
                <small>สาขาขายดีเร่งเติมของ · ไม่เกิน 5 รูป</small>
              </div>
            </label>

            <div className="err" data-testid="submit-error">
              {error || clientErr}
            </div>

            <button
              data-testid="submit-send"
              type="submit"
              className="go"
              disabled={sending || n === 0}
            >
              <span>
                {sending
                  ? "กำลังส่ง…"
                  : n > 0
                  ? `ส่งชุดภาพ ${n} รูป${urgent ? " · ด่วน" : ""}`
                  : "เลือกภาพก่อนส่ง"}
              </span>
              <span className="arr">→</span>
            </button>
          </section>
        </form>
      ) : (
        <div className="proc-grid">
          <section className="tile">
            <div className="t-head">
              <div className="ico">
                <svg viewBox="0 0 24 24" fill="#111">
                  <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
                </svg>
              </div>
              <h3>{proc.done ? "ประมวลผลเสร็จ" : "กำลังประมวลผล"}</h3>
              <span className="r">
                {finishedCount} / {totalCount}
              </span>
            </div>
            <div className="t-sub">
              {proc.done
                ? "เสร็จสมบูรณ์ · บันทึกผลลงฐานข้อมูลเรียบร้อย"
                : `กำลังวิเคราะห์ภาพด้วยโมเดล AI (${finishedCount}/${totalCount})`}
            </div>
            <SpeedGauge pct={pct} />
          </section>

          <section className="tile">
            <div className="t-head">
              <div className="ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2.4">
                  <path d="M5 6h14M5 12h14M5 18h9" />
                </svg>
              </div>
              <h3>ขั้นตอน</h3>
              <span className="r">{proc.done ? "เสร็จ" : "กำลังทำ"}</span>
            </div>
            <div className="steps">
              {[
                ["01", "อัปโหลดไฟล์", "เสร็จ"],
                ["02", "เข้าคิวประมวลผล", proc.step > 1 ? "เสร็จ" : urgent ? "ข้ามคิว" : "กำลังทำ"],
                ["03", "AI วิเคราะห์ภาพ", proc.done ? "เสร็จ" : `${finishedCount}/${totalCount}`],
                ["04", "บันทึกผล", proc.done ? "เสร็จ" : "รอ"],
              ].map(([num, label, status], idx) => {
                const cls = proc.done || idx < proc.step ? "done" : idx === proc.step ? "active" : "";
                return (
                  <div key={num} className={`step ${cls}`}>
                    <span className="n">{num}</span>
                    <span className="l">{label}</span>
                    <span className="s">{status}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="tile wide">
            <div className="t-head">
              <div className="ico">
                <svg viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2.4">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M3 8V3h5M21 8V3h-5M3 16v5h5M21 16v5h-5" />
                </svg>
              </div>
              <h3>ภาพในชุด</h3>
              <span className="r" style={{ fontSize: 12, fontFamily: "var(--mono)", color: "var(--muted)" }}>
                batch #{String(proc.batchId || "").slice(0, 8)}
              </span>
            </div>

            <div className="pgrid">
              {proc.files.map((f, i) => {
                const resItem = proc.results.find((r) => r.item_name === f.name) || proc.results[i];
                const isDone = resItem && !["PENDING", "PROCESSING"].includes(resItem.status);
                const stateCls = isDone ? "done" : "scan";
                return (
                  <div key={i} className={`pt ${stateCls}`}>
                    <img src={f.url} alt={f.name} />
                    <div className="p-grid" />
                    <div className="beam" />
                    <i className="corner c1" />
                    <i className="corner c2" />
                    <i className="corner c3" />
                    <i className="corner c4" />
                    <span className="q">{isDone ? "✓" : "กำลังวิเคราะห์"}</span>
                    <div className="lab">
                      <span>{resItem?.status || "…"}</span>
                      <em>{resItem?.upstream ? "AI" : ""}</em>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="finish">
              <p>
                {proc.done
                  ? `ประมวลผลครบ ${totalCount} รูปแล้ว`
                  : `กำลังประมวลผล ${finishedCount} / ${totalCount} รูป…`}
                <small>ผลถูกบันทึกแล้ว ตรวจสอบรายละเอียดทั้งหมดได้ที่หน้าผลการตรวจ</small>
              </p>
              <button
                type="button"
                className="pill ghost"
                onClick={() => setProc(null)}
              >
                ส่งชุดใหม่
              </button>
              <Link className="pill" href="/results">
                ดูผลการตรวจ →
              </Link>
            </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}
