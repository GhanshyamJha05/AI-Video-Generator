export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getEnv } = await import("@/lib/env");
    const env = getEnv();

    if (env.NODE_ENV === "development") {
      const { reapStuckJobs } = await import("@/lib/jobs/service");
      const globalForReaper = globalThis as unknown as {
        __clipforgeReaperStarted?: boolean;
      };
      if (!globalForReaper.__clipforgeReaperStarted) {
        globalForReaper.__clipforgeReaperStarted = true;
        setInterval(() => {
          void reapStuckJobs().catch(() => 0);
        }, 30_000).unref();
      }
    }
  }
}
