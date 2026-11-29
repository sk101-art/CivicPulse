import { withAuth } from "@/lib/api/auth";
import { deskStatusFilter } from "@/lib/desk/queueFilter";
import { apiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";
import { NextResponse } from "next/server";
import { Role, Band, Category, Prisma } from "@prisma/client";
import { withReviewContext } from "@/lib/desk/reviewContext";

const BAND_PRIORITY: Record<Band, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

export async function GET(req: Request) {
  try {
    const auth = await withAuth(Role.AUTHORITY);
    if (auth.error) {
      return auth.error;
    }

    const { searchParams } = new URL(req.url);
    const statusParam = searchParams.get("status");
    const categoryParam = searchParams.get("category");
    const agencyIdParam = searchParams.get("agencyId");
    const wardIdParam = searchParams.get("wardId");
    const slaBreachedParam = searchParams.get("slaBreached");
    const searchParam = searchParams.get("search");

    const where: Prisma.IssueWhereInput = {};

    const statusFilter = deskStatusFilter(statusParam, searchParams.get("includeClosed") === "true");
    if (statusFilter) {
      where.status = statusFilter;
    }

    if (categoryParam && categoryParam !== "ALL") {
      where.category = categoryParam as Category;
    }

    if (agencyIdParam && agencyIdParam !== "ALL") {
      where.agencyId = agencyIdParam;
    }

    if (wardIdParam && wardIdParam !== "ALL") {
      const matchedWard = await prisma.ward.findFirst({
        where: {
          OR: [
            { id: wardIdParam },
            { code: { equals: wardIdParam, mode: "insensitive" } },
            { code: { equals: `WARD-${wardIdParam.replace(/^ward-?/i, '')}`, mode: "insensitive" } },
          ],
        },
        select: { id: true },
      });
      where.wardId = matchedWard ? matchedWard.id : wardIdParam;
    }

    if (slaBreachedParam === "true") {
      where.slaBreached = true;
    }

    if (searchParam && searchParam.trim()) {
      const rawSearch = searchParam.trim();
      const strippedCp = rawSearch.replace(/^CP-/i, "");
      where.OR = [
        { id: { contains: rawSearch, mode: "insensitive" } },
        ...(strippedCp && strippedCp !== rawSearch
          ? [{ id: { contains: strippedCp, mode: "insensitive" as const } }]
          : []),
        { address: { contains: rawSearch, mode: "insensitive" } },
        { piText: { contains: rawSearch, mode: "insensitive" } },
      ];
    }

    const issues = await prisma.issue.findMany({
      where,
      include: {
        agency: { select: { id: true, code: true, name: true, slaHours: true } },
        assignments: {
          take: 1,
          orderBy: { createdAt: "desc" },
          include: { personnel: true },
        },
        _count: { select: { reports: true, comments: true } },
        reports: {
          take: 1,
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            photoUrl: true,
            photoSha256: true,
            gpsAccuracyM: true,
            capturedAt: true,
            createdAt: true,
          },
        },
      },
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    });

    // In-memory sort by PI Band (CRITICAL > HIGH > MEDIUM > LOW) then Priority desc
    issues.sort((a, b) => {
      const bandA = BAND_PRIORITY[a.bandOverride || a.band] || 0;
      const bandB = BAND_PRIORITY[b.bandOverride || b.band] || 0;
      if (bandB !== bandA) {
        return bandB - bandA;
      }
      return b.priority - a.priority;
    });

    const enriched = await withReviewContext(issues);

    return NextResponse.json(
      {
        issues: enriched,
        total: enriched.length,
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  } catch (error: unknown) {
    console.error("Failed to fetch desk queue:", error);
    return apiError(500, "INTERNAL_ERROR", "Internal error fetching desk queue");
  }
}
