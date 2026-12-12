import { getEnv } from "@/lib/env";
import { ModerationRejectedError } from "@/lib/errors";

export interface ModerationDecision {
  allowed: boolean;
  reasons: string[];
}

export async function moderatePrompt(prompt: string): Promise<ModerationDecision> {
  const env = getEnv();
  if (env.MODERATION_PROVIDER === "mock") {
    if (prompt.toLowerCase().includes("[moderation_block]")) {
      return {
        allowed: false,
        reasons: ["Prompt flagged by safety policy (mock rule)"],
      };
    }
    return { allowed: true, reasons: [] };
  }

  // OpenAI moderation will be wired in Milestone 4; fail closed if enabled prematurely
  throw new ModerationRejectedError(
    "Moderation service unavailable (fail-closed)",
    ["moderation_unavailable"],
  );
}
