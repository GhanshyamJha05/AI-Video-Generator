import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { handleRouteError } from "@/lib/http";
import { enhancePrompt } from "@/lib/prompts/enhance";

export async function POST(request: NextRequest) {
  try {
    await requireAuth(request);
    const body = (await request.json()) as unknown;
    const rawPrompt =
      typeof body === "object" && body !== null && "prompt" in body
        ? (body as { prompt: unknown }).prompt
        : "";
    const result = await enhancePrompt(typeof rawPrompt === "string" ? rawPrompt : "");
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
