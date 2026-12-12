import { type NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handleRouteError } from "@/lib/http";
import { syncJobById } from "@/lib/jobs/service";
import { logger } from "@/lib/logger";
import { verifyAndParseFalWebhook } from "@/lib/providers/fal-webhook";

export async function POST(request: NextRequest) {
  try {
    const rawBuffer = await request.arrayBuffer();
    const rawBytes = new Uint8Array(rawBuffer);

    const event = await verifyAndParseFalWebhook(rawBytes, request.headers);

    const job = await prisma.job.findUnique({
      where: { providerJobId: event.request_id },
      select: { id: true, status: true, attempt: true },
    });

    if (!job) {
      logger.warn({
        event: "webhook_unknown_job",
        provider_job_id: event.request_id,
      });
      return NextResponse.json({ ok: true, ignored: true });
    }

    logger.info({
      event: "webhook_received",
      job_id: job.id,
      provider_job_id: event.request_id,
      attempt: job.attempt,
      webhook_status: event.status,
    });

    // Never trust webhook body alone to mark SUCCEEDED; always reconcile via provider APIs
    const synced = await syncJobById(job.id);
    return NextResponse.json({
      ok: true,
      jobId: synced.id,
      status: synced.status,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
