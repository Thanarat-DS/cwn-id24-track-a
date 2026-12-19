import { NextResponse } from "next/server";
import { pool, ensureDb } from "../../../../../lib/db.js";
import { getSession } from "../../../../../lib/auth.js";
import { unicodeLength } from "../../../../../lib/rules.js";

const VALID_STATUSES = new Set(["OK", "WARN", "ALERT", "INVALID"]);

export async function POST(req, context) {
  await ensureDb();
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  if (user.role !== "reviewer") {
    return NextResponse.json({ error: "เฉพาะผู้ตรวจทานเท่านั้นที่แก้ผลได้ (G8/G12)" }, { status: 403 });
  }

  const { id } = await context.params;
  const itemId = Number(id);
  const body = await req.json().catch(() => ({}));
  const newStatus = String(body.status || "").toUpperCase();
  const reason = String(body.reason || "").trim();

  if (!VALID_STATUSES.has(newStatus)) {
    return NextResponse.json({ error: "สถานะไม่ถูกต้อง" }, { status: 400 });
  }
  if (unicodeLength(reason) < 10) {
    return NextResponse.json({ error: "เหตุผลต้องยาวอย่างน้อย 10 ตัวอักษร (G8)" }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cur = await client.query("SELECT id, status, original_status FROM items WHERE id = $1 FOR UPDATE", [
      itemId,
    ]);
    const row = cur.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });
    }
    if (row.status === "QUEUED" || row.status === "PROCESSING") {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "รายการนี้ยังไม่มีผล แก้ผลได้หลังประมวลผลเสร็จ (G8)" }, { status: 409 });
    }
    const orig = row.original_status || row.status;
    await client.query(
      "UPDATE items SET status = $1, original_status = $2, updated_at = NOW() WHERE id = $3",
      [newStatus, orig, itemId]
    );
    await client.query(
      "INSERT INTO overrides (item_id, old_status, new_status, reason, overridden_by) VALUES ($1, $2, $3, $4, $5)",
      [itemId, row.status, newStatus, reason, user.username]
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id: itemId, status: newStatus, original_status: orig });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 });
  } finally {
    client.release();
  }
}
