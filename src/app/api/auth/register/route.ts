import { NextResponse } from "next/server";
import { z } from "zod";
import { hashPassword } from "@/lib/auth/password";
import {
  buildSessionCookieHeaderOptions,
  createSessionToken,
} from "@/lib/auth/session";
import { appendCreditGrant, getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { ValidationError } from "@/lib/errors";
import { handleRouteError } from "@/lib/http";

const registerSchema = z.object({
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as unknown;
    const parsed = registerSchema.parse(body);
    const env = getEnv();

    const existing = await prisma.user.findUnique({
      where: { email: parsed.email },
      select: { id: true },
    });
    if (existing) {
      throw new ValidationError("An account with this email already exists");
    }

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: parsed.email,
          passwordHash: hashPassword(parsed.password),
        },
        select: { id: true, email: true },
      });
      await appendCreditGrant(tx, {
        userId: created.id,
        delta: env.INITIAL_USER_CREDITS,
        reason: "INITIAL_GRANT",
        note: "Welcome credit grant",
      });
      return created;
    });

    const balance = await getDerivedBalance(prisma, user.id);
    const token = createSessionToken(user.id);
    const res = NextResponse.json(
      { user: { id: user.id, email: user.email, balance } },
      { status: 201 },
    );
    res.cookies.set(buildSessionCookieHeaderOptions(token, request));
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}
