import { NextResponse } from "next/server";
import { pool, ensureDb } from "../../../../../lib/db.js";
import { getSession } from "../../../../../lib/auth.js";

export async function GET(_req, context) {
  await ensureDb();
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (user.role === "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const { id } = await context.params;
  const itemId = Number(id);
  const res = await pool.query(
    "SELECT unit, image_data, image_mime FROM items WHERE id = $1",
    [itemId]
  );
  const row = res.rows[0];
  if (!row || !row.image_data) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (user.role === "staff" && row.unit !== user.unit) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  return new NextResponse(row.image_data, {
    status: 200,
    headers: {
      "Content-Type": row.image_mime || "image/png",
      "Cache-Control": "private, max-age=60",
    },
  });
}
