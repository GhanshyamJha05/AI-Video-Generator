import { connection, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";

export async function GET() {
  await connection();
  const env = getEnv();
  await prisma.$queryRaw`SELECT 1`;
  return NextResponse.json({
    ok: true,
    provider: env.VIDEO_PROVIDER,
    modelEndpointId: env.FAL_MODEL_ENDPOINT_ID,
  });
}
