import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { handleRouteError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const balance = await getDerivedBalance(prisma, auth.userId);
    return NextResponse.json({
      user: {
        id: auth.userId,
        email: auth.email,
        balance,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
