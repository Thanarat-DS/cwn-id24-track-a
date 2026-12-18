import { NextResponse } from "next/server";
import { ensureDb } from "../../../lib/db.js";
import { startDispatcher } from "../../../lib/dispatcher.js";

export async function GET() {
  try {
    await ensureDb();
    startDispatcher();
    return NextResponse.json({ status: "ok" });
  } catch (err) {
    return NextResponse.json({ status: "error", error: String(err.message || err) }, { status: 500 });
  }
}
