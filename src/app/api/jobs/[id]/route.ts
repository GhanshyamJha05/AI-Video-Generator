import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { handleRouteError } from "@/lib/http";
import { syncJobById } from "@/lib/jobs/service";

export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { id } = await ctx.params;
    const job = await syncJobById(id, auth.userId);
    const balance = await getDerivedBalance(prisma, auth.userId);
    return NextResponse.json({ job, balance });
  } catch (err) {
    return handleRouteError(err);
  }
}
