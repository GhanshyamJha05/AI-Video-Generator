import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { handleRouteError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const [balance, entries] = await Promise.all([
      getDerivedBalance(prisma, auth.userId),
      prisma.creditLedger.findMany({
        where: { userId: auth.userId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 30,
        select: {
          id: true,
          jobId: true,
          delta: true,
          reason: true,
          note: true,
          createdAt: true,
        },
      }),
    ]);

    return NextResponse.json({
      balance,
      entries: entries.map((e) => ({
        ...e,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
