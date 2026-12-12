export type LogLevel = "info" | "warn" | "error";

export interface LogContext {
  event: string;
  job_id?: string | null;
  provider_job_id?: string | null;
  attempt?: number | null;
  latency?: number | null;
  [key: string]: unknown;
}

function writeLog(level: LogLevel, ctx: LogContext): void {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    ...ctx,
  };
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export const logger = {
  info: (ctx: LogContext) => writeLog("info", ctx),
  warn: (ctx: LogContext) => writeLog("warn", ctx),
  error: (ctx: LogContext) => writeLog("error", ctx),
};
