import type { Job, JobStatus } from "@prisma/client";
import { appendJobDebitInTx, appendJobRefundOnceInTx, getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import {
  calculateJobCostCredits,
  type CreateJobInput,
  createJobRequestSchema,
  type JobDto,
  serializeJob,
  toPrismaAspectRatio,
  toPrismaResolution,
} from "@/lib/domain/types";
import { getEnv } from "@/lib/env";
import {
  InsufficientCreditsError,
  ModerationRejectedError,
  NotFoundError,
  ProviderError,
} from "@/lib/errors";
import { downloadProviderVideo } from "@/lib/jobs/download";
import { classifyError, computeBackoffMs } from "@/lib/jobs/retry";
import { isTerminalStatus } from "@/lib/jobs/state-machine";
import { assertDailySpendWithinCeiling, consumeUserRateLimitToken } from "@/lib/limits";
import { logger } from "@/lib/logger";
import { moderatePrompt } from "@/lib/moderation";
import { getVideoProvider } from "@/lib/providers";
import { getStorage } from "@/lib/storage";

async function failAndRefundJob(params: {
  jobId: string;
  expectedStatuses: readonly JobStatus[];
  failureCode: string;
  failureReason: string;
  providerJobId?: string | null;
  attempt?: number;
  latency?: number;
}): Promise<boolean> {
  const now = new Date();
  const transitioned = await prisma.$transaction(async (tx) => {
    const job = await tx.job.findUnique({
      where: { id: params.jobId },
      select: {
        id: true,
        userId: true,
        costCredits: true,
        status: true,
        providerJobId: true,
        attempt: true,
      },
    });
    if (!job || isTerminalStatus(job.status) || !params.expectedStatuses.includes(job.status)) {
      return null;
    }

    const updated = await tx.job.updateMany({
      where: { id: job.id, status: job.status },
      data: {
        status: "FAILED",
        failureCode: params.failureCode,
        failureReason: params.failureReason,
        lastError: params.failureReason,
        nextRetryAt: null,
        completedAt: now,
      },
    });
    if (updated.count !== 1) {
      return null;
    }

    const refunded = await appendJobRefundOnceInTx(tx, {
      userId: job.userId,
      jobId: job.id,
      costCredits: job.costCredits,
      note: `Refund (${params.failureCode}): ${params.failureReason}`,
    });

    return {
      userId: job.userId,
      providerJobId: params.providerJobId ?? job.providerJobId,
      attempt: params.attempt ?? job.attempt,
      refunded,
    };
  });

  if (!transitioned) {
    return false;
  }

  try {
    await getStorage().deleteByJobId(params.jobId);
  } catch (err) {
    logger.warn({
      event: "storage_cleanup_failed",
      job_id: params.jobId,
      provider_job_id: transitioned.providerJobId,
      attempt: transitioned.attempt,
      error: err instanceof Error ? err.message : "unknown",
    });
  }

  logger.info({
    event: "job_failed",
    job_id: params.jobId,
    provider_job_id: transitioned.providerJobId,
    attempt: transitioned.attempt,
    latency: params.latency ?? null,
    failure_code: params.failureCode,
    failure_reason: params.failureReason,
    refunded: transitioned.refunded,
  });

  return true;
}

async function dispatchToProvider(job: Job): Promise<void> {
  const provider = getVideoProvider();
  const startMs = Date.now();
  const attemptNumber = job.attempt + 1;

  try {
    const submitResult = await provider.submit({
      jobId: job.id,
      prompt: job.finalPrompt,
      aspectRatio:
        job.aspectRatio === "RATIO_16_9"
          ? "16:9"
          : job.aspectRatio === "RATIO_9_16"
            ? "9:16"
            : "1:1",
      resolution: job.resolution === "RES_720P" ? "720p" : "480p",
      durationSeconds: job.durationSeconds,
    });
    const latency = Date.now() - startMs;

    const updated = await prisma.job.updateMany({
      where: {
        id: job.id,
        status: "QUEUED",
        providerJobId: null,
      },
      data: {
        providerJobId: submitResult.providerJobId,
        modelEndpointId: submitResult.modelEndpointId,
        submittedAt: new Date(),
        nextRetryAt: null,
        attempt: attemptNumber,
      },
    });

    if (updated.count === 1) {
      logger.info({
        event: "job_submitted",
        job_id: job.id,
        provider_job_id: submitResult.providerJobId,
        attempt: attemptNumber,
        latency,
        model_endpoint_id: submitResult.modelEndpointId,
      });
    }
  } catch (err) {
    const latency = Date.now() - startMs;
    const classified = classifyError(err);

    if (classified.classification === "retryable" && attemptNumber < job.maxAttempts) {
      const backoffMs = computeBackoffMs(attemptNumber, {
        baseMs: 1000,
        maxMs: 30_000,
        jitterFactor: 0.2,
      });
      const nextRetryAt = new Date(Date.now() + backoffMs);

      const updated = await prisma.job.updateMany({
        where: {
          id: job.id,
          status: "QUEUED",
          attempt: job.attempt,
        },
        data: {
          attempt: attemptNumber,
          nextRetryAt,
          lastError: classified.message,
        },
      });

      if (updated.count === 1) {
        logger.warn({
          event: "job_submit_retry_scheduled",
          job_id: job.id,
          provider_job_id: job.providerJobId,
          attempt: attemptNumber,
          latency,
          error_code: classified.code,
          error_message: classified.message,
          next_retry_at: nextRetryAt.toISOString(),
        });
      }
      return;
    }

    await failAndRefundJob({
      jobId: job.id,
      expectedStatuses: ["QUEUED"],
      failureCode: classified.code,
      failureReason: classified.message,
      attempt: attemptNumber,
      latency,
    });
  }
}

export async function finalizeJobDownload(jobId: string): Promise<void> {
  const startMs = Date.now();
  const job = await prisma.job.findUnique({
    where: { id: jobId },
  });
  if (!job || job.status !== "FINALIZING" || !job.providerJobId) {
    return;
  }

  const provider = getVideoProvider();
  const storage = getStorage();

  try {
    const result = await provider.getResult(job.providerJobId);
    const downloaded = await downloadProviderVideo(
      result.videoUrl,
      result.contentType,
    );
    const stored = await storage.put(
      job.id,
      downloaded.bytes,
      downloaded.contentType,
    );

    const latency = Date.now() - startMs;
    const now = new Date();

    const updated = await prisma.job.updateMany({
      where: { id: job.id, status: "FINALIZING" },
      data: {
        status: "SUCCEEDED",
        storageKey: stored.storageKey,
        contentType: stored.contentType,
        fileSizeBytes: stored.fileSizeBytes,
        completedAt: now,
      },
    });

    if (updated.count === 1) {
      logger.info({
        event: "job_succeeded",
        job_id: job.id,
        provider_job_id: job.providerJobId,
        attempt: job.attempt,
        latency,
        storage_key: stored.storageKey,
        file_size_bytes: stored.fileSizeBytes,
      });
    } else {
      // Lost race (e.g. reaper timed it out during slow download): clean up orphan file
      await storage.deleteByJobId(job.id);
    }
  } catch (err) {
    const latency = Date.now() - startMs;
    const classified = classifyError(err);
    await storage.deleteByJobId(job.id).catch(() => undefined);

    await failAndRefundJob({
      jobId: job.id,
      expectedStatuses: ["FINALIZING"],
      failureCode: classified.code,
      failureReason: classified.message,
      providerJobId: job.providerJobId,
      attempt: job.attempt,
      latency,
    });
  }
}

export async function createAndSubmitJob(
  userId: string,
  rawInput: unknown,
): Promise<JobDto> {
  const parsed: CreateJobInput = createJobRequestSchema.parse(rawInput);
  const env = getEnv();
  const provider = getVideoProvider();

  // Fast idempotency check before consuming rate-limit tokens
  const existingFast = await prisma.job.findUnique({
    where: {
      userId_idempotencyKey: {
        userId,
        idempotencyKey: parsed.idempotencyKey,
      },
    },
  });
  if (existingFast) {
    return serializeJob(existingFast);
  }

  const finalPrompt = (parsed.enhancedPrompt?.trim() || parsed.prompt.trim());
  const originalMod = await moderatePrompt(parsed.prompt);
  if (!originalMod.allowed) {
    throw new ModerationRejectedError(
      originalMod.reasons.join("; ") || "Prompt rejected by moderation policy",
      originalMod.reasons,
    );
  }
  if (finalPrompt !== parsed.prompt) {
    const finalMod = await moderatePrompt(finalPrompt);
    if (!finalMod.allowed) {
      throw new ModerationRejectedError(
        finalMod.reasons.join("; ") || "Prompt rejected by moderation policy",
        finalMod.reasons,
      );
    }
  }

  const costCredits = calculateJobCostCredits(
    parsed.resolution,
    parsed.durationSeconds,
  );

  await assertDailySpendWithinCeiling(costCredits);
  await consumeUserRateLimitToken(userId);

  let txResult: { job: Job; created: boolean };
  try {
    txResult = await prisma.$transaction(async (tx) => {
      const now = new Date();
      // Row lock on User serializes concurrent debits for the same user in Postgres & SQLite
      await tx.user.update({
        where: { id: userId },
        data: { updatedAt: now },
        select: { id: true },
      });

      const existing = await tx.job.findUnique({
        where: {
          userId_idempotencyKey: {
            userId,
            idempotencyKey: parsed.idempotencyKey,
          },
        },
      });
      if (existing) {
        return { job: existing, created: false };
      }

      const balance = await getDerivedBalance(tx, userId);
      if (balance < costCredits) {
        throw new InsufficientCreditsError(balance, costCredits);
      }

      const createdJob = await tx.job.create({
        data: {
          userId,
          idempotencyKey: parsed.idempotencyKey,
          status: "QUEUED",
          originalPrompt: parsed.prompt,
          enhancedPrompt: parsed.enhancedPrompt ?? null,
          finalPrompt,
          aspectRatio: toPrismaAspectRatio(parsed.aspectRatio),
          resolution: toPrismaResolution(parsed.resolution),
          durationSeconds: parsed.durationSeconds,
          costCredits,
          providerName: provider.name,
          modelEndpointId: provider.modelEndpointId,
          attempt: 0,
          maxAttempts: env.JOB_MAX_ATTEMPTS,
        },
      });

      await appendJobDebitInTx(tx, {
        userId,
        jobId: createdJob.id,
        costCredits,
      });

      return { job: createdJob, created: true };
    });
  } catch (err) {
    // Handle concurrent unique race cleanly if DB raises P2002 on idempotencyKey
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code: string }).code === "P2002"
    ) {
      const existing = await prisma.job.findUnique({
        where: {
          userId_idempotencyKey: {
            userId,
            idempotencyKey: parsed.idempotencyKey,
          },
        },
      });
      if (existing) {
        return serializeJob(existing);
      }
    }
    throw err;
  }

  if (txResult.created) {
    logger.info({
      event: "job_created",
      job_id: txResult.job.id,
      provider_job_id: null,
      attempt: 0,
      latency: 0,
      cost_credits: costCredits,
      provider: provider.name,
    });
    await dispatchToProvider(txResult.job);
    const refreshed = await prisma.job.findUnique({
      where: { id: txResult.job.id },
    });
    return serializeJob(refreshed ?? txResult.job);
  }

  return serializeJob(txResult.job);
}

