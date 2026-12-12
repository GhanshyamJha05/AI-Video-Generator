import { createHash, createPublicKey, verify } from "node:crypto";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { UnauthorizedError } from "@/lib/errors";

const FAL_JWKS_URL = "https://rest.fal.ai/.well-known/jwks.json";
const JWKS_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12h (fal docs: <= 24h)
const MAX_TIMESTAMP_SKEW_SECONDS = 300;

const jwkSchema = z.object({
  kty: z.string(),
  crv: z.string(),
  x: z.string().min(1),
});

const jwksResponseSchema = z.object({
  keys: z.array(jwkSchema),
});

export type FalJwk = z.infer<typeof jwkSchema>;

export const falWebhookBodySchema = z.object({
  request_id: z.string().min(1),
  gateway_request_id: z.string().optional(),
  status: z.enum(["OK", "ERROR"]),
  error: z.string().optional(),
  payload_error: z.string().optional(),
});

export type FalWebhookEvent = z.infer<typeof falWebhookBodySchema>;

let cachedJwks: { keys: FalJwk[]; fetchedAtMs: number } | null = null;

export function resetFalJwksCacheForTests(): void {
  cachedJwks = null;
}

async function fetchFalJwks(fetchImpl: typeof fetch = fetch): Promise<FalJwk[]> {
  const nowMs = Date.now();
  if (cachedJwks && nowMs - cachedJwks.fetchedAtMs < JWKS_CACHE_TTL_MS) {
    return cachedJwks.keys;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  let res: Response;
  try {
    res = await fetchImpl(FAL_JWKS_URL, {
      method: "GET",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new UnauthorizedError(
      `Failed to fetch webhook verification keys (HTTP ${res.status})`,
    );
  }

  const raw = (await res.json()) as unknown;
  const parsed = jwksResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new UnauthorizedError("Invalid JWKS response from provider");
  }

  const ed25519Keys = parsed.data.keys.filter(
    (k) => k.kty === "OKP" && k.crv === "Ed25519",
  );
  cachedJwks = { keys: ed25519Keys, fetchedAtMs: nowMs };
  return ed25519Keys;
}

export interface VerifyFalWebhookOptions {
  nowSeconds?: number;
  expectedUserId?: string;
  jwksKeys?: FalJwk[];
  fetchImpl?: typeof fetch;
}

export async function verifyAndParseFalWebhook(
  rawBody: Uint8Array,
  headers: Headers,
  options?: VerifyFalWebhookOptions,
): Promise<FalWebhookEvent> {
  const requestId = headers.get("x-fal-webhook-request-id")?.trim();
  const userId = headers.get("x-fal-webhook-user-id")?.trim();
  const timestamp = headers.get("x-fal-webhook-timestamp")?.trim();
  const signatureHex = headers.get("x-fal-webhook-signature")?.trim();

  if (!requestId || !userId || !timestamp || !signatureHex) {
    throw new UnauthorizedError("Missing required webhook signature headers");
  }

  const expectedUserId =
    options?.expectedUserId ?? getEnv().FAL_USER_ID.trim();
  if (expectedUserId && userId !== expectedUserId) {
    throw new UnauthorizedError("Webhook user ID mismatch");
  }

  if (!/^\d+$/.test(timestamp)) {
    throw new UnauthorizedError("Invalid webhook timestamp format");
  }
  const timestampInt = Number(timestamp);
  const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - timestampInt) > MAX_TIMESTAMP_SKEW_SECONDS) {
    throw new UnauthorizedError("Webhook timestamp outside ±300s window");
  }

  if (!/^[0-9a-fA-F]{128}$/.test(signatureHex)) {
    throw new UnauthorizedError("Invalid webhook signature encoding");
  }
  const signatureBytes = Buffer.from(signatureHex, "hex");

  const bodyHashHex = createHash("sha256").update(rawBody).digest("hex");
  const message = `${requestId}\n${userId}\n${timestamp}\n${bodyHashHex}`;
  const messageBytes = Buffer.from(message, "utf8");

  const keys =
    options?.jwksKeys ?? (await fetchFalJwks(options?.fetchImpl ?? fetch));
  if (keys.length === 0) {
    throw new UnauthorizedError("No Ed25519 verification keys available");
  }

  let verified = false;
  for (const jwk of keys) {
    try {
      const publicKey = createPublicKey({
        key: { kty: "OKP", crv: "Ed25519", x: jwk.x },
        format: "jwk",
      });
      if (verify(null, messageBytes, publicKey, signatureBytes)) {
        verified = true;
        break;
      }
    } catch {
      // Try next key in JWKS
    }
  }

  if (!verified) {
    throw new UnauthorizedError("Invalid webhook cryptographic signature");
  }

  let bodyJson: unknown;
  try {
    bodyJson = JSON.parse(Buffer.from(rawBody).toString("utf8")) as unknown;
  } catch {
    throw new UnauthorizedError("Webhook body is not valid JSON");
  }

  const parsedBody = falWebhookBodySchema.safeParse(bodyJson);
  if (!parsedBody.success) {
    throw new UnauthorizedError("Webhook payload failed schema validation");
  }

  return parsedBody.data;
}
