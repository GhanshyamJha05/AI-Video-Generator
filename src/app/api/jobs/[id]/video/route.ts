import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/errors";
import { handleRouteError } from "@/lib/http";
import { getOwnedJobOrThrow } from "@/lib/jobs/service";
import {
  extensionForContentType,
  getStorage,
  normalizeVideoContentType,
} from "@/lib/storage";

export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { id } = await ctx.params;
    const job = await getOwnedJobOrThrow(id, auth.userId);

    if (job.status !== "SUCCEEDED" || !job.storageKey) {
      throw new NotFoundError("Video is not ready");
    }

    const bytes = await getStorage().read(job.storageKey);
    if (!bytes) {
      throw new NotFoundError("Stored video file missing");
    }

    const isDownload = request.nextUrl.searchParams.get("download") === "1";
    const contentType =
      normalizeVideoContentType(job.contentType) ?? "video/mp4";
    const ext = extensionForContentType(contentType);
    const body = new Blob([new Uint8Array(bytes)], { type: contentType });

    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(body.size),
        "Cache-Control": "private, no-store",
        "Content-Disposition": isDownload
          ? `attachment; filename="clipforge-${job.id}.${ext}"`
          : `inline; filename="clipforge-${job.id}.${ext}"`,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
