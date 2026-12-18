"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

const ACCOUNTS = [
  { username: "staff1", label: "staff1 · staff · U1", dest: "/submit" },
  { username: "staff2", label: "staff2 · staff · U2", dest: "/submit" },
  { username: "reviewer1", label: "reviewer1 · reviewer", dest: "/results" },
  { username: "admin1", label: "admin1 · admin", dest: "/telemetry" },
];

export default function AppShell({ children, requiredRoles, narrow = false }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState(null);
  const [stamp, setStamp] = useState(null);
  const [autoLogin, setAutoLogin] = useState(false);
  const [checked, setChecked] = useState(false);
  const [clock, setClock] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        setUser(d.user || null);
        setStamp(d.stamp || null);
        setAutoLogin(Boolean(d.autoLogin));
        setChecked(true);
        if (requiredRoles) {
          if (!d.user) {
            router.replace("/login");
          } else if (!requiredRoles.includes(d.user.role)) {
            if (d.autoLogin) {
              if (d.user.role === "staff") router.replace("/submit");
              else if (d.user.role === "reviewer") router.replace("/results");
              else router.replace("/telemetry");
            } else {
              router.replace("/login");
            }
          }
        }
      })
      .catch(() => setChecked(true));
    return () => {
      active = false;
    };
  }, [requiredRoles, router]);

  useEffect(() => {
    const tick = () => setClock("UTC " + new Date().toISOString().slice(0, 19).replace("T", " "));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  async function switchAccount(username) {
    const acc = ACCOUNTS.find((a) => a.username === username);
    if (!acc) return;
    await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: "Hw-test-pass" }),
    });
    window.location.href = acc.dest;
  }

  return (
    <>
      <nav className="nav">
        <Link href={user?.role === "admin" ? "/telemetry" : "/submit"} className="brand">
          <div className="ico">
            <svg viewBox="0 0 24 24" fill="#111">
              <path d="M9 2h6v3l2 3v13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V8l2-3V2Z"/>
            </svg>
          </div>
          CoolerCheck
        </Link>

        <div className="nav-links">
          {user?.role === "staff" && (
            <>
              <Link href="/submit" className={pathname === "/submit" ? "active" : ""}>
                ส่งชุดภาพ
              </Link>
              <Link href="/results" className={pathname === "/results" ? "active" : ""}>
                ผลการตรวจ
              </Link>

            </>
          )}
          {user?.role === "reviewer" && (
            <>
              <Link href="/results" className={pathname === "/results" ? "active" : ""}>
                ผลการตรวจทั้งหมด
              </Link>
              <Link href="/report" className={pathname === "/report" ? "active" : ""}>
                รายงานรายวัน
              </Link>
            </>
          )}
          {user?.role === "admin" && (
            <Link href="/telemetry" className={pathname === "/telemetry" ? "active" : ""}>
              สถานะระบบ
            </Link>
          )}
        </div>

        <div className="nav-right">
          {user ? (
            autoLogin ? (
              <select
                className="role-select"
                value={user.username}
                onChange={(e) => switchAccount(e.target.value)}
                title="สลับบัญชีทดสอบทันที (ไม่ต้องผ่านหน้า Login)"
              >
                {ACCOUNTS.map((a) => (
                  <option key={a.username} value={a.username}>
                    {a.label}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <span>
                  <b>{user.username}</b> · {user.role}
                  {user.unit ? ` · ${user.unit}` : ""}
                </span>
                <button className="btn-out" onClick={handleLogout}>
                  ออกจากระบบ
                </button>
              </>
            )
          ) : (
            <Link href="/login" className="btn-out">
              เข้าสู่ระบบ
            </Link>
          )}
        </div>
      </nav>

      <main className={narrow ? "container narrow" : "container"}>
        {checked ? children : <div className="tile" style={{ minHeight: 160, justifyContent: "center", alignItems: "center", color: "var(--muted)" }}>กำลังโหลด…</div>}
      </main>

      <footer className="footer-stamp" data-testid="build-stamp">
        <span>
          CoolerCheck (ข้อ 10) · tag={stamp?.tag || "hw-24a-l278mu"} · mode={stamp?.aiMode || "mock"} · commit={stamp?.commit || "dev"}
          {stamp?.instanceId ? ` · instance=${stamp.instanceId}` : ""}
        </span>
        <span>{clock || stamp?.utc || ""}</span>
      </footer>
    </>
  );
}
