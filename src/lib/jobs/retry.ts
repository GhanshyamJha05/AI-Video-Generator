import { ProviderError } from "@/lib/errors";

export type ErrorClassification = "retryable" | "terminal";

export interface ClassifiedError {
  classification: ErrorClassification;
  code: string;
  message: string;
}

export function classifyError(err: unknown): ClassifiedError {
  if (err instanceof ProviderError) {
    const code =
      err.errorType?.toUpperCase() ??
      (err.statusCode !== undefined ? `PROVIDER_HTTP_${err.statusCode}` : undefined) ??
      (err.isTimeout ? "PROVIDER_TIMEOUT" : "PROVIDER_ERROR");

    if (err.isTimeout) {
      return {
        classification: "retryable",
        code,
        message: err.message,
      };
    }

    if (err.retryable !== undefined) {
      return {
        classification: err.retryable ? "retryable" : "terminal",
        code,
        message: err.message,
      };
    }

    if (err.statusCode !== undefined) {
      if (err.statusCode === 429 || err.statusCode === 408 || err.statusCode >= 500) {
        return {
          classification: "retryable",
          code,
          message: err.message,
        };
      }
      if (err.statusCode >= 400 && err.statusCode < 500) {
        return {
          classification: "terminal",
          code,
          message: err.message,
        };
      }
    }

    return {
      classification: "retryable",
      code,
      message: err.message,
    };
  }

  if (err instanceof Error) {
    const name = err.name.toLowerCase();
    const msg = err.message.toLowerCase();
    if (
      name === "aborterror" ||
      name === "timeouterror" ||
      msg.includes("timeout") ||
      msg.includes("econnreset") ||
      msg.includes("econnrefused") ||
      msg.includes("fetch failed")
    ) {
      return {
        classification: "retryable",
        code: "NETWORK_TRANSIENT",
        message: err.message,
      };
    }
    return {
      classification: "terminal",
      code: "INTERNAL_TERMINAL",
      message: err.message,
    };
  }

  return {
    classification: "terminal",
    code: "UNKNOWN_ERROR",
    message: "Unknown error",
  };
}

export function computeBackoffMs(
  attempt: number,
  options?: { baseMs?: number; maxMs?: number; jitterFactor?: number },
): number {
  const baseMs = options?.baseMs ?? 1000;
  const maxMs = options?.maxMs ?? 30_000;
  const jitterFactor = options?.jitterFactor ?? 0;

  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt - 1)));
  if (jitterFactor <= 0) {
    return Math.round(exp);
  }
  const jitter = exp * jitterFactor * Math.random();
  return Math.round(Math.min(maxMs, exp + jitter));
}
