import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/auth/password";
import {
  appendCreditGrant,
  appendJobDebitInTx,
  appendJobRefundOnceInTx,
  getDerivedBalance,
} from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { resetEnvCacheForTests } from "@/lib/env";
import { initTestDatabase } from "../helpers/test-env";

describe("append-only credit ledger", () => {
  beforeAll(() => {
    resetEnvCacheForTests();
    initTestDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("derives balance as sum of deltas and prevents duplicate refunds per job", async () => {
    const user = await prisma.user.create({
      data: {
        email: `ledger-${Date.now()}@example.com`,
        passwordHash: hashPassword("password123"),
      },
    });

    await appendCreditGrant(prisma, {
      userId: user.id,
      delta: 100,
      reason: "INITIAL_GRANT",
      note: "Initial test balance",
    });
    expect(await getDerivedBalance(prisma, user.id)).toBe(100);

    const job = await prisma.job.create({
      data: {
        userId: user.id,
        idempotencyKey: `idem-${Date.now()}`,
        status: "QUEUED",
        originalPrompt: "test prompt",
        finalPrompt: "test prompt",
        aspectRatio: "RATIO_16_9",
        resolution: "RES_480P",
        durationSeconds: 5,
        costCredits: 10,
        providerName: "mock",
        modelEndpointId: "mock/seedance-fast-t2v",
      },
    });

    await prisma.$transaction(async (tx) => {
      await appendJobDebitInTx(tx, {
        userId: user.id,
        jobId: job.id,
        costCredits: 10,
      });
    });
    expect(await getDerivedBalance(prisma, user.id)).toBe(90);

    const firstRefund = await prisma.$transaction(async (tx) =>
      appendJobRefundOnceInTx(tx, {
        userId: user.id,
        jobId: job.id,
        costCredits: 10,
      }),
    );
    expect(firstRefund).toBe(true);
    expect(await getDerivedBalance(prisma, user.id)).toBe(100);

    // Second refund attempt for the same job must be a no-op
    const secondRefund = await prisma.$transaction(async (tx) =>
      appendJobRefundOnceInTx(tx, {
        userId: user.id,
        jobId: job.id,
        costCredits: 10,
      }),
    );
    expect(secondRefund).toBe(false);
    expect(await getDerivedBalance(prisma, user.id)).toBe(100);
  });
});
