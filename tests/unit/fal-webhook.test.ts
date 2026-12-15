import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { UnauthorizedError } from "@/lib/errors";
import {
  resetFalJwksCacheForTests,
  verifyAndParseFalWebhook,
} from "@/lib/providers/fal-webhook";

function createSignedWebhookRequest(params: {
  requestId: string;
  userId: string;
  timestamp: string;
  body: string;
}) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as {
    kty: string;
    crv: string;
    x: string;
  };

  const bodyBytes = Buffer.from(params.body, "utf8");
  const bodyHashHex = createHash("sha256").update(bodyBytes).digest("hex");
  const message = `${params.requestId}\n${params.userId}\n${params.timestamp}\n${bodyHashHex}`;
  const signatureHex = sign(null, Buffer.from(message, "utf8"), privateKey).toString(
    "hex",
  );

  const headers = new Headers({
    "x-fal-webhook-request-id": params.requestId,
    "x-fal-webhook-user-id": params.userId,
    "x-fal-webhook-timestamp": params.timestamp,
    "x-fal-webhook-signature": signatureHex,
  });

  return { bodyBytes, headers, jwk };
}

describe("fal.ai Ed25519 JWKS webhook verifier", () => {
  it("accepts a valid Ed25519 signed webhook within ±300s", async () => {
    const nowSeconds = 1_700_000_000;
    const body = JSON.stringify({
      request_id: "req-abc",
      gateway_request_id: "req-abc",
      status: "OK",
      payload: { video: { url: "https://v3.fal.media/clip.mp4" }, seed: 1 },
    });
    const { bodyBytes, headers, jwk } = createSignedWebhookRequest({
      requestId: "req-abc",
      userId: "fal-user-1",
      timestamp: String(nowSeconds - 30),
      body,
    });

    const event = await verifyAndParseFalWebhook(bodyBytes, headers, {
      nowSeconds,
      expectedUserId: "fal-user-1",
      jwksKeys: [jwk],
    });

    expect(event.request_id).toBe("req-abc");
    expect(event.status).toBe("OK");
  });

  it("rejects tampered body, stale timestamp, and user mismatch", async () => {
    const nowSeconds = 1_700_000_000;
    const body = JSON.stringify({ request_id: "req-abc", status: "OK" });
    const { headers, jwk } = createSignedWebhookRequest({
      requestId: "req-abc",
      userId: "fal-user-1",
      timestamp: String(nowSeconds),
      body,
    });

    // Tampered body
    await expect(
      verifyAndParseFalWebhook(
        Buffer.from(JSON.stringify({ request_id: "req-hacked", status: "OK" })),
        headers,
        { nowSeconds, expectedUserId: "fal-user-1", jwksKeys: [jwk] },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    // Stale timestamp (> 300s)
    await expect(
      verifyAndParseFalWebhook(Buffer.from(body), headers, {
        nowSeconds: nowSeconds + 301,
        expectedUserId: "fal-user-1",
        jwksKeys: [jwk],
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    // Wrong user ID
    await expect(
      verifyAndParseFalWebhook(Buffer.from(body), headers, {
        nowSeconds,
        expectedUserId: "different-user",
        jwksKeys: [jwk],
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("fetches and caches JWKS keys without hitting the network", async () => {
    resetFalJwksCacheForTests();
    const nowSeconds = 1_700_000_000;
    const body = JSON.stringify({ request_id: "req-cached", status: "OK" });
    const { bodyBytes, headers, jwk } = createSignedWebhookRequest({
      requestId: "req-cached",
      userId: "fal-user-1",
      timestamp: String(nowSeconds),
      body,
    });

    let jwksFetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      jwksFetchCount += 1;
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    };

    await verifyAndParseFalWebhook(bodyBytes, headers, {
      nowSeconds,
      expectedUserId: "fal-user-1",
      fetchImpl: mockFetch,
    });
    await verifyAndParseFalWebhook(bodyBytes, headers, {
      nowSeconds,
      expectedUserId: "fal-user-1",
      fetchImpl: mockFetch,
    });

    expect(jwksFetchCount).toBe(1);
    resetFalJwksCacheForTests();
  });
});
