import type { CreditReason, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

type DbClient = Prisma.TransactionClient | typeof prisma;

export async function getDerivedBalance(
  db: DbClient,
  userId: string,
): Promise<number> {
  const agg = await db.creditLedger.aggregate({
    _sum: { delta: true },
    where: { userId },
  });
  return agg._sum.delta ?? 0;
}

export async function appendCreditGrant(
  db: DbClient,
  params: {
    userId: string;
    delta: number;
    reason: Extract<CreditReason, "INITIAL_GRANT" | "ADMIN_ADJUSTMENT">;
    note?: string;
  },
): Promise<void> {
  if (!Number.isInteger(params.delta) || params.delta === 0) {
    throw new Error("Credit delta must be a non-zero integer");
  }
  await db.creditLedger.create({
    data: {
      userId: params.userId,
      delta: params.delta,
      reason: params.reason,
      note: params.note ?? null,
    },
  });
}

export async function appendJobDebitInTx(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    jobId: string;
    costCredits: number;
  },
): Promise<void> {
  if (!Number.isInteger(params.costCredits) || params.costCredits <= 0) {
    throw new Error("Job costCredits must be a positive integer");
  }
  await tx.creditLedger.create({
    data: {
      userId: params.userId,
      jobId: params.jobId,
      delta: -params.costCredits,
      reason: "JOB_DEBIT",
      note: `Debit for job ${params.jobId}`,
    },
  });
}

export async function appendJobRefundOnceInTx(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    jobId: string;
    costCredits: number;
    note?: string;
  },
): Promise<boolean> {
  if (!Number.isInteger(params.costCredits) || params.costCredits <= 0) {
    throw new Error("Refund costCredits must be a positive integer");
  }
  // Defense in depth: check first in addition to @@unique([jobId, reason])
  const existing = await tx.creditLedger.findUnique({
    where: {
      jobId_reason: {
        jobId: params.jobId,
        reason: "JOB_REFUND",
      },
    },
    select: { id: true },
  });
  if (existing) {
    return false;
  }

  await tx.creditLedger.create({
    data: {
      userId: params.userId,
      jobId: params.jobId,
      delta: params.costCredits,
      reason: "JOB_REFUND",
      note: params.note ?? `Refund for failed job ${params.jobId}`,
    },
  });
  return true;
}
