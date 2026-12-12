import { getEnv } from "@/lib/env";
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
      throw new Error(
        "FalVideoProvider is scheduled for Milestone 2. Set VIDEO_PROVIDER=mock for Milestone 1.",
      );
  }
}

export * from "@/lib/providers/types";
