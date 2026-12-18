import { NextResponse } from "next/server";
import { COOKIE_NAME } from "../../../../lib/auth.js";

export async function POST() {
  const resp = NextResponse.json({ ok: true });
  resp.cookies.set(COOKIE_NAME, "", { httpOnly: true, path: "/", maxAge: 0 });
  return resp;
}
