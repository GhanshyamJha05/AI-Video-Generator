import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { UnauthorizedError } from "@/lib/errors";
import { hashPassword } from "@/lib/auth/password";

export const SESSION_COOKIE_NAME = "clipforge_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

interface SessionPayload {
  userId: string;
  iat: number;
  exp: number;
}

export interface AuthUser {
  userId: string;
  email: string;
}

function signPayload(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");
}

export function createSessionToken(userId: string, nowSeconds?: number): string {
  const env = getEnv();
  const iat = nowSeconds ?? Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    userId,
    iat,
    exp: iat + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(encoded, env.AUTH_SECRET);
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string,
  nowSeconds?: number,
): SessionPayload | null {
  const env = getEnv();
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0) {
    return null;
  }
  const encoded = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!encoded || !providedSig) {
    return null;
  }

  const expectedSig = signPayload(encoded, env.AUTH_SECRET);
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as unknown;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof (parsed as SessionPayload).userId !== "string" ||
      typeof (parsed as SessionPayload).iat !== "number" ||
      typeof (parsed as SessionPayload).exp !== "number"
    ) {
      return null;
    }
    const payload = parsed as SessionPayload;
    const now = nowSeconds ?? Math.floor(Date.now() / 1000);
    if (payload.exp <= now) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function isSecureRequest(request?: Request): boolean {
  if (!request) {
    return getEnv().NODE_ENV === "production";
  }
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim().toLowerCase() === "https";
  }
  return request.url.startsWith("https://");
}

export function buildSessionCookieHeaderOptions(
  token: string,
  request?: Request,
) {
  return {
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: isSecureRequest(request),
    maxAge: SESSION_TTL_SECONDS,
  };
}

export function buildClearSessionCookieHeaderOptions(request?: Request) {
  return {
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: isSecureRequest(request),
    maxAge: 0,
  };
}

async function resolveSessionUser(
  rawToken: string | undefined,
): Promise<AuthUser | null> {
  if (!rawToken) {
    return null;
  }
  const payload = verifySessionToken(rawToken);
  if (!payload) {
    return null;
  }
  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, email: true },
  });
  return user ? { userId: user.id, email: user.email } : null;
}

export async function getSessionUserFromCookies(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  return resolveSessionUser(cookieStore.get(SESSION_COOKIE_NAME)?.value);
}

export async function requireAuth(request?: NextRequest): Promise<AuthUser> {
  const rawToken = request
    ? request.cookies.get(SESSION_COOKIE_NAME)?.value
    : (await cookies()).get(SESSION_COOKIE_NAME)?.value;

  if (!rawToken) {
    throw new UnauthorizedError("Authentication required");
  }
  const user = await resolveSessionUser(rawToken);
  if (!user) {
    throw new UnauthorizedError("Invalid or expired session");
  }
  return user;
}

export async function ensureDemoUser(): Promise<{ id: string; email: string }> {
  const env = getEnv();
  const email = "demo@clipforge.local";
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true },
  });
  if (existing) {
    return existing;
  }

  return prisma.$transaction(async (tx) => {
    const again = await tx.user.findUnique({
      where: { email },
      select: { id: true, email: true },
    });
    if (again) {
      return again;
    }
    const created = await tx.user.create({
      data: {
        email,
        passwordHash: hashPassword("clipforge-demo-password"),
      },
      select: { id: true, email: true },
    });
    await tx.creditLedger.create({
      data: {
        userId: created.id,
        delta: env.INITIAL_USER_CREDITS,
        reason: "INITIAL_GRANT",
        note: "Initial demo account grant",
      },
    });
    return created;
  });
}
