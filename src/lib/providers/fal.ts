import { z } from "zod";
import { ProviderError } from "@/lib/errors";
import {
  type ProviderStatusResult,
  type ProviderSubmitInput,
  type ProviderSubmitResult,
  type ProviderVideoResult,
  providerStatusResultSchema,
  providerSubmitInputSchema,
  providerSubmitResultSchema,
  providerVideoResultSchema,
  type VideoProvider,
} from "@/lib/providers/types";

const FAL_QUEUE_BASE_URL = "https://queue.fal.run";

const falSubmitResponseSchema = z.object({
  request_id: z.string().min(1),
  gateway_request_id: z.string().optional(),
  status_url: z.string().optional(),
  response_url: z.string().optional(),
  cancel_url: z.string().optional(),
});

const falStatusResponseSchema = z.object({
  status: z.enum(["IN_QUEUE", "IN_PROGRESS", "COMPLETED"]),
  request_id: z.string().optional(),
  queue_position: z.number().int().nonnegative().optional(),
  error: z.string().optional(),
  error_type: z.string().optional(),
});

const falResultResponseSchema = z.object({
  video: z.object({
    url: z.string().url(),
    content_type: z.string().nullable().optional(),
    file_name: z.string().nullable().optional(),
    file_size: z.number().int().nonnegative().nullable().optional(),
  }),
  seed: z.number().int().optional(),
});

const falErrorBodySchema = z.object({
  detail: z
    .union([
      z.string(),
      z.array(
        z.object({
          msg: z.string().optional(),
          loc: z.array(z.union([z.string(), z.number()])).optional(),
        }),
      ),
    ])
    .optional(),
  error_type: z.string().optional(),
  type: z.string().optional(),
  message: z.string().optional(),
});

const RETRYABLE_ERROR_TYPES = new Set([
  "request_timeout",
  "startup_timeout",
  "runner_scheduling_failure",
  "runner_connection_timeout",
  "runner_disconnected",
  "runner_connection_refused",
  "runner_connection_error",
  "runner_incomplete_response",
  "runner_server_error",
  "internal_error",
]);

const TERMINAL_ERROR_TYPES = new Set([
  "bad_request",
  "client_disconnected",
  "client_cancelled",
  "validation_error",
  "moderation_rejected",
  "content_policy_violation",
]);

function classifyFalRetryable(status: number, errorType?: string): boolean {
  if (errorType && TERMINAL_ERROR_TYPES.has(errorType)) {
    return false;
  }
  if (errorType && RETRYABLE_ERROR_TYPES.has(errorType)) {
    return true;
  }
  return status === 429 || status === 408 || status >= 500;
}

export interface FalVideoProviderOptions {
  apiKey: string;
  modelEndpointId: string;
  webhookUrl?: string;
  requestTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function extractFalErrorMessage(rawText: string, status: number): {
  message: string;
  errorType?: string;
} {
  try {
    const json = JSON.parse(rawText) as unknown;
    const parsed = falErrorBodySchema.safeParse(json);
    if (parsed.success) {
      const { detail, error_type, type, message } = parsed.data;
      let detailMessage: string | undefined;
      if (typeof detail === "string") {
        detailMessage = detail;
      } else if (Array.isArray(detail) && detail.length > 0) {
        detailMessage = detail
          .map((d) => d.msg)
          .filter((m): m is string => Boolean(m))
          .join("; ");
      }
      return {
        message:
          detailMessage ||
          message ||
          `fal.ai request failed with HTTP ${status}`,
        errorType: error_type ?? type,
      };
    }
  } catch {
    // Non-JSON error body
  }
  return {
    message: rawText.trim()
      ? `fal.ai HTTP ${status}: ${rawText.trim().slice(0, 300)}`
      : `fal.ai request failed with HTTP ${status}`,
  };
}

export class FalVideoProvider implements VideoProvider {
  readonly name = "fal";
  readonly modelEndpointId: string;
  private readonly apiKey: string;
  private readonly webhookUrl?: string;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: FalVideoProviderOptions) {
    if (!options.apiKey.trim()) {
      throw new Error("FAL_KEY is required for FalVideoProvider");
    }
    if (!options.modelEndpointId.trim()) {
      throw new Error("FAL_MODEL_ENDPOINT_ID is required for FalVideoProvider");
    }
    this.apiKey = options.apiKey.trim();
    this.modelEndpointId = options.modelEndpointId.trim().replace(/^\/+|\/+$/g, "");
    this.webhookUrl = options.webhookUrl?.trim() || undefined;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 20_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async requestJson(
    url: string,
    init: RequestInit,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers: {
          Authorization: `Key ${this.apiKey}`,
          "Content-Type": "application/json",
          ...(init.headers ?? {}),
        },
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      const isTimeout = err instanceof Error && err.name === "AbortError";
      throw new ProviderError(
        isTimeout
          ? "fal.ai request timed out"
          : `fal.ai network error: ${err instanceof Error ? err.message : "unknown"}`,
        { isTimeout },
      );
    }
    clearTimeout(timer);

    const rawText = await response.text();
    if (!response.ok) {
      const headerErrorType = response.headers.get("x-fal-error-type") ?? undefined;
      const extracted = extractFalErrorMessage(rawText, response.status);
      const errorType = extracted.errorType ?? headerErrorType;
      throw new ProviderError(extracted.message, {
        statusCode: response.status,
        errorType,
        retryable: classifyFalRetryable(response.status, errorType),
      });
    }

    try {
      return JSON.parse(rawText) as unknown;
    } catch {
      throw new ProviderError("fal.ai returned invalid JSON response", {
        statusCode: 502,
        errorType: "runner_incomplete_response",
      });
    }
  }

