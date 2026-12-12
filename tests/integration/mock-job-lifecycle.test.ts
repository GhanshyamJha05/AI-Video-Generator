import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/auth/password";
import { appendCreditGrant, getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { resetEnvCacheForTests } from "@/lib/env";
import {
  createAndSubmitJob,
  reapStuckJobs,
  syncJobById,
} from "@/lib/jobs/service";
import { setVideoProviderForTests } from "@/lib/providers";
import { MockVideoProvider } from "@/lib/providers/mock";
import { getStorage, resetStorageForTests } from "@/lib/storage";
import { cleanupTestStorage, initTestDatabase } from "../helpers/test-env";

describe("mock job lifecycle integration", () => {
  let fakeNowMs = 1_700_000_000_000;

  beforeAll(() => {
    resetEnvCacheForTests();
    resetStorageForTests();
    initTestDatabase();
  });

  beforeEach(() => {
    fakeNowMs = 1_700_000_000_000;
    cleanupTestStorage();
    resetStorageForTests();
    setVideoProviderForTests(
      new MockVideoProvider({
        queuedMs: 1000,
        runningMs: 1000,
        now: () => fakeNowMs,
      }),
    );
  });

  afterAll(async () => {
    setVideoProviderForTests(null);
    cleanupTestStorage();
    await prisma.$disconnect();
  });

  async function createUserWithCredits(credits = 100) {
    const user = await prisma.user.create({
      data: {
        email: `int-${Date.now()}-${Math.random()}@example.com`,
        passwordHash: hashPassword("password123"),
      },
    });
    await appendCreditGrant(prisma, {
      userId: user.id,
      delta: credits,
      reason: "INITIAL_GRANT",
    });
    return user;
  }

  it("runs mock happy path queued -> running -> succeeded and stores playable mp4", async () => {
    const user = await createUserWithCredits(100);
    const idempotencyKey = `happy-${Date.now()}`;

    const created = await createAndSubmitJob(user.id, {
      prompt: "Ocean waves crashing on basalt cliffs at golden hour",
      aspectRatio: "16:9",
      resolution: "480p",
      durationSeconds: 5,
      idempotencyKey,
    });

    expect(created.status).toBe("queued");
    expect(created.costCredits).toBe(10);
    expect(created.providerJobId).toBeTruthy();
    expect(await getDerivedBalance(prisma, user.id)).toBe(90);

    // Duplicate submit with same idempotencyKey does not double-charge
    const duplicate = await createAndSubmitJob(user.id, {
      prompt: "Ocean waves crashing on basalt cliffs at golden hour",
      aspectRatio: "16:9",
      resolution: "480p",
      durationSeconds: 5,
      idempotencyKey,
    });
    expect(duplicate.id).toBe(created.id);
    expect(await getDerivedBalance(prisma, user.id)).toBe(90);

    // Poll while in queue -> still queued
    fakeNowMs += 500;
    const stillQueued = await syncJobById(created.id, user.id);
    expect(stillQueued.status).toBe("queued");

    // Advance past queuedMs -> running
    fakeNowMs += 700;
    const running = await syncJobById(created.id, user.id);
    expect(running.status).toBe("running");

    // Advance past queuedMs + runningMs -> succeeded & downloaded to storage
    fakeNowMs += 1200;
    const succeeded = await syncJobById(created.id, user.id);
    expect(succeeded.status).toBe("succeeded");
    expect(succeeded.videoUrl).toBe(`/api/jobs/${created.id}/video`);
    expect(succeeded.fileSizeBytes).toBeGreaterThan(500);

    const stored = await getStorage().read(`${created.id}.mp4`);
    expect(stored).not.toBeNull();
    expect(stored!.byteLength).toBe(succeeded.fileSizeBytes);
    expect(await getDerivedBalance(prisma, user.id)).toBe(90);
  });

  it("handles provider failure and refunds credit exactly once", async () => {
    const user = await createUserWithCredits(50);

    const created = await createAndSubmitJob(user.id, {
      prompt: "A stormy lighthouse [MOCK_RUN_FAIL]",
      aspectRatio: "9:16",
      resolution: "720p",
      durationSeconds: 5,
      idempotencyKey: `fail-${Date.now()}`,
    });

    expect(created.status).toBe("queued");
    expect(created.costCredits).toBe(20);
    expect(await getDerivedBalance(prisma, user.id)).toBe(30);

    // Advance past queuedMs -> running
    fakeNowMs += 1200;
    const running = await syncJobById(created.id, user.id);
    expect(running.status).toBe("running");

    // Advance past completion -> provider reports FAILED -> job fails and refunds once
    fakeNowMs += 1200;
    const failed = await syncJobById(created.id, user.id);
    expect(failed.status).toBe("failed");
    expect(failed.failureReason).toContain("Mock provider failed");
    expect(await getDerivedBalance(prisma, user.id)).toBe(50);

    // Duplicate poll must not double-refund
    const polledAgain = await syncJobById(created.id, user.id);
    expect(polledAgain.status).toBe("failed");
    expect(await getDerivedBalance(prisma, user.id)).toBe(50);

    // Ensure no stored file exists for failed job
    expect(await getStorage().exists(`${created.id}.mp4`)).toBe(false);
  });

  it("reaps stuck running jobs past PROVIDER_MAX_DURATION_MS and refunds once", async () => {
    const user = await createUserWithCredits(40);
    const created = await createAndSubmitJob(user.id, {
      prompt: "Slow floating lantern",
      aspectRatio: "1:1",
      resolution: "480p",
      durationSeconds: 5,
      idempotencyKey: `stuck-${Date.now()}`,
    });

    fakeNowMs += 1200;
    const running = await syncJobById(created.id, user.id);
    expect(running.status).toBe("running");
    expect(await getDerivedBalance(prisma, user.id)).toBe(30);

    const future = new Date(Date.now() + 400_000);
    const reaped = await reapStuckJobs(future);
    expect(reaped).toBeGreaterThanOrEqual(1);

    const afterReap = await syncJobById(created.id, user.id);
    expect(afterReap.status).toBe("failed");
    expect(afterReap.failureCode).toBe("EXECUTION_TIMEOUT");
    expect(await getDerivedBalance(prisma, user.id)).toBe(40);
  });
});
