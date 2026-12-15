import { describe, expect, it } from "vitest";
import { ProviderError } from "@/lib/errors";
import { classifyError, computeBackoffMs } from "@/lib/jobs/retry";

describe("retry classifier and backoff", () => {
  it("classifies 429, 5xx, and timeouts as retryable", () => {
    expect(
      classifyError(new ProviderError("rate limited", { statusCode: 429 }))
        .classification,
    ).toBe("retryable");
    expect(
      classifyError(new ProviderError("server error", { statusCode: 503 }))
        .classification,
    ).toBe("retryable");
    expect(
      classifyError(new ProviderError("timed out", { isTimeout: true }))
        .classification,
    ).toBe("retryable");
    expect(
      classifyError(
        new ProviderError("runner failure", {
          errorType: "runner_scheduling_failure",
          retryable: true,
        }),
      ).classification,
    ).toBe("retryable");
  });

  it("classifies 4xx validation and moderation errors as terminal", () => {
    expect(
      classifyError(
        new ProviderError("invalid prompt", {
          statusCode: 422,
          errorType: "bad_request",
          retryable: false,
        }),
      ).classification,
    ).toBe("terminal");
    expect(
      classifyError(
        new ProviderError("safety rejection", {
          statusCode: 400,
          errorType: "moderation_rejected",
          retryable: false,
        }),
      ).classification,
    ).toBe("terminal");
    expect(
      classifyError(new ProviderError("unauthorized", { statusCode: 401 }))
        .classification,
    ).toBe("terminal");
  });

  it("classifies abort/timeout native errors as retryable", () => {
    const abortErr = new Error("The operation was aborted");
    abortErr.name = "AbortError";
    expect(classifyError(abortErr).classification).toBe("retryable");
  });

  it("computes capped exponential backoff", () => {
    expect(
      computeBackoffMs(1, { baseMs: 1000, maxMs: 10000, jitterFactor: 0 }),
    ).toBe(1000);
    expect(
      computeBackoffMs(2, { baseMs: 1000, maxMs: 10000, jitterFactor: 0 }),
    ).toBe(2000);
    expect(
      computeBackoffMs(4, { baseMs: 1000, maxMs: 10000, jitterFactor: 0 }),
    ).toBe(8000);
    expect(
      computeBackoffMs(5, { baseMs: 1000, maxMs: 10000, jitterFactor: 0 }),
    ).toBe(10000);
  });
});
