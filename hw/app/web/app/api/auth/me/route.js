import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth.js";

export async function GET() {
  const user = await getSession();
  const stamp = {
    tag: process.env.STUDENT_TAG || "hw-24a-l278mu",
    aiMode: process.env.AI_MODE || "mock",
    commit: process.env.GIT_COMMIT_SHORT || "dev",
    instanceId: process.env.VAST_INSTANCE_ID || "",
    utc: new Date().toISOString(),
  };
  return NextResponse.json({
    user,
    stamp,
    autoLogin: Boolean(process.env.AUTO_LOGIN_USER),
  });
}
