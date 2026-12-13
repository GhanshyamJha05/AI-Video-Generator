import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/auth/password";
import { appendCreditGrant, getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { resetEnvCacheForTests } from "@/lib/env";
import { createAndSubmitJob, syncJobById } from "@/lib/jobs/service";
import { setVideoProviderForTests } from "@/lib/providers";
import { FalVideoProvider } from "@/lib/providers/fal";
import { cleanupTestStorage, initTestDatabase } from "../helpers/test-env";

describe("FalVideoProvider failure, retry, and refund integration", () => {
  beforeAll(() => {
    resetEnvCacheForTests();
    initTestDatabase();
  });

  beforeEach(() => {
    cleanupTestStorage();
  });

  afterAll(async () => {
    setVideoProviderForTests(null);
    cleanupTestStorage();
    await prisma.$disconnect();
  });

  async function createUser(credits = 50) {
    const user = await prisma.user.create({
      data: {
        email: `fal-int-${Date.now()}-${Math.random()}@example.com`,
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

  it("refunds credit exactly once on forced Fal validation error (422)", async () => {
    const user = await createUser(50);

    setVideoProviderForTests(
      new FalVideoProvider({
        apiKey: "test-fal-key",
        modelEndpointId: "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video",
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              detail: "Forced provider validation error",
              error_type: "bad_request",
            }),
            { status: 422 },
          ),
      }),
    );

    const job = await createAndSubmitJob(user.id, {
      prompt: "Forced failure test prompt",
      aspectRatio: "16:9",
      resolution: "480p",
      durationSeconds: 5,
      idempotencyKey: `fal-fail-${Date.now()}`,
    });

    expect(job.status).toBe("failed");
    expect(job.failureReason).toContain("Forced provider validation error");
    expect(await getDerivedBalance(prisma, user.id)).toBe(50);

    // Polling a failed job never double-refunds
    const again = await syncJobById(job.id, user.id);
    expect(again.status).toBe("failed");
    expect(await getDerivedBalance(prisma, user.id)).toBe(50);
  });

  it("retries transient 503 on submit and succeeds once upstream recovers", async () => {
    const user = await createUser(50);
    let submitCalls = 0;
    const recoveredReqId = `fal-req-${Date.now()}`;

    setVideoProviderForTests(
      new FalVideoProvider({
        apiKey: "test-fal-key",
        modelEndpointId: "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video",
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.endsWith("/text-to-video")) {
            submitCalls += 1;
            if (submitCalls === 1) {
              return new Response(
                JSON.stringify({
                  detail: "Runner temporarily busy",
                  error_type: "runner_scheduling_failure",
                }),
                { status: 503 },
              );
            }
            return new Response(JSON.stringify({ request_id: recoveredReqId }), {
              status: 200,
            });
          }
          if (url.endsWith("/status")) {
            return new Response(JSON.stringify({ status: "IN_PROGRESS" }), {
              status: 200,
            });
          }
          return new Response("unexpected", { status: 500 });
        },
      }),
    );

    const job = await createAndSubmitJob(user.id, {
      prompt: "Transient retry test",
      aspectRatio: "16:9",
      resolution: "480p",
      durationSeconds: 5,
      idempotencyKey: `fal-retry-${Date.now()}`,
    });

    expect(job.status).toBe("queued");
    expect(job.attempt).toBe(1);
    expect(job.providerJobId).toBeNull();

    // Force nextRetryAt to the past so syncJobById retries immediately
    await prisma.job.update({
      where: { id: job.id },
      data: { nextRetryAt: new Date(Date.now() - 1000) },
    });

    const afterRetry = await syncJobById(job.id, user.id);
    expect(afterRetry.providerJobId).toBe(recoveredReqId);
    expect(afterRetry.attempt).toBe(2);

    const running = await syncJobById(job.id, user.id);
    expect(running.status).toBe("running");
    expect(await getDerivedBalance(prisma, user.id)).toBe(40);
  });
});
