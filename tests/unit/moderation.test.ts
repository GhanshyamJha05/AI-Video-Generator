import { afterEach, describe, expect, it } from "vitest";
import { resetEnvCacheForTests } from "@/lib/env";
import { ModerationRejectedError } from "@/lib/errors";
import { moderatePrompt } from "@/lib/moderation";
import { setupTestEnv } from "../helpers/test-env";

describe("moderation fail-closed behavior and threshold", () => {
  afterEach(() => {
    setupTestEnv();
    resetEnvCacheForTests();
  });

  it("blocks [MODERATION_BLOCK] in mock mode with explicit reason", async () => {
    setupTestEnv();
    resetEnvCacheForTests();

    const decision = await moderatePrompt("test [MODERATION_BLOCK] prompt");
    expect(decision.allowed).toBe(false);
    expect(decision.reasons[0]).toContain("mock moderation");
  });

  it("rejects prompts exceeding MODERATION_THRESHOLD in OpenAI mode and names category", async () => {
    setupTestEnv();
    process.env.MODERATION_PROVIDER = "openai";
    process.env.MODERATION_THRESHOLD = "0.5";
    process.env.OPENAI_API_KEY = "test-openai-key";
    resetEnvCacheForTests();

    const decision = await moderatePrompt("some unsafe prompt", {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                flagged: false,
                categories: { violence: false },
                category_scores: { violence: 0.72, harassment: 0.01 },
              },
            ],
          }),
          { status: 200 },
        ),
    });

    expect(decision.allowed).toBe(false);
    expect(decision.reasons[0]).toContain("violence");
    expect(decision.reasons[0]).toContain("0.72");
  });

  it("allows prompts strictly below MODERATION_THRESHOLD", async () => {
    setupTestEnv();
    process.env.MODERATION_PROVIDER = "openai";
    process.env.MODERATION_THRESHOLD = "0.5";
    process.env.OPENAI_API_KEY = "test-openai-key";
    resetEnvCacheForTests();

    const decision = await moderatePrompt("a calm sunrise over water", {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                flagged: false,
                categories: { violence: false },
                category_scores: { violence: 0.02 },
              },
            ],
          }),
          { status: 200 },
        ),
    });

    expect(decision.allowed).toBe(true);
    expect(decision.reasons).toEqual([]);
  });

  it("fails closed when OpenAI moderation API errors or times out", async () => {
    setupTestEnv();
    process.env.MODERATION_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test-openai-key";
    resetEnvCacheForTests();

    await expect(
      moderatePrompt("normal prompt", {
        fetchImpl: async () => new Response("upstream failure", { status: 500 }),
      }),
    ).rejects.toBeInstanceOf(ModerationRejectedError);

    await expect(
      moderatePrompt("normal prompt", {
        fetchImpl: async () => {
          throw new Error("network down");
        },
      }),
    ).rejects.toBeInstanceOf(ModerationRejectedError);

    await expect(
      moderatePrompt("normal prompt", {
        fetchImpl: async () => new Response("not-json", { status: 200 }),
      }),
    ).rejects.toBeInstanceOf(ModerationRejectedError);
  });
});