  async submit(params: ProviderSubmitInput): Promise<ProviderSubmitResult> {
    const parsed = providerSubmitInputSchema.parse(params);

    const submitUrl = new URL(`${FAL_QUEUE_BASE_URL}/${this.modelEndpointId}`);
    const webhookUrl = parsed.webhookUrl ?? this.webhookUrl;
    if (webhookUrl && webhookUrl.startsWith("https://")) {
      submitUrl.searchParams.set("fal_webhook", webhookUrl);
    }

    // Input fields verified against SeedanceProFastTextToVideoInput OpenAPI schema:
    // prompt (string), aspect_ratio (enum), resolution (enum), duration (string enum "2".."12")
    const payload = {
      prompt: parsed.prompt,
      aspect_ratio: parsed.aspectRatio,
      resolution: parsed.resolution,
      duration: String(parsed.durationSeconds),
      enable_safety_checker: true,
    };

    const raw = await this.requestJson(submitUrl.toString(), {
      method: "POST",
      body: JSON.stringify(payload),
    });

    const parsedRes = falSubmitResponseSchema.safeParse(raw);
    if (!parsedRes.success) {
      throw new ProviderError(
        `Unexpected fal.ai queue submit response: ${parsedRes.error.message}`,
        { statusCode: 502, errorType: "runner_incomplete_response" },
      );
    }

    return providerSubmitResultSchema.parse({
      providerJobId: parsedRes.data.request_id,
      modelEndpointId: this.modelEndpointId,
    });
  }

  async getStatus(providerJobId: string): Promise<ProviderStatusResult> {
    const url = `${FAL_QUEUE_BASE_URL}/${this.modelEndpointId}/requests/${encodeURIComponent(
      providerJobId,
    )}/status`;

    const raw = await this.requestJson(url, { method: "GET" });
    const parsed = falStatusResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderError(
        `Unexpected fal.ai status response: ${parsed.error.message}`,
        { statusCode: 502, errorType: "runner_incomplete_response" },
      );
    }

    if (parsed.data.status === "IN_QUEUE") {
      return providerStatusResultSchema.parse({
        state: "IN_QUEUE",
        queuePosition: parsed.data.queue_position,
      });
    }

    if (parsed.data.status === "IN_PROGRESS") {
      return providerStatusResultSchema.parse({
        state: "IN_PROGRESS",
      });
    }

    if (parsed.data.error) {
      const errorType = parsed.data.error_type;
      return providerStatusResultSchema.parse({
        state: "FAILED",
        errorMessage: parsed.data.error,
        errorCode: errorType,
        retryable: classifyFalRetryable(422, errorType),
      });
    }

    return providerStatusResultSchema.parse({
      state: "COMPLETED",
    });
  }

  async getResult(providerJobId: string): Promise<ProviderVideoResult> {
    const url = `${FAL_QUEUE_BASE_URL}/${this.modelEndpointId}/requests/${encodeURIComponent(
      providerJobId,
    )}`;

    const raw = await this.requestJson(url, { method: "GET" });
    const parsed = falResultResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderError(
        `Unexpected fal.ai result response: ${parsed.error.message}`,
        { statusCode: 502, errorType: "runner_incomplete_response" },
      );
    }

    return providerVideoResultSchema.parse({
      videoUrl: parsed.data.video.url,
      contentType: parsed.data.video.content_type ?? undefined,
      fileSizeBytes: parsed.data.video.file_size ?? undefined,
      seed: parsed.data.seed,
    });
  }

  async cancel(providerJobId: string): Promise<void> {
    const url = `${FAL_QUEUE_BASE_URL}/${this.modelEndpointId}/requests/${encodeURIComponent(
      providerJobId,
    )}/cancel`;

    await this.requestJson(url, { method: "PUT" }).catch(() => undefined);
  }
}
