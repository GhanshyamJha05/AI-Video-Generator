import { NextResponse } from "next/server";
import {
  buildSessionCookieHeaderOptions,
  createSessionToken,
  ensureDemoUser,
} from "@/lib/auth/session";
import { getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { UnauthorizedError } from "@/lib/errors";
import { handleRouteError } from "@/lib/http";

export async function POST(request: Request) {
  try {
    const env = getEnv();
    if (!env.ENABLE_DEMO_AUTH) {
      throw new UnauthorizedError("Demo login is disabled");
    }

    const user = await ensureDemoUser();
    const balance = await getDerivedBalance(prisma, user.id);
    const token = createSessionToken(user.id);
    const res = NextResponse.json({
      user: { id: user.id, email: user.email, balance },
    });
    res.cookies.set(buildSessionCookieHeaderOptions(token, request));
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}
