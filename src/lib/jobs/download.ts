import { lookup } from "node:dns/promises";
import net from "node:net";
import { getEnv } from "@/lib/env";
import { ProviderError } from "@/lib/errors";
import { getMockMp4Bytes } from "@/lib/providers/mock";
import {
  type AllowedVideoContentType,
  normalizeVideoContentType,
} from "@/lib/storage/types";

export interface DownloadedVideo {
  bytes: Uint8Array;
  contentType: AllowedVideoContentType;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fe80:") ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd")
    ) {
      return true;
    }
  }
  return false;
}

async function assertSafeRemoteHttpsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ProviderError("Invalid provider video URL", {
      statusCode: 502,
      errorType: "invalid_video_url",
    });
  }

  if (parsed.protocol !== "https:") {
    throw new ProviderError("Provider video URL must use HTTPS", {
      statusCode: 502,
      errorType: "insecure_video_url",
    });
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new ProviderError("Blocked private provider video host", {
      statusCode: 502,
      errorType: "blocked_video_host",
    });
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new ProviderError("Blocked private IP for provider video URL", {
        statusCode: 502,
        errorType: "blocked_video_ip",
      });
    }
    return parsed;
  }

  const records = await lookup(host, { all: true });
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new ProviderError("Provider video host resolved to private IP", {
        statusCode: 502,
        errorType: "blocked_video_ip",
      });
    }
  }

  return parsed;
}

export async function downloadProviderVideo(
  videoUrl: string,
  expectedContentType?: string,
): Promise<DownloadedVideo> {
  const env = getEnv();

  if (videoUrl.startsWith("mock://")) {
    if (env.VIDEO_PROVIDER !== "mock") {
      throw new ProviderError("Mock video URL is not allowed outside mock mode", {
        statusCode: 500,
        errorType: "invalid_provider_url",
      });
    }
    const contentType = normalizeVideoContentType(expectedContentType ?? "video/mp4");
    if (!contentType) {
      throw new ProviderError("Invalid mock content type", { statusCode: 500 });
    }
    return {
      bytes: getMockMp4Bytes(),
      contentType,
    };
  }

  const safeUrl = await assertSafeRemoteHttpsUrl(videoUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  let response: Response;
  try {
    response = await fetch(safeUrl.toString(), {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeout);
    const isTimeout = err instanceof Error && err.name === "AbortError";
    throw new ProviderError(
      `Failed to download provider video: ${err instanceof Error ? err.message : "unknown"}`,
      { statusCode: 502, isTimeout },
    );
  }
  clearTimeout(timeout);

  if (!response.ok) {
    throw new ProviderError(
      `Provider video download returned HTTP ${response.status}`,
      { statusCode: response.status },
    );
  }

  const contentType = normalizeVideoContentType(
    response.headers.get("content-type") ?? expectedContentType,
  );
  if (!contentType) {
    throw new ProviderError(
      `Unsupported video content type: ${response.headers.get("content-type") ?? "unknown"}`,
      { statusCode: 422, errorType: "bad_request" },
    );
  }

  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > env.MAX_VIDEO_BYTES) {
      throw new ProviderError(
        `Video size (${declaredLength} bytes) exceeds MAX_VIDEO_BYTES (${env.MAX_VIDEO_BYTES})`,
        { statusCode: 422, errorType: "bad_request" },
      );
    }
  }

  if (!response.body) {
    throw new ProviderError("Empty response body when downloading video", {
      statusCode: 502,
    });
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > env.MAX_VIDEO_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new ProviderError(
          `Video download exceeded MAX_VIDEO_BYTES (${env.MAX_VIDEO_BYTES})`,
          { statusCode: 422, errorType: "bad_request" },
        );
      }
      chunks.push(value);
    }
  }

  if (totalBytes === 0) {
    throw new ProviderError("Downloaded video file is empty", {
      statusCode: 502,
      errorType: "runner_incomplete_response",
    });
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { bytes: combined, contentType };
}
