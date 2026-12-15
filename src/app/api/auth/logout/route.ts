import { NextResponse } from "next/server";
import { buildClearSessionCookieHeaderOptions } from "@/lib/auth/session";

export async function POST(request: Request) {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(buildClearSessionCookieHeaderOptions(request));
  return res;
}
