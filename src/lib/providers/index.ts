import { getEnv } from "@/lib/env";
import { FalVideoProvider } from "@/lib/providers/fal";
import { MockVideoProvider } from "@/lib/providers/mock";
import type { VideoProvider } from "@/lib/providers/types";

let overrideProvider: VideoProvider | null = null;

export function setVideoProviderForTests(provider: VideoProvider | null): void {
  overrideProvider = provider;
}

export function getVideoProvider(): VideoProvider {
  if (overrideProvider) {
    return overrideProvider;
  }
  const env = getEnv();
  switch (env.VIDEO_PROVIDER) {
    case "mock":
      return new MockVideoProvider({
        modelEndpointId: "mock/seedance-fast-t2v",
      });
    case "fal":
      return new FalVideoProvider({
        apiKey: env.FAL_KEY,
        modelEndpointId: env.FAL_MODEL_ENDPOINT_ID,
        webhookUrl: env.FAL_WEBHOOK_URL,
      });
  }
}

export * from "@/lib/providers/types";
