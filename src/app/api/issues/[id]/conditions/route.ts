import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";

export const dynamic = "force-dynamic";

const SAMPLE_WINDOW_DAYS = 14;
const FORECAST_HOURS = 72;

/**
 * GET /api/issues/[id]/conditions (desk staff)
 * Everything the priority index is computed from, as stored: the recorded breakdown, the
 * TomTom traffic samples for this issue (last 14 days) and the ward's 72-hour forecast.
 * Read-only and database-only: no provider is called, so opening an issue spends no quota.
 * Missing data is returned as empty, never filled in.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await withAuth(Role.AUTHORITY);
    if (auth.error) return auth.error;

    const { id } = await params;
    const issue = await prisma.issue.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        priority: true,
        band: true,
        bandOverride: true,
        bandOverrideNote: true,
        piBreakdown: true,
        piText: true,
        wardId: true,
        updatedAt: true,
      },
    });
    if (!issue) return apiError(404, "NOT_FOUND", `Issue '${id}' not found`);

    const now = new Date();
    const pointKey = issue.wardId || "pilot";
    const [ward, forecast, samples] = await Promise.all([
      issue.wardId
        ? prisma.ward.findUnique({ where: { id: issue.wardId }, select: { name: true } })
        : Promise.resolve(null),
      prisma.weatherForecast.findMany({
        where: { pointKey, hour: { gte: now, lte: new Date(now.getTime() + FORECAST_HOURS * 3600_000) } },
        orderBy: { hour: "asc" },
        select: { hour: true, precipMm: true, precipProb: true, tempC: true, fetchedAt: true },
      }),
      prisma.trafficSample.findMany({
        where: { issueId: issue.id, sampledAt: { gte: new Date(now.getTime() - SAMPLE_WINDOW_DAYS * 86400_000) } },
        orderBy: { sampledAt: "asc" },
        take: 500,
        select: { sampledAt: true, congestionR: true, currentSpeed: true, freeFlowSpeed: true, isSeed: true },
      }),
    ]);

    const fetchedAt = forecast.reduce<Date | null>(
      (latest, r) => (!latest || r.fetchedAt > latest ? r.fetchedAt : latest),
      null
    );

    return NextResponse.json(
      {
        priority: {
          status: issue.status,
          pi: issue.priority,
          band: issue.band,
          bandOverride: issue.bandOverride,
          bandOverrideNote: issue.bandOverrideNote,
          breakdown: issue.piBreakdown,
          text: issue.piText,
        },
        traffic: {
          windowDays: SAMPLE_WINDOW_DAYS,
          samples: samples.map((s) => ({
            sampledAt: s.sampledAt.toISOString(),
            congestionPct: Math.round(s.congestionR * 100),
            currentSpeed: s.currentSpeed,
            freeFlowSpeed: s.freeFlowSpeed,
            isSeed: s.isSeed,
          })),
        },
        weather: {
          source: issue.wardId ? "ward" : "pilot",
          wardName: ward?.name ?? null,
          fetchedAt: fetchedAt ? fetchedAt.toISOString() : null,
          totalRainMm: Math.round(forecast.reduce((sum, r) => sum + r.precipMm, 0) * 10) / 10,
          hours: forecast.map((r) => ({
            hour: r.hour.toISOString(),
            precipMm: r.precipMm,
            precipProb: r.precipProb,
            tempC: r.tempC,
          })),
        },
      },
      { status: 200, headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err: unknown) {
    console.error("GET /api/issues/[id]/conditions failed:", err);
    return apiError(500, "INTERNAL_ERROR", "Failed to load issue conditions");
  }
}
