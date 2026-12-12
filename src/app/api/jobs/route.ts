import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { handleRouteError } from "@/lib/http";
import { createAndSubmitJob, listUserJobs } from "@/lib/jobs/service";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const jobs = await listUserJobs(auth.userId);
    const balance = await getDerivedBalance(prisma, auth.userId);
    return NextResponse.json({ jobs, balance });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const body = (await request.json()) as unknown;
    const job = await createAndSubmitJob(auth.userId, body);
    const balance = await getDerivedBalance(prisma, auth.userId);
    return NextResponse.json({ job, balance }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
