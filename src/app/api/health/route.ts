import { connection, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getVideoProvider } from "@/lib/providers";

export async function GET() {
  await connection();
  await prisma.$queryRaw`SELECT 1`;
  const provider = getVideoProvider();
  return NextResponse.json({
    ok: true,
    provider: provider.name,
    modelEndpointId: provider.modelEndpointId,
  });
}
