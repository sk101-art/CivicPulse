import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";
import { getFlowSegment } from "@/lib/external/tomtom";
import { buildPlaceProfile, delayRatioToSlowerPct } from "@/lib/traffic/profile";
import { DayType } from "@prisma/client";
import { getHourIST, isWeekendIST, getDayTypeIST, nowIST } from "@/lib/time/ist";

export const dynamic = "force-dynamic";

/**
 * GET /api/issues/[id]/traffic-live (signed-in)
 * Returns current real-time Flow segment speed vs freeFlow, slower %, confidence,
 * plus 24-hour profile sparkline for today with the current hour marked.
 * 5-minute cache TTL.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await withAuth();
    if (auth.error) {
      return auth.error;
    }

    const { id } = await params;
    const { searchParams } = new URL(_req.url);
    const reqDayType = searchParams.get("dayType")?.toUpperCase();

    const issue = await prisma.issue.findUnique({
      where: { id },
      select: {
        id: true,
        lat: true,
        lng: true,
        segmentId: true,
        bestRepairWindow: true,
        segment: {
          select: { roadClass: true },
        },
      },
    });

    if (!issue) {
      return apiError(404, "NOT_FOUND", `Issue '${id}' not found`);
    }

    // 1. Live Flow. Every value comes from TomTom; nothing is substituted when it is unavailable.
    const flow = await getFlowSegment(issue.lat, issue.lng).catch(() => null);
    const currentSpeed = flow ? flow.currentSpeed : null;
    const freeFlowSpeed = flow ? flow.freeFlowSpeed : null;
    const slowerPct =
      currentSpeed !== null && freeFlowSpeed !== null && freeFlowSpeed > 0
        ? currentSpeed < freeFlowSpeed
          ? Math.round(((freeFlowSpeed - currentSpeed) / freeFlowSpeed) * 100)
          : 0
        : null;

    const roadClass = flow?.frc || issue.segment?.roadClass || null;
    const confidence = flow ? flow.confidence : null;

    // TomTom flow responses are cached for up to 15 minutes (src/lib/external/tomtom.ts).
    const summary = !flow
      ? "TomTom live flow unavailable for this location right now"
      : slowerPct && slowerPct > 0
        ? `Live: ${currentSpeed} km/h vs ${freeFlowSpeed} free-flow (${slowerPct}% slower) · TomTom, may be cached up to 15 min`
        : `Live: ${currentSpeed} km/h (free-flow) · TomTom, may be cached up to 15 min`;

    // 2. 24-hour profile for matched day type (best repair window day type or requested day type) in IST
    const now = nowIST();
    const currentHour = getHourIST(now);
    const todayDayType = isWeekendIST(now) ? DayType.WEEKEND : DayType.WEEKDAY;

    const storedDayType = (issue.bestRepairWindow as { dayType?: string } | null)?.dayType;
    const targetDayType: DayType =
      reqDayType === "WEEKDAY" || reqDayType === "WEEKEND"
        ? (reqDayType as DayType)
        : storedDayType === "WEEKEND"
          ? DayType.WEEKEND
          : storedDayType === "WEEKDAY"
            ? DayType.WEEKDAY
            : todayDayType;

    const profileResult = await buildPlaceProfile({
      id: issue.id,
      lat: issue.lat,
      lng: issue.lng,
      segmentId: issue.segmentId,
      roadClass: issue.segment?.roadClass,
    });

    const targetProfile = profileResult.points
      .filter((p) => p.dayType === targetDayType)
      .sort((a, b) => a.hour - b.hour)
      .map((p) => ({
        hour: p.hour,
        delayRatio: p.delayRatio,
        // Same measure as live flow and stored samples: % slower than free flow.
        congestionPct: delayRatioToSlowerPct(p.delayRatio),
        isCurrentHour: p.hour === currentHour && targetDayType === todayDayType,
        source: p.source,
        isEstimated: p.source === "ESTIMATED",
      }));

    return NextResponse.json(
      {
        live: {
          currentSpeed,
          freeFlowSpeed,
          congestionPct: slowerPct,
          slowerPct,
          roadClass,
          confidence,
          summary,
          available: Boolean(flow),
          requestedAt: now.toISOString(),
        },
        profile24h: targetProfile,
        currentHour,
        dayType: targetDayType,
        source: profileResult.source,
        fromCache: profileResult.fromCache,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "private, max-age=300",
        },
      }
    );
  } catch (error: unknown) {
    console.error("GET /api/issues/[id]/traffic-live error (returning graceful unavailable):", error);
    // Graceful fallback on DB errors or overload instead of 500
    const now = nowIST();
    return NextResponse.json(
      {
        live: {
          currentSpeed: null,
          freeFlowSpeed: null,
          congestionPct: null,
          slowerPct: null,
          roadClass: null,
          confidence: null,
          summary: "Live traffic temporarily unavailable",
          available: false,
          requestedAt: now.toISOString(),
          unavailable: true,
        },
        profile24h: [],
        currentHour: getHourIST(now),
        dayType: isWeekendIST(now) ? DayType.WEEKEND : DayType.WEEKDAY,
        source: "ESTIMATED",
        fromCache: false,
        unavailable: true,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "private, max-age=60",
        },
      }
    );
  }
}
