"use client";
import { useEffect, useState, useCallback } from "react";
import AppShell from "../../components/AppShell.js";

function todayBangkok() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export default function ReportPage() {
  const [date, setDate] = useState(todayBangkok);
  const [rows, setRows] = useState([]);

  const load = useCallback(async (d) => {
    const res = await fetch(`/api/report?date=${encodeURIComponent(d)}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    setRows(data.rows || []);
  }, []);

  useEffect(() => {
    load(date);
  }, [date, load]);

  return (
    <AppShell requiredRoles={["reviewer"]}>
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>รายงานรายวัน (เกณฑ์สีแดง &lt; 60.0%)</h2>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input
              data-testid="report-date"
              type="date"
              className="input"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <a
              data-testid="report-export-csv"
              className="btn"
              href={`/api/report/csv?date=${encodeURIComponent(date)}`}
              download
            >
              ดาวน์โหลด CSV
            </a>
          </div>
        </div>

        <table style={{ marginTop: 16 }}>
          <thead>
            <tr>
              <th>เขต</th>
              <th>ทั้งหมด</th>
              <th>OK</th>
              <th>WARN</th>
              <th>ALERT</th>
              <th>INVALID</th>
              <th>ERROR</th>
              <th>อัตราปกติ (%)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.unit}
                className={r.alert_color === "red" ? "row-red" : ""}
                data-testid="report-row"
                data-unit={r.unit}
                data-ok-rate={r.ok_rate}
                data-alert={r.alert_color}
                data-total={String(r.total)}
                data-n-ok={String(r.ok)}
                data-n-warn={String(r.warn)}
                data-n-alert={String(r.alert)}
                data-n-invalid={String(r.invalid)}
                data-n-error={String(r.error)}
              >
                <td>{r.unit}</td>
                <td>{r.total}</td>
                <td>{r.ok}</td>
                <td>{r.warn}</td>
                <td>{r.alert}</td>
                <td>{r.invalid}</td>
                <td>{r.error}</td>
                <td>
                  <strong>{r.ok_rate}</strong>
                  {r.alert_color === "red" && <span style={{ color: "var(--red)", marginLeft: 8 }}>RED</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
