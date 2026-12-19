import { NextResponse } from "next/server";
import { ensureDb } from "../../../../lib/db.js";
import { getSession } from "../../../../lib/auth.js";
import { bangkokToday } from "../../../../lib/rules.js";
import { buildReportRows } from "../route.js";

export async function GET(req) {
  await ensureDb();
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  if (user.role !== "reviewer") {
    return NextResponse.json({ error: "เฉพาะผู้ตรวจทานเท่านั้น (G12)" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const dateStr = searchParams.get("date") || bangkokToday();
  const rows = await buildReportRows(dateStr);

  // G11 exact column order: date,unit,total,ok,warn,alert,invalid,error,ok_rate
  const lines = ["date,unit,total,ok,warn,alert,invalid,error,ok_rate"];
  for (const r of rows) {
    lines.push(
      `${r.date},${r.unit},${r.total},${r.ok},${r.warn},${r.alert},${r.invalid},${r.error},${r.ok_rate}`
    );
  }
  return new NextResponse(lines.join("\n") + "\n", {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="coolercheck-report-${dateStr}.csv"`,
    },
  });
}
