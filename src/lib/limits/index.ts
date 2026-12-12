import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { DailyCeilingError, RateLimitError } from "@/lib/errors";
import { logger } from "@/lib/logger";

export async function consumeUserRateLimitToken(
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  const env = getEnv();
  const capacity = env.RATE_LIMIT_CAPACITY;
  const refillPerSec = env.RATE_LIMIT_REFILL_PER_SEC;

  const result = await prisma.$transaction(async (tx) => {
    // Lock user row to serialize bucket updates for the same user
    await tx.user.update({
      where: { id: userId },
      data: { updatedAt: now },
      select: { id: true },
    });

    const existing = await tx.rateLimitBucket.findUnique({
      where: { userId },
    });

    if (!existing) {
      await tx.rateLimitBucket.create({
        data: {
          userId,
          tokens: Math.max(0, capacity - 1),
          lastRefillAt: now,
        },
      });
      return { allowed: true as const, retryAfterSeconds: 0 };
    }

    const elapsedSec = Math.max(
      0,
      (now.getTime() - existing.lastRefillAt.getTime()) / 1000,
    );
    const refilled = Math.min(capacity, existing.tokens + elapsedSec * refillPerSec);

    if (refilled < 1) {
      const needed = 1 - refilled;
      const retryAfterSeconds = Math.max(1, Math.ceil(needed / refillPerSec));
      await tx.rateLimitBucket.update({
        where: { userId },
        data: {
          tokens: refilled,
          lastRefillAt: now,
        },
      });
      return { allowed: false as const, retryAfterSeconds };
    }

    await tx.rateLimitBucket.update({
      where: { userId },
      data: {
        tokens: refilled - 1,
        lastRefillAt: now,
      },
    });
    return { allowed: true as const, retryAfterSeconds: 0 };
  });

  if (!result.allowed) {
    throw new RateLimitError(result.retryAfterSeconds);
  }
}

export async function assertDailySpendWithinCeiling(
  additionalCostCredits: number,
  now: Date = new Date(),
): Promise<void> {
  const env = getEnv();
  const utcDayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );

  const agg = await prisma.job.aggregate({
    _sum: { costCredits: true },
    where: {
      createdAt: { gte: utcDayStart },
      OR: [{ status: { not: "FAILED" } }, { submittedAt: { not: null } }],
    },
  });

  const usedToday = agg._sum.costCredits ?? 0;
  if (usedToday + additionalCostCredits > env.DAILY_SPEND_CEILING_CREDITS) {
    logger.warn({
      event: "daily_spend_ceiling_reached",
      used_today: usedToday,
      requested_cost: additionalCostCredits,
      ceiling: env.DAILY_SPEND_CEILING_CREDITS,
    });
    throw new DailyCeilingError();
  }
}
