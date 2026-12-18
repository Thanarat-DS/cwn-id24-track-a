import { NextResponse } from "next/server";
import { pool, ensureDb } from "../../../lib/db.js";
import { getSession } from "../../../lib/auth.js";
import { startDispatcher } from "../../../lib/dispatcher.js";

const COLS = `id, batch_id, item_name, unit, urgent, status, original_status, seq, attempts,
  upstream, request_id, width, height, (image_data IS NOT NULL) AS has_image,
  raw_json, answer_json, error_text, submitted_by, created_at, updated_at`;

export async function GET() {
  await ensureDb();
  startDispatcher();

  const user = await getSession();
  if (!user) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  if (user.role === "admin") {
    return NextResponse.json({ error: "ผู้ดูแลระบบดูได้เฉพาะหน้า /telemetry (G12)" }, { status: 403 });
  }

  let res;
  if (user.role === "staff") {
    res = await pool.query(
      `SELECT ${COLS} FROM items WHERE unit = $1 ORDER BY id DESC LIMIT 1000`,
      [user.unit]
    );
  } else {
    res = await pool.query(`SELECT ${COLS} FROM items ORDER BY id DESC LIMIT 1000`);
  }

  return NextResponse.json({ items: res.rows, user });
}

export async function DELETE() {
  if (!process.env.AUTO_LOGIN_USER) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  await ensureDb();
  await pool.query("DELETE FROM overrides");
  await pool.query("DELETE FROM items");
  await pool.query("UPDATE dispatcher_state SET paused = FALSE, consecutive_urgent = 0, next_seq = 1 WHERE id = 1");
  return NextResponse.json({ ok: true });
}
