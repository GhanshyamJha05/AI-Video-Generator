import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyPassword } from "@/lib/auth/password";
import {
  buildSessionCookieHeaderOptions,
  createSessionToken,
} from "@/lib/auth/session";
import { getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { UnauthorizedError } from "@/lib/errors";
import { handleRouteError } from "@/lib/http";

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as unknown;
    const parsed = loginSchema.parse(body);

    const user = await prisma.user.findUnique({
      where: { email: parsed.email },
      select: { id: true, email: true, passwordHash: true },
    });

    if (!user || !verifyPassword(parsed.password, user.passwordHash)) {
      throw new UnauthorizedError("Invalid email or password");
    }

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
