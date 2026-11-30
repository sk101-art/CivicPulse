import { prisma } from "@/lib/db/prisma";
import { env } from "@/lib/env";
import { NextResponse } from "next/server";
import { SUPABASE_STORAGE_LIMIT_BYTES } from "../../../../config/privacy";

export async function GET() {
  const results = {
    status: "ok",
    database: "Unknown",
    storage: "Unknown",
    storageUsage: "No snapshot yet (1024 MB limit)",
    tomtomKeyPresent: Boolean(env.TOMTOM_API_KEY && env.TOMTOM_API_KEY.length > 0),
    geminiKeyPresent: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.length > 0),
    groqKeyPresent: Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.length > 0),
    timestamp: new Date().toISOString(),
    release: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    environment: process.env.VERCEL_ENV ?? "local",
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
    results.database = "Healthy";

    const bucket = env.SUPABASE_EVIDENCE_BUCKET || "evidence";
    const latestSnapshot = await prisma.storageUsageSnapshot
      .findFirst({
        where: { bucket },
        orderBy: { recordedAt: "desc" },
      })
      .catch(() => null);
    if (latestSnapshot) {
      const usedMb = (Number(latestSnapshot.totalBytes) / (1024 * 1024)).toFixed(2);
      const limitMb = (Number(latestSnapshot.limitBytes || SUPABASE_STORAGE_LIMIT_BYTES) / (1024 * 1024)).toFixed(0);
      const pct = ((Number(latestSnapshot.totalBytes) / Number(latestSnapshot.limitBytes || SUPABASE_STORAGE_LIMIT_BYTES)) * 100).toFixed(1);
      results.storageUsage = `${usedMb} MB / ${limitMb} MB (${pct}%, ${latestSnapshot.fileCount} files)`;
    }
  } catch (error: unknown) {
    console.error("Health check database query failed:", error);
    results.database = "Unhealthy/Connection Error";
    results.status = "degraded";
  }

  // Storage readiness check
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    results.storage = `Configured (${env.SUPABASE_EVIDENCE_BUCKET || "evidence"})`;
  } else {
    results.storage = `Keys-later mode (${env.SUPABASE_EVIDENCE_BUCKET || "evidence"})`;
  }

  const statusCode = results.database === "Healthy" ? 200 : 503;
  return NextResponse.json(results, { status: statusCode });
}
