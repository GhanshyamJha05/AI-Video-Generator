import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

const TEST_DB_PATH = path.resolve(process.cwd(), "prisma", "test.db");
const TEST_STORAGE_DIR = path.resolve(process.cwd(), "storage", "test-videos");

export function setupTestEnv(): void {
  process.env.DATABASE_URL = `file:${TEST_DB_PATH}`;
  process.env.AUTH_SECRET = "test-auth-secret-at-least-32-characters-long";
  process.env.INTERNAL_CRON_SECRET = "test-internal-cron-secret";
  process.env.ENABLE_DEMO_AUTH = "false";
  process.env.VIDEO_PROVIDER = "mock";
  process.env.FAL_KEY = "";
  process.env.FAL_MODEL_ENDPOINT_ID = "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video";
  process.env.MODERATION_PROVIDER = "mock";
  process.env.ENHANCE_PROVIDER = "mock";
  process.env.STORAGE_DRIVER = "local";
  process.env.STORAGE_LOCAL_DIR = TEST_STORAGE_DIR;
  process.env.MAX_VIDEO_BYTES = "10485760";
  process.env.PROVIDER_MAX_DURATION_MS = "300000";
  process.env.PROVIDER_QUEUE_TIMEOUT_MS = "600000";
  process.env.FINALIZE_TIMEOUT_MS = "120000";
  process.env.JOB_MAX_ATTEMPTS = "3";
  process.env.INITIAL_USER_CREDITS = "100";
  process.env.DAILY_SPEND_CEILING_CREDITS = "5000";
  process.env.RATE_LIMIT_CAPACITY = "10";
  process.env.RATE_LIMIT_REFILL_PER_SEC = "1";
}

export function initTestDatabase(): void {
  setupTestEnv();
  rmSync(TEST_DB_PATH, { force: true });
  rmSync(`${TEST_DB_PATH}-journal`, { force: true });
  execSync("npx prisma db push --skip-generate", {
    stdio: "pipe",
    env: { ...process.env },
  });
}

export function cleanupTestStorage(): void {
  rmSync(TEST_STORAGE_DIR, { recursive: true, force: true });
}
