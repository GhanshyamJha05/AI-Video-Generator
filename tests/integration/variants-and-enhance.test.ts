import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/auth/password";
import { appendCreditGrant } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import {
  ASPECT_RATIOS,
  RESOLUTIONS,
  calculateJobCostCredits,
} from "@/lib/domain/types";
import { resetEnvCacheForTests } from "@/lib/env";
import { createAndSubmitJob, listUserJobs, syncJobById } from "@/lib/jobs/service";
import { setVideoProviderForTests } from "@/lib/providers";
import { MockVideoProvider } from "@/lib/providers/mock";
import { cleanupTestStorage, initTestDatabase } from "../helpers/test-env";

describe("aspect ratios, resolutions, and enhanced prompt persistence", () => {
  let fakeNowMs = 1_700_000_000_000;

  beforeAll(() => {
    resetEnvCacheForTests();
    initTestDatabase();
  });

  beforeEach(() => {
    fakeNowMs = 1_700_000_000_000;
    cleanupTestStorage();
    setVideoProviderForTests(
      new MockVideoProvider({
        queuedMs: 500,
        runningMs: 500,
        now: () => fakeNowMs,
      }),
    );
  });

  afterAll(async () => {
    setVideoProviderForTests(null);
    cleanupTestStorage();
    await prisma.$disconnect();
  });

  it("supports all three aspect ratios and two resolutions and preserves original + enhanced prompts", async () => {
    const user = await prisma.user.create({
      data: {
        email: `m3-${Date.now()}@example.com`,
        passwordHash: hashPassword("password123"),
      },
    });
    await appendCreditGrant(prisma, {
      userId: user.id,
      delta: 500,
      reason: "INITIAL_GRANT",
    });

    for (const aspectRatio of ASPECT_RATIOS) {
      for (const resolution of RESOLUTIONS) {
        const created = await createAndSubmitJob(user.id, {
          prompt: `Original scene ${aspectRatio} ${resolution}`,
          enhancedPrompt: `Enhanced shot for ${aspectRatio} at ${resolution}, slow pan, golden hour`,
          aspectRatio,
          resolution,
          durationSeconds: 3,
          idempotencyKey: `m3-${aspectRatio}-${resolution}-${Date.now()}`,
        });

        expect(created.aspectRatio).toBe(aspectRatio);
        expect(created.resolution).toBe(resolution);
        expect(created.durationSeconds).toBe(3);
        expect(created.costCredits).toBe(calculateJobCostCredits(resolution, 3));
        expect(created.originalPrompt).toBe(
          `Original scene ${aspectRatio} ${resolution}`,
        );
        expect(created.finalPrompt).toContain("Enhanced shot");
      }
    }

    // Also include a failed job so gallery lists failureReason
    const failed = await createAndSubmitJob(user.id, {
      prompt: "Broken scene [MOCK_RUN_FAIL]",
      aspectRatio: "16:9",
      resolution: "480p",
      durationSeconds: 5,
      idempotencyKey: `m3-fail-${Date.now()}`,
    });
    fakeNowMs += 2000;
    await syncJobById(failed.id, user.id);

    const gallery = await listUserJobs(user.id);
    expect(gallery.length).toBe(7);
    const failedEntry = gallery.find((j) => j.id === failed.id);
    expect(failedEntry?.status).toBe("failed");
    expect(failedEntry?.failureReason).toContain("Mock provider failed");
  });
});
