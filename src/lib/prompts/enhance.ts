import { z } from "zod";
import { MAX_PROMPT_CHARS } from "@/lib/domain/types";
import { getEnv } from "@/lib/env";
import { ModerationRejectedError, ProviderError } from "@/lib/errors";
import { moderatePrompt } from "@/lib/moderation";

export const enhancePromptInputSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, "Prompt must be at least 3 characters")
    .max(MAX_PROMPT_CHARS, `Prompt must be at most ${MAX_PROMPT_CHARS} characters`),
});

const openAiChatResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().min(1),
        }),
      }),
    )
    .min(1),
});

export interface EnhancePromptOptions {
  fetchImpl?: typeof fetch;
}

export async function enhancePrompt(
  rawPrompt: string,
  options?: EnhancePromptOptions,
): Promise<{ originalPrompt: string; enhancedPrompt: string }> {
  const { prompt } = enhancePromptInputSchema.parse({ prompt: rawPrompt });

  const modDecision = await moderatePrompt(prompt);
  if (!modDecision.allowed) {
    throw new ModerationRejectedError(
      modDecision.reasons.join("; ") || "Prompt rejected by moderation policy",
      modDecision.reasons,
    );
  }

  const env = getEnv();
  if (env.ENHANCE_PROVIDER === "mock") {
    const clean = prompt.replace(/\s+/g, " ").trim().replace(/[.]+$/, "");
    const enhanced = `${clean}, filmed with a smooth slow-dolly camera movement, warm golden-hour rim lighting with soft atmospheric haze, crisp cinematic film grain, and shallow depth of field.`;
    return {
      originalPrompt: prompt,
      enhancedPrompt: enhanced.slice(0, MAX_PROMPT_CHARS),
    };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  let response: Response;
  try {
    response = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: env.OPENAI_ENHANCE_MODEL,
        temperature: 0.7,
        max_tokens: 280,
        messages: [
          {
            role: "system",
            content:
              "You are a cinematography assistant for a text-to-video generator. Rewrite the user's idea into one concise, vivid single-paragraph shot description specifying: (1) subject, (2) action, (3) camera movement, (4) lighting, and (5) visual style. Return only the enhanced prompt text under 1200 characters, with no quotes or preamble.",
          },
          {
            role: "user",
            content: prompt,
          },
        ],
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err instanceof Error && err.name === "AbortError";
    throw new ProviderError(
      isTimeout
        ? "Prompt enhancement request timed out"
        : `Prompt enhancement failed: ${err instanceof Error ? err.message : "unknown"}`,
      { isTimeout },
    );
  }
  clearTimeout(timer);

  if (!response.ok) {
    throw new ProviderError(
      `Prompt enhancement service returned HTTP ${response.status}`,
      { statusCode: response.status },
    );
  }

  const rawJson = (await response.json()) as unknown;
  const parsed = openAiChatResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new ProviderError("Unexpected response from prompt enhancer", {
      statusCode: 502,
    });
  }

  const enhanced = parsed.data.choices[0].message.content
    .trim()
    .slice(0, MAX_PROMPT_CHARS);

  return {
    originalPrompt: prompt,
    enhancedPrompt: enhanced,
  };
}
