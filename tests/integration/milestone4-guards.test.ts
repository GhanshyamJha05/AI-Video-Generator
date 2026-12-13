import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createJobPost } from "@/app/api/jobs/route";
import { GET as getJobByIdRoute } from "@/app/api/jobs/[id]/route";
import { hashPassword } from "@/lib/auth/password";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { appendCreditGrant, getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { resetEnvCacheForTests } from "@/lib/env";
import { DailyCeilingError, ModerationRejectedError } from "@/lib/errors";
import { createAndSubmitJob } from "@/lib/jobs/service";
import { setVideoProviderForTests, type VideoProvider } from "@/lib/providers";
import { MockVideoProvider } from "@/lib/providers/mock";
import { cleanupTestStorage, initTestDatabase, setupTestEnv } from "../helpers/test-env";

describe("Milestone 4 guards: double submit, moderation, 429 rate limit, caps, ceiling, and auth", () => {
  let submitCalls = 0;

  beforeAll(() => {
    resetEnvCacheForTests();
    initTestDatabase();
  });

  beforeEach(() => {
    setupTestEnv();
    resetEnvCacheForTests();
    cleanupTestStorage();
    submitCalls = 0;

    const inner = new MockVideoProvider({ queuedMs: 500, runningMs: 500 });
    const spyProvider: VideoProvider = {
      name: inner.name,
      modelEndpointId: inner.modelEndpointId,
      async submit(params) {
        submitCalls += 1;
        return inner.submit(params);
      },
      getStatus: (id) => inner.getStatus(id),
      getResult: (id) => inner.getResult(id),
      cancel: (id) => inner.cancel(id),
    };
    setVideoProviderForTests(spyProvider);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    setVideoProviderForTests(null);
    cleanupTestStorage();
    await prisma.$disconnect();
  });

  async function createUser(credits = 200) {
    const user = await prisma.user.create({
      data: {
        email: `m4-${Date.now()}-${Math.random()}@example.com`,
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

  function makeAuthedJsonRequest(
    url: string,
    method: string,
    userId: string,
    body?: unknown,
  ): NextRequest {
    const token = createSessionToken(userId);
    return new NextRequest(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        cookie: `${SESSION_COOKIE_NAME}=${token}`,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  it("prevents double-charging on concurrent double submit with same idempotencyKey", async () => {
    const user = await createUser(100);
    const idempotencyKey = `double-${Date.now()}`;

    const [first, second] = await Promise.all([
      createAndSubmitJob(user.id, {
        prompt: "Aerial view of emerald coastline",
        aspectRatio: "16:9",
        resolution: "480p",
        durationSeconds: 5,
        idempotencyKey,
      }),
      createAndSubmitJob(user.id, {
        prompt: "Aerial view of emerald coastline",
        aspectRatio: "16:9",
        resolution: "480p",
        durationSeconds: 5,
        idempotencyKey,
      }),
    ]);

    expect(first.id).toBe(second.id);
    expect(submitCalls).toBe(1);
    expect(await getDerivedBalance(prisma, user.id)).toBe(90);

    const ledgerRows = await prisma.creditLedger.findMany({
      where: { jobId: first.id, reason: "JOB_DEBIT" },
    });
    expect(ledgerRows).toHaveLength(1);
  });

  it("never reaches provider or debits credits when moderation rejects prompt", async () => {
    const user = await createUser(100);

    await expect(
      createAndSubmitJob(user.id, {
        prompt: "A scene containing [MODERATION_BLOCK]",
        aspectRatio: "16:9",
        resolution: "480p",
        durationSeconds: 5,
        idempotencyKey: `mod-${Date.now()}`,
      }),
    ).rejects.toBeInstanceOf(ModerationRejectedError);

    expect(submitCalls).toBe(0);
    expect(await getDerivedBalance(prisma, user.id)).toBe(100);
  });

  it("returns 429 with Retry-After and clear message when per-user token bucket is exceeded", async () => {
    process.env.RATE_LIMIT_CAPACITY = "2";
    process.env.RATE_LIMIT_REFILL_PER_SEC = "0.01";
    resetEnvCacheForTests();

    const user = await createUser(200);

    const makePost = (n: number) =>
      createJobPost(
        makeAuthedJsonRequest("http://localhost:3000/api/jobs", "POST", user.id, {
          prompt: `Rate limit clip ${n}`,
          aspectRatio: "16:9",
          resolution: "480p",
          durationSeconds: 3,
          idempotencyKey: `rl-${n}-${Date.now()}`,
        }),
      );

    const r1 = await makePost(1);
    const r2 = await makePost(2);
    const r3 = await makePost(3);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r3.status).toBe(429);
    expect(r3.headers.get("Retry-After")).toBeTruthy();

    const errJson = (await r3.json()) as {
      error: { code: string; message: string };
    };
    expect(errJson.error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(errJson.error.message).toContain("Too many requests");
    expect(submitCalls).toBe(2);
    // Only 2 jobs charged (6 credits each)
    expect(await getDerivedBalance(prisma, user.id)).toBe(188);
  });

  it("enforces hard caps on duration and resolution via API validation", async () => {
    const user = await createUser(100);

    const badDuration = await createJobPost(
      makeAuthedJsonRequest("http://localhost:3000/api/jobs", "POST", user.id, {
        prompt: "Long clip test",
        aspectRatio: "16:9",
        resolution: "480p",
        durationSeconds: 15,
        idempotencyKey: `cap-d-${Date.now()}`,
      }),
    );
    expect(badDuration.status).toBe(400);

    const badRes = await createJobPost(
      makeAuthedJsonRequest("http://localhost:3000/api/jobs", "POST", user.id, {
        prompt: "High res clip test",
        aspectRatio: "16:9",
        resolution: "1080p",
        durationSeconds: 5,
        idempotencyKey: `cap-r-${Date.now()}`,
      }),
    );
    expect(badRes.status).toBe(400);
    expect(submitCalls).toBe(0);
  });

  it("blocks new jobs and logs warning when global daily spend ceiling is reached", async () => {
    const existingAgg = await prisma.job.aggregate({
      _sum: { costCredits: true },
    });
    const baseline = existingAgg._sum.costCredits ?? 0;
    process.env.DAILY_SPEND_CEILING_CREDITS = String(baseline + 15);
    resetEnvCacheForTests();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const user = await createUser(200);
    await createAndSubmitJob(user.id, {
      prompt: "First job within ceiling",
      aspectRatio: "16:9",
      resolution: "480p",
      durationSeconds: 5, // 10 credits
      idempotencyKey: `ceil-1-${Date.now()}`,
    });

    await expect(
      createAndSubmitJob(user.id, {
        prompt: "Second job exceeding ceiling",
        aspectRatio: "16:9",
        resolution: "480p",
        durationSeconds: 5, // +10 -> 20 > 15
        idempotencyKey: `ceil-2-${Date.now()}`,
      }),
    ).rejects.toBeInstanceOf(DailyCeilingError);

    expect(warnSpy).toHaveBeenCalled();
    const warnPayloads = warnSpy.mock.calls.map((c) => String(c[0]));
    expect(
      warnPayloads.some((line) => line.includes("daily_spend_ceiling_reached")),
    ).toBe(true);
  });

  it("enforces user ownership on /api/jobs/[id]", async () => {
    const owner = await createUser(100);
    const other = await createUser(100);

    const job = await createAndSubmitJob(owner.id, {
      prompt: "Owner private clip",
      aspectRatio: "16:9",
      resolution: "480p",
      durationSeconds: 3,
      idempotencyKey: `own-${Date.now()}`,
    });

    const res = await getJobByIdRoute(
      makeAuthedJsonRequest(
        `http://localhost:3000/api/jobs/${job.id}`,
        "GET",
        other.id,
      ),
      { params: Promise.resolve({ id: job.id }) },
    );
    expect(res.status).toBe(404);
  });
});
