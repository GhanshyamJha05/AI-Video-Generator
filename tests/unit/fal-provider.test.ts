import { describe, expect, it } from "vitest";
import { ProviderError } from "@/lib/errors";
import { FalVideoProvider } from "@/lib/providers/fal";

describe("FalVideoProvider", () => {
  it("submits exact Seedance schema payload and validates response", async () => {
    let capturedUrl = "";
    let capturedAuth = "";
    let capturedBody: Record<string, unknown> = {};

    const provider = new FalVideoProvider({
      apiKey: "test-fal-key",
      modelEndpointId: "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video",
      webhookUrl: "https://example.com/api/webhooks/fal",
      fetchImpl: async (input, init) => {
        capturedUrl = String(input);
        const headers = new Headers(init?.headers);
        capturedAuth = headers.get("authorization") ?? "";
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ request_id: "req-123" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const submitted = await provider.submit({
      jobId: "job_1",
      prompt: "A red panda in bamboo forest",
      aspectRatio: "9:16",
      resolution: "720p",
      durationSeconds: 5,
    });

    expect(submitted.providerJobId).toBe("req-123");
    expect(capturedUrl).toBe(
      "https://queue.fal.run/fal-ai/bytedance/seedance/v1/pro/fast/text-to-video?fal_webhook=https%3A%2F%2Fexample.com%2Fapi%2Fwebhooks%2Ffal",
    );
    expect(capturedAuth).toBe("Key test-fal-key");
    expect(capturedBody).toEqual({
      prompt: "A red panda in bamboo forest",
      aspect_ratio: "9:16",
      resolution: "720p",
      duration: "5",
      enable_safety_checker: true,
    });
  });

  it("maps queue status states and completed errors", async () => {
    const responses = [
      { status: "IN_QUEUE", queue_position: 3 },
      { status: "IN_PROGRESS" },
      { status: "COMPLETED" },
      {
        status: "COMPLETED",
        error: "Prompt violated safety checker",
        error_type: "bad_request",
      },
    ];
    let idx = 0;

    const provider = new FalVideoProvider({
      apiKey: "test-fal-key",
      modelEndpointId: "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video",
      fetchImpl: async () =>
        new Response(JSON.stringify(responses[idx++]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });

    expect(await provider.getStatus("req-1")).toEqual({
      state: "IN_QUEUE",
      queuePosition: 3,
    });
    expect(await provider.getStatus("req-1")).toEqual({
      state: "IN_PROGRESS",
    });
    expect(await provider.getStatus("req-1")).toEqual({
      state: "COMPLETED",
    });
    expect(await provider.getStatus("req-1")).toEqual({
      state: "FAILED",
      errorMessage: "Prompt violated safety checker",
      errorCode: "bad_request",
      retryable: false,
    });
  });

  it("validates getResult output and rejects malformed responses", async () => {
    const provider = new FalVideoProvider({
      apiKey: "test-fal-key",
      modelEndpointId: "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            video: {
              url: "https://v3.fal.media/files/monkey/clip.mp4",
              content_type: "video/mp4",
              file_size: 12345,
            },
            seed: 42,
          }),
          { status: 200 },
        ),
    });

    const result = await provider.getResult("req-1");
    expect(result.videoUrl).toBe("https://v3.fal.media/files/monkey/clip.mp4");
    expect(result.contentType).toBe("video/mp4");
    expect(result.fileSizeBytes).toBe(12345);
    expect(result.seed).toBe(42);

    const badProvider = new FalVideoProvider({
      apiKey: "test-fal-key",
      modelEndpointId: "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video",
      fetchImpl: async () =>
        new Response(JSON.stringify({ detail: "Invalid duration", error_type: "bad_request" }), {
          status: 422,
        }),
    });

    await expect(badProvider.getResult("req-bad")).rejects.toBeInstanceOf(
      ProviderError,
    );
  });
});
