import { timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { UnauthorizedError } from "@/lib/errors";
import { handleRouteError } from "@/lib/http";
import { reapStuckJobs } from "@/lib/jobs/service";

export async function POST(request: NextRequest) {
  try {
    const env = getEnv();
    const authHeader = request.headers.get("authorization") ?? "";
    const prefix = "Bearer ";
    if (!authHeader.startsWith(prefix)) {
      throw new UnauthorizedError("Missing bearer token");
    }
    const provided = authHeader.slice(prefix.length);
    const providedBuf = Buffer.from(provided, "utf8");
    const expectedBuf = Buffer.from(env.INTERNAL_CRON_SECRET, "utf8");
    if (
      providedBuf.length !== expectedBuf.length ||
      !timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new UnauthorizedError("Invalid internal cron token");
    }

    const reaped = await reapStuckJobs();
    return NextResponse.json({ ok: true, reaped });
  } catch (err) {
    return handleRouteError(err);
  }
}