async function reapSingleJobIfStuck(job: Job, now: Date): Promise<boolean> {
  const env = getEnv();
  const provider = getVideoProvider();

  if (job.status === "QUEUED") {
    const queueCutoff = new Date(now.getTime() - env.PROVIDER_QUEUE_TIMEOUT_MS);
    if (job.createdAt < queueCutoff) {
      const reaped = await failAndRefundJob({
        jobId: job.id,
        expectedStatuses: ["QUEUED"],
        failureCode: "QUEUE_TIMEOUT",
        failureReason: "Job exceeded maximum provider queue wait time",
        providerJobId: job.providerJobId,
        attempt: job.attempt,
      });
      if (reaped && job.providerJobId && provider.cancel) {
        await provider.cancel(job.providerJobId).catch(() => undefined);
      }
      return reaped;
    }
  }

  if (job.status === "RUNNING") {
    const runningSince = job.runningAt ?? job.submittedAt ?? job.createdAt;
    const runCutoff = new Date(now.getTime() - env.PROVIDER_MAX_DURATION_MS);
    if (runningSince < runCutoff) {
      const reaped = await failAndRefundJob({
        jobId: job.id,
        expectedStatuses: ["RUNNING"],
        failureCode: "EXECUTION_TIMEOUT",
        failureReason: "Job exceeded maximum provider execution duration",
        providerJobId: job.providerJobId,
        attempt: job.attempt,
      });
      if (reaped && job.providerJobId && provider.cancel) {
        await provider.cancel(job.providerJobId).catch(() => undefined);
      }
      return reaped;
    }
  }

  if (job.status === "FINALIZING") {
    const finalizingSince = job.finalizingAt ?? job.updatedAt;
    const finalizeCutoff = new Date(now.getTime() - env.FINALIZE_TIMEOUT_MS);
    if (finalizingSince < finalizeCutoff) {
      return failAndRefundJob({
        jobId: job.id,
        expectedStatuses: ["FINALIZING"],
        failureCode: "FINALIZE_TIMEOUT",
        failureReason: "Job timed out while saving generated video",
        providerJobId: job.providerJobId,
        attempt: job.attempt,
      });
    }
  }

  return false;
}

