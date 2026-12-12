import { randomUUID } from "node:crypto";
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

// Valid 1-second 320x180 H.264 MP4 (faststart) generated with ffmpeg for offline/mock playback
export const MOCK_MP4_BASE64 =
  "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAPDbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAu50cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAUAAAAC0AAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAIAAABAAAAAAJmbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAwAAAAMABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAACEW1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAdFzdGJsAAAAwXN0c2QAAAAAAAAAAQAAALFhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAUAAtABIAAAASAAAAAAAAAABFUxhdmM2My4xNS4xMDAgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAAN2F2Y0MBZAAM/+EAGmdkAAys2UFBn58BEAAAAwAQAAADAYDxQplgAQAGaOvjyyLA/fj4AAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAABx4AAAAAAAAABhzdHRzAAAAAAAAAAEAAAAMAAAEAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAaGN0dHMAAAAAAAAACwAAAAEAAAgAAAAAAQAAFAAAAAABAAAIAAAAAAEAAAAAAAAAAQAABAAAAAABAAAUAAAAAAEAAAgAAAAAAQAAAAAAAAABAAAEAAAAAAEAABAAAAAAAgAABAAAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAwAAAABAAAARHN0c3oAAAAAAAAAAAAAAAwAAALmAAAAEQAAAA0AAAANAAAADQAAABYAAAAPAAAADQAAAA0AAAAWAAAADwAAAA0AAAAUc3RjbwAAAAAAAAABAAAD8wAAAGF1ZHRhAAAAWW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALGlsc3QAAAAkqXRvbwAAABxkYXRhAAAAAQAAAABMYXZmNjMuNy4xMDAAAAAIZnJlZQAAA5dtZGF0AAACoAYF//+c3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0xIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDM6MHgxMTMgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTEgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz02IGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MyBiX3B5cmFtaWQ9MiBiX2FkYXB0PTEgYl9iaWFzPTAgZGlyZWN0PTEgd2VpZ2h0Yj0xIG9wZW5fZ29wPTAgd2VpZ2h0cD0yIGtleWludD0yNTAga2V5aW50X21pbj0xMiBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAAD5liIQAEP/+5sD5llmhO3+DcGnWgOpK6Bd1zyG9OIBlyGh5c+AAT1Kde4uIhFiuFsBFgAADohsQFbKZLN40uQAAAA1BmiRsQQ/+qlUAAIWAAAAACUGeQniG/wABdwAAAAkBnmF0Qz8AAccAAAAJAZ5jakM/AAHHAAAAEkGaaEmoQWiZTAh///6plgACBwAAAAtBnoZFESw3/wABdwAAAAkBnqV0Qz8AAccAAAAJAZ6nakM/AAHHAAAAEkGaq0moQWyZTAhn//6eEAAPmAAAAAtBnslFFSw3/wABdwAAAAkBnupqQz8AAcc=";

export function getMockMp4Bytes(): Uint8Array {
  const buf = Buffer.from(MOCK_MP4_BASE64, "base64");
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

interface MockJobState {
  providerJobId: string;
  submittedAtMs: number;
  prompt: string;
}

export interface MockVideoProviderOptions {
  queuedMs?: number;
  runningMs?: number;
  now?: () => number;
  modelEndpointId?: string;
}

const globalForMock = globalThis as unknown as {
  __clipforgeMockJobs?: Map<string, MockJobState>;
};

function getMockStore(): Map<string, MockJobState> {
  if (!globalForMock.__clipforgeMockJobs) {
    globalForMock.__clipforgeMockJobs = new Map<string, MockJobState>();
  }
  return globalForMock.__clipforgeMockJobs;
}

export class MockVideoProvider implements VideoProvider {
  readonly name = "mock";
  readonly modelEndpointId: string;
  private readonly queuedMs: number;
  private readonly runningMs: number;
  private readonly now: () => number;

  constructor(options?: MockVideoProviderOptions) {
    this.queuedMs = options?.queuedMs ?? 1200;
    this.runningMs = options?.runningMs ?? 1500;
    this.now = options?.now ?? (() => Date.now());
    this.modelEndpointId = options?.modelEndpointId ?? "mock/seedance-fast-t2v";
  }

  async submit(params: ProviderSubmitInput): Promise<ProviderSubmitResult> {
    const parsed = providerSubmitInputSchema.parse(params);

    if (parsed.prompt.includes("[MOCK_SUBMIT_422]")) {
      throw new ProviderError("Mock validation error: rejected prompt", {
        statusCode: 422,
        errorType: "bad_request",
      });
    }
    if (parsed.prompt.includes("[MOCK_SUBMIT_503]")) {
      throw new ProviderError("Mock upstream runner unavailable", {
        statusCode: 503,
        errorType: "runner_scheduling_failure",
      });
    }

    const createdAtMs = this.now();
    const providerJobId = `mock_${createdAtMs}_${randomUUID().slice(0, 8)}`;
    getMockStore().set(providerJobId, {
      providerJobId,
      submittedAtMs: createdAtMs,
      prompt: parsed.prompt,
    });

    return providerSubmitResultSchema.parse({
      providerJobId,
      modelEndpointId: this.modelEndpointId,
    });
  }

  private getSubmittedAtMs(providerJobId: string): number {
    const stored = getMockStore().get(providerJobId);
    if (stored) {
      return stored.submittedAtMs;
    }
    // Fallback across HMR/worker boundary: extract embedded timestamp if present
    const match = /^mock_(\d+)_/.exec(providerJobId);
    if (match?.[1]) {
      return Number(match[1]);
    }
    return this.now() - (this.queuedMs + this.runningMs + 1);
  }

  async getStatus(providerJobId: string): Promise<ProviderStatusResult> {
    const stored = getMockStore().get(providerJobId);
    const elapsed = this.now() - this.getSubmittedAtMs(providerJobId);

    if (elapsed < this.queuedMs) {
      return providerStatusResultSchema.parse({
        state: "IN_QUEUE",
        queuePosition: 1,
      });
    }

    if (elapsed < this.queuedMs + this.runningMs) {
      return providerStatusResultSchema.parse({
        state: "IN_PROGRESS",
      });
    }

    if (stored?.prompt.includes("[MOCK_RUN_FAIL]")) {
      return providerStatusResultSchema.parse({
        state: "FAILED",
        errorMessage: "Mock provider failed during generation",
        errorCode: "MOCK_GENERATION_FAILED",
        retryable: false,
      });
    }

    return providerStatusResultSchema.parse({
      state: "COMPLETED",
    });
  }

  async getResult(providerJobId: string): Promise<ProviderVideoResult> {
    const stored = getMockStore().get(providerJobId);
    if (stored?.prompt.includes("[MOCK_RESULT_FAIL]")) {
      throw new ProviderError("Mock failed to fetch result", {
        statusCode: 500,
        errorType: "internal_error",
      });
    }
    const bytes = getMockMp4Bytes();
    return providerVideoResultSchema.parse({
      videoUrl: `mock://clipforge/${encodeURIComponent(providerJobId)}.mp4`,
      contentType: "video/mp4",
      fileSizeBytes: bytes.byteLength,
      seed: 42,
    });
  }

  async cancel(providerJobId: string): Promise<void> {
    getMockStore().delete(providerJobId);
  }
}
