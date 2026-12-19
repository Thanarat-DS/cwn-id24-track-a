"use client";
import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import AppShell from "../../components/AppShell.js";

const MAX = 30;
const MAX_URG = 5;
const MAX_SIZE = 5 * 1024 * 1024;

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

  return (
    <AppShell requiredRoles={["staff"]} narrow>
      <div className="page-head">
        <div>
          <small>ข้อ 10 · Track A · ภาพ</small>
          <h1>ส่งชุดภาพชั้นตู้แช่เครื่องดื่ม</h1>
        </div>
      </div>

      <form onSubmit={onSubmit} className="layout">
        <section className="tile">
          <div className="t-head">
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
              style={{ width: 18, height: 18, accentColor: "var(--accent)", cursor: "pointer", flex: "none" }}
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
          </button>
        </section>
      </form>
    </AppShell>
  );
}