export async function reapStuckJobs(now: Date = new Date()): Promise<number> {
  const env = getEnv();
  const queueCutoff = new Date(now.getTime() - env.PROVIDER_QUEUE_TIMEOUT_MS);
  const runCutoff = new Date(now.getTime() - env.PROVIDER_MAX_DURATION_MS);
  const finalizeCutoff = new Date(now.getTime() - env.FINALIZE_TIMEOUT_MS);

  const candidates = await prisma.job.findMany({
    where: {
      OR: [
        { status: "QUEUED", createdAt: { lt: queueCutoff } },
        { status: "RUNNING", runningAt: { lt: runCutoff } },
        { status: "FINALIZING", finalizingAt: { lt: finalizeCutoff } },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: 50,
  });

  let reapedCount = 0;
  for (const job of candidates) {
    const didReap = await reapSingleJobIfStuck(job, now);
    if (didReap) {
      reapedCount += 1;
    }
  }
  return reapedCount;
}

export async function syncJobById(
  jobId: string,
  userId?: string,
): Promise<JobDto> {
  const job = await prisma.job.findFirst({
    where: userId ? { id: jobId, userId } : { id: jobId },
  });
  if (!job) {
    throw new NotFoundError("Job not found");
  }

  if (isTerminalStatus(job.status)) {
    return serializeJob(job);
  }

  const now = new Date();
  const reaped = await reapSingleJobIfStuck(job, now);
  if (reaped) {
    const afterReap = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    return serializeJob(afterReap);
  }

  if (job.status === "QUEUED" && !job.providerJobId) {
    if (!job.nextRetryAt || job.nextRetryAt <= now) {
      await dispatchToProvider(job);
      const afterDispatch = await prisma.job.findUniqueOrThrow({
        where: { id: job.id },
      });
      return serializeJob(afterDispatch);
    }
    return serializeJob(job);
  }

  if (
    job.providerJobId &&
    (job.status === "QUEUED" || job.status === "RUNNING")
  ) {
    const provider = getVideoProvider();
    const startMs = Date.now();
    try {
      const statusResult = await provider.getStatus(job.providerJobId);
      const latency = Date.now() - startMs;

      if (statusResult.state === "IN_PROGRESS" && job.status === "QUEUED") {
        const updated = await prisma.job.updateMany({
          where: { id: job.id, status: "QUEUED" },
          data: { status: "RUNNING", runningAt: new Date() },
        });
        if (updated.count === 1) {
          logger.info({
            event: "job_running",
            job_id: job.id,
            provider_job_id: job.providerJobId,
            attempt: job.attempt,
            latency,
          });
        }
      } else if (statusResult.state === "FAILED") {
        const classified = classifyError(
          new ProviderError(statusResult.errorMessage, {
            errorType: statusResult.errorCode,
            statusCode: statusResult.retryable ? 503 : 422,
          }),
        );
        if (classified.classification === "retryable" && job.attempt < job.maxAttempts) {
          const backoffMs = computeBackoffMs(job.attempt, {
            baseMs: 1000,
            maxMs: 30_000,
            jitterFactor: 0.2,
          });
          const nextRetryAt = new Date(Date.now() + backoffMs);
          await prisma.job.updateMany({
            where: { id: job.id, status: job.status, providerJobId: job.providerJobId },
            data: {
              status: "QUEUED",
              providerJobId: null,
              nextRetryAt,
              lastError: classified.message,
            },
          });
          logger.warn({
            event: "job_run_retry_scheduled",
            job_id: job.id,
            provider_job_id: job.providerJobId,
            attempt: job.attempt,
            latency,
            error_code: classified.code,
            error_message: classified.message,
          });
        } else {
          await failAndRefundJob({
            jobId: job.id,
            expectedStatuses: ["QUEUED", "RUNNING"],
            failureCode: classified.code,
            failureReason: classified.message,
            providerJobId: job.providerJobId,
            attempt: job.attempt,
            latency,
          });
        }
      } else if (statusResult.state === "COMPLETED") {
        const lock = await prisma.job.updateMany({
          where: { id: job.id, status: { in: ["QUEUED", "RUNNING"] } },
          data: {
            status: "FINALIZING",
            runningAt: job.runningAt ?? new Date(),
            finalizingAt: new Date(),
          },
        });
        if (lock.count === 1) {
          logger.info({
            event: "job_finalizing",
            job_id: job.id,
            provider_job_id: job.providerJobId,
            attempt: job.attempt,
            latency,
          });
          await finalizeJobDownload(job.id);
        }
      }
    } catch (err) {
      const latency = Date.now() - startMs;
      const classified = classifyError(err);
      logger.warn({
        event: "job_status_poll_error",
        job_id: job.id,
        provider_job_id: job.providerJobId,
        attempt: job.attempt,
        latency,
        classification: classified.classification,
        error_code: classified.code,
        error_message: classified.message,
      });

      if (classified.classification === "terminal") {
        await failAndRefundJob({
          jobId: job.id,
          expectedStatuses: ["QUEUED", "RUNNING"],
          failureCode: classified.code,
          failureReason: classified.message,
          providerJobId: job.providerJobId,
          attempt: job.attempt,
          latency,
        });
      }
    }
  }

  const latest = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
  return serializeJob(latest);
}

export async function listUserJobs(userId: string): Promise<JobDto[]> {
  await reapStuckJobs().catch(() => 0);
  const jobs = await prisma.job.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 50,
  });
  return jobs.map(serializeJob);
}

export async function getOwnedJobOrThrow(
  jobId: string,
  userId: string,
): Promise<Job> {
  const job = await prisma.job.findFirst({
    where: { id: jobId, userId },
  });
  if (!job) {
    throw new NotFoundError("Job not found");
  }
  return job;
}
