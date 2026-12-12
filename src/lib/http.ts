import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError, RateLimitError } from "@/lib/errors";
import { logger } from "@/lib/logger";

export function handleRouteError(err: unknown): NextResponse {
  unstable_rethrow(err);
  if (err instanceof RateLimitError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          retryAfterSeconds: err.retryAfterSeconds,
        },
      },
      {
        status: err.statusCode,
        headers: {
          "Retry-After": String(err.retryAfterSeconds),
        },
      },
    );
  }

  if (err instanceof AppError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
        },
      },
      { status: err.statusCode },
    );
  }

  if (err instanceof ZodError) {
    const message = err.issues
      .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
      .join("; ");
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message,
        },
      },
      { status: 400 },
    );
  }

  logger.error({
    event: "unhandled_route_error",
    error: err instanceof Error ? err.message : "unknown",
  });

  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred",
      },
    },
    { status: 500 },
  );
}
