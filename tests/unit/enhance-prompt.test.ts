import { afterEach, describe, expect, it } from "vitest";
import { resetEnvCacheForTests } from "@/lib/env";
import { ModerationRejectedError, ProviderError } from "@/lib/errors";
import { enhancePrompt } from "@/lib/prompts/enhance";
import { setupTestEnv } from "../helpers/test-env";

describe("prompt enhancer", () => {
  afterEach(() => {
    setupTestEnv();
    resetEnvCacheForTests();
  });

  it("expands prompt in mock mode while preserving original", async () => {
    setupTestEnv();
    resetEnvCacheForTests();

    const result = await enhancePrompt("A fox trotting across snow");
    expect(result.originalPrompt).toBe("A fox trotting across snow");
    expect(result.enhancedPrompt).toContain("A fox trotting across snow");
    expect(result.enhancedPrompt.length).toBeGreaterThan(
      result.originalPrompt.length,
    );
  });

  it("rejects prompts blocked by moderation before calling LLM", async () => {
    setupTestEnv();
    resetEnvCacheForTests();

    await expect(
      enhancePrompt("Unsafe idea [MODERATION_BLOCK]"),
    ).rejects.toBeInstanceOf(ModerationRejectedError);
  });

  it("calls OpenAI chat completions when ENHANCE_PROVIDER=openai and validates response", async () => {
    setupTestEnv();
    process.env.ENHANCE_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test-openai-key";
    resetEnvCacheForTests();

    const result = await enhancePrompt("City rain at midnight", {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    "Tracking shot along wet neon-lit asphalt as rain falls over a midnight city street, moody cyan reflections, 35mm anamorphic cinema style.",
                },
              },
            ],
          }),
          { status: 200 },
        ),
    });

    expect(result.originalPrompt).toBe("City rain at midnight");
    expect(result.enhancedPrompt).toContain("Tracking shot");

    await expect(
      enhancePrompt("City rain at midnight", {
        fetchImpl: async () => new Response("rate limit", { status: 429 }),
      }),
    ).rejects.toBeInstanceOf(ProviderError);
  });
});
