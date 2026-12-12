import { z } from "zod";

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

    AUTH_SECRET: z
      .string()
      .min(32, "AUTH_SECRET must be at least 32 characters"),
    INTERNAL_CRON_SECRET: z
      .string()
      .min(16, "INTERNAL_CRON_SECRET must be at least 16 characters"),
    ENABLE_DEMO_AUTH: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),

    VIDEO_PROVIDER: z.enum(["mock", "fal"]).default("mock"),
    FAL_KEY: z.string().optional().default(""),
    FAL_MODEL_ENDPOINT_ID: z
      .string()
      .min(1, "FAL_MODEL_ENDPOINT_ID is required"),
    FAL_WEBHOOK_URL: z.string().optional().default(""),
    FAL_USER_ID: z.string().optional().default(""),

    MODERATION_PROVIDER: z.enum(["mock", "openai"]).default("mock"),
    MODERATION_THRESHOLD: z.coerce.number().min(0).max(1).default(0.5),
    ENHANCE_PROVIDER: z.enum(["mock", "openai"]).default("mock"),
    OPENAI_API_KEY: z.string().optional().default(""),
    OPENAI_ENHANCE_MODEL: z.string().default("gpt-4o-mini"),

    STORAGE_DRIVER: z.enum(["local"]).default("local"),
    STORAGE_LOCAL_DIR: z.string().min(1).default("./storage/videos"),
    MAX_VIDEO_BYTES: z.coerce.number().int().positive().default(104_857_600),

    PROVIDER_MAX_DURATION_MS: z.coerce.number().int().positive().default(300_000),
    PROVIDER_QUEUE_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
    FINALIZE_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
    JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),

    INITIAL_USER_CREDITS: z.coerce.number().int().nonnegative().default(100),
    DAILY_SPEND_CEILING_CREDITS: z.coerce.number().int().positive().default(5000),
    RATE_LIMIT_CAPACITY: z.coerce.number().positive().default(5),
    RATE_LIMIT_REFILL_PER_SEC: z.coerce.number().positive().default(0.05),
  })
  .superRefine((val, ctx) => {
    if (val.VIDEO_PROVIDER === "fal" && !val.FAL_KEY.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["FAL_KEY"],
        message: "FAL_KEY is required when VIDEO_PROVIDER=fal",
      });
    }
    if (
      (val.MODERATION_PROVIDER === "openai" || val.ENHANCE_PROVIDER === "openai") &&
      !val.OPENAI_API_KEY.trim()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["OPENAI_API_KEY"],
        message:
          "OPENAI_API_KEY is required when MODERATION_PROVIDER=openai or ENHANCE_PROVIDER=openai",
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) {
    return cachedEnv;
  }
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".") || "env"}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCacheForTests(): void {
  cachedEnv = null;
}
