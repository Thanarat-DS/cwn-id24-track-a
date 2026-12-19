import crypto from "crypto";
import { NextResponse } from "next/server";
import { pool, ensureDb } from "../../../lib/db.js";
import { getSession } from "../../../lib/auth.js";
import { startDispatcher } from "../../../lib/dispatcher.js";
import {
  MAX_FILE_BYTES,
  MAX_NORMAL_PENDING,
  imageInfo,
  validateBatchMeta,
} from "../../../lib/rules.js";

export async function POST(req) {
  await ensureDb();
  startDispatcher();

  const user = await getSession();
  if (!user) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  if (user.role !== "staff") {
    return NextResponse.json({ error: "เฉพาะผู้ส่งงานเท่านั้นที่ส่งชุดภาพได้ (G12)" }, { status: 403 });
  }

  const form = await req.formData();
  const urgent = form.get("urgent") === "true" || form.get("urgent") === "on";
  const files = form.getAll("files").filter((f) => f && typeof f !== "string");

  const metaErr = validateBatchMeta(files.length, urgent);
  if (metaErr) {
    return NextResponse.json({ error: metaErr }, { status: 400 });
  }

  // Validate every file (G2): reject entire batch if any file fails
  const parsedFiles = [];
  for (const f of files) {
    if (!/\.(jpe?g|png)$/i.test(f.name)) {
      return NextResponse.json({ error: `ไฟล์ ${f.name} ไม่ใช่ JPG หรือ PNG (G2)` }, { status: 400 });
    }
    if (f.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: `ไฟล์ ${f.name} ใหญ่เกิน 5 MB (G2)` }, { status: 400 });
    }
    const buf = Buffer.from(await f.arrayBuffer());
    const info = imageInfo(buf);
    if (!info) {
      return NextResponse.json({ error: `เนื้อไฟล์ ${f.name} ไม่ใช่ภาพ JPG/PNG ที่ถูกต้อง (G2)` }, { status: 400 });
    }
    const mime = info.type === "png" ? "image/png" : "image/jpeg";
    parsedFiles.push({ name: f.name, width: info.width, height: info.height, buf, mime });
  }

  // G6: Queue cap for normal batches (P + n <= 200)
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (!urgent) {
      // One batch at a time, or two batches could both see room for the last places (G6, DESIGN.md).
      await client.query("SELECT pg_advisory_xact_lock(101006)");
      const pRes = await client.query(
        "SELECT COUNT(*)::int AS p FROM items WHERE urgent = FALSE AND status IN ('QUEUED', 'PROCESSING')"
      );
      const P = pRes.rows[0].p;
      const n = parsedFiles.length;
      if (P + n > MAX_NORMAL_PENDING) {
        await client.query("ROLLBACK");
        const retryAfter = Math.max(60, Math.ceil((P + n - MAX_NORMAL_PENDING) / 8) * 60);
        return new NextResponse(
          JSON.stringify({
            error: `คิวงานปกติเต็ม (${P} + ${n} > ${MAX_NORMAL_PENDING}) กรุณาลองใหม่ใน ${retryAfter} วินาที (G6)`,
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": String(retryAfter),
            },
          }
        );
      }
    }

    if (process.env.AUTO_LOGIN_USER) { // AUTO_CLEAR_ON_SUBMIT (same tx client, non-blocking DELETE)
      await client.query("DELETE FROM overrides");
      await client.query("DELETE FROM items");
      await client.query("UPDATE dispatcher_state SET paused = FALSE, consecutive_urgent = 0, next_seq = 1 WHERE id = 1");
    }
  const batchId = crypto.randomBytes(6).toString("hex");
    const inserted = [];
    for (const pf of parsedFiles) {
      const r = await client.query(
        `INSERT INTO items (batch_id, item_name, unit, urgent, status, width, height, image_data, image_mime, submitted_by)
         VALUES ($1, $2, $3, $4, 'QUEUED', $5, $6, $7, $8, $9)
         RETURNING id, item_name, status`,
        [batchId, pf.name, user.unit, urgent, pf.width, pf.height, pf.buf, pf.mime, user.username]
      );
      inserted.push(r.rows[0]);
    }
    await client.query("COMMIT");
    return NextResponse.json({ batch_id: batchId, count: inserted.length, items: inserted }, { status: 201 });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 });
  } finally {
    client.release();
  }
}
