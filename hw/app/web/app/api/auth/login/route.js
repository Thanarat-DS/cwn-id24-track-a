import { NextResponse } from "next/server";
import { pool, ensureDb } from "../../../../lib/db.js";
import { encodeSession, COOKIE_NAME } from "../../../../lib/auth.js";
import { startDispatcher } from "../../../../lib/dispatcher.js";

export async function POST(req) {
  await ensureDb();
  startDispatcher();
  const body = await req.json().catch(() => ({}));
  const username = String(body.username || "").trim();
  const password = String(body.password || "");

  const res = await pool.query(
    "SELECT username, password, role, unit FROM users WHERE username = $1",
    [username]
  );
  const user = res.rows[0];
  if (!user || user.password !== password) {
    return NextResponse.json({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }, { status: 401 });
  }

  const token = encodeSession(user);
  const resp = NextResponse.json({
    user: { username: user.username, role: user.role, unit: user.unit },
  });
  resp.cookies.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24,
  });
  return resp;
}
