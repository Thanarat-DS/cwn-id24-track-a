"use client";
import { useEffect, useState, useCallback } from "react";
import AppShell from "../../components/AppShell.js";

export default function TelemetryPage() {
  const [data, setData] = useState({ pending: 0, upstreams: [], dispatcher: {} });

  const load = useCallback(async () => {
    const res = await fetch("/api/telemetry", { cache: "no-store" });
    if (!res.ok) return;
    setData(await res.json());
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, 1000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <AppShell requiredRoles={["admin"]}>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>สถานะระบบและ Upstream (/telemetry)</h2>
        <div style={{ display: "flex", gap: 24, marginBottom: 20 }}>
          <div>
            <div style={{ color: "var(--muted)", fontSize: 13 }}>คิวงานปกติที่ค้าง (QUEUED + PROCESSING)</div>
            <div data-testid="telemetry-pending" style={{ fontSize: 32, fontWeight: 700 }}>
              {data.pending}
            </div>
          </div>
          <div>
            <div style={{ color: "var(--muted)", fontSize: 13 }}>สถานะ Dispatcher</div>
            <div style={{ fontSize: 20, fontWeight: 600, marginTop: 8 }}>
              {data.dispatcher?.paused ? "PAUSED" : "RUNNING"}
            </div>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Upstream</th>
              <th>สถานะ</th>
              <th>จำนวนคำตอบสำเร็จ</th>
              <th>อัปเดตล่าสุด</th>
            </tr>
          </thead>
          <tbody>
            {(data.upstreams || []).map((u) => (
              <tr
                key={u.upstream}
                data-testid="upstream-row"
                data-upstream={u.upstream}
                data-state={u.state}
                data-count={String(u.count)}
              >
                <td style={{ fontFamily: "monospace" }}>{u.upstream}</td>
                <td>
                  <span className={`badge ${u.state === "up" ? "badge-OK" : "badge-ALERT"}`}>
                    {u.state}
                  </span>
                </td>
                <td>{u.count}</td>
                <td style={{ color: "var(--muted)", fontSize: 12 }}>{u.last_seen}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
