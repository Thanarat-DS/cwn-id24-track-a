import { NextResponse } from "next/server";
import { pool, ensureDb } from "../../../../lib/db.js";

function checkTestApi(req) {
  if (process.env.ENABLE_TEST_API !== "1") return false;
  const key = req.headers.get("x-test-key");
  return key && key === (process.env.TEST_KEY || "hw-test-key");
}

export async function POST(req) {
  if (!checkTestApi(req)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  await ensureDb();
  // Item ids keep counting up: work still in flight must not write its result into a new item.
  await pool.query("TRUNCATE TABLE overrides, items, upstream_stats CONTINUE IDENTITY CASCADE");
  await pool.query(
    "UPDATE dispatcher_state SET paused = FALSE, consecutive_urgent = 0, next_seq = 1 WHERE id = 1"
  );
  return NextResponse.json({ ok: true });
}
