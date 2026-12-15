import { z } from "zod";
import { getEnv } from "@/lib/env";
import { ModerationRejectedError } from "@/lib/errors";
import { logger } from "@/lib/logger";

export interface ModerationDecision {
  allowed: boolean;
  reasons: string[];
}

const openAiModerationResponseSchema = z.object({
  results: z
    .array(
      z.object({
        flagged: z.boolean(),
        categories: z.record(z.string(), z.boolean()).default({}),
        category_scores: z.record(z.string(), z.number()).default({}),
      }),
    )
    .min(1),
});

export interface ModeratePromptOptions {
  fetchImpl?: typeof fetch;
}

function formatCategoryName(category: string): string {
  return category.replace(/[/ _]+/g, " ").trim();
}

export async function moderatePrompt(
  prompt: string,
  options?: ModeratePromptOptions,
): Promise<ModerationDecision> {
  const env = getEnv();

  if (env.MODERATION_PROVIDER === "mock") {
    if (prompt.toLowerCase().includes("[moderation_block]")) {
      return {
        allowed: false,
        reasons: ["Prompt flagged by safety policy (mock moderation rule)"],
      };
    }
    return { allowed: true, reasons: [] };
  }

  const threshold = env.MODERATION_THRESHOLD;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);

  let response: Response;
  try {
    response = await fetchImpl("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "omni-moderation-latest",
        input: prompt,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    logger.error({
      event: "moderation_error_fail_closed",
      provider: "openai",
      error: err instanceof Error ? err.message : "unknown",
    });
    // Explicit fail-closed decision when moderation errors
    throw new ModerationRejectedError(
      "Safety moderation check could not be completed; prompt blocked (fail-closed).",
      ["moderation_service_unavailable"],
    );
  }
  clearTimeout(timer);

  if (!response.ok) {
    logger.error({
      event: "moderation_http_error_fail_closed",
      provider: "openai",
      status_code: response.status,
    });
    throw new ModerationRejectedError(
      `Safety moderation service returned HTTP ${response.status}; prompt blocked (fail-closed).`,
      ["moderation_service_error"],
    );
  }

  let rawJson: unknown;
  try {
    rawJson = (await response.json()) as unknown;
  } catch {
    logger.error({
      event: "moderation_parse_error_fail_closed",
      provider: "openai",
    });
    throw new ModerationRejectedError(
      "Safety moderation response was unreadable; prompt blocked (fail-closed).",
      ["moderation_invalid_response"],
    );
  }

  const parsed = openAiModerationResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    logger.error({
      event: "moderation_schema_error_fail_closed",
      provider: "openai",
      issues: parsed.error.message,
    });
    throw new ModerationRejectedError(
      "Safety moderation response failed validation; prompt blocked (fail-closed).",
      ["moderation_schema_invalid"],
    );
  }

  const result = parsed.data.results[0];
  const triggered = new Set<string>();

  for (const [category, isFlagged] of Object.entries(result.categories)) {
    if (isFlagged) {
      triggered.add(formatCategoryName(category));
    }
  }
  for (const [category, score] of Object.entries(result.category_scores)) {
    if (score >= threshold) {
      triggered.add(
        `${formatCategoryName(category)} (${score.toFixed(2)} >= ${threshold})`,
      );
    }
  }

  if (result.flagged || triggered.size > 0) {
    const reasons =
      triggered.size > 0
        ? [`Flagged for safety policy: ${Array.from(triggered).join(", ")}`]
        : ["Prompt flagged by safety moderation policy"];
    return { allowed: false, reasons };
  }

  return { allowed: true, reasons: [] };
}

export async function assertPromptAllowed(
  prompt: string,
  options?: ModeratePromptOptions,
): Promise<void> {
  const decision = await moderatePrompt(prompt, options);
  if (!decision.allowed) {
    throw new ModerationRejectedError(
      decision.reasons.join("; ") || "Prompt rejected by moderation policy",
      decision.reasons,
    );
  }
}
