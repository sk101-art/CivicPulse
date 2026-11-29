import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { Prisma, Status, Category } from "@prisma/client";

import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { visibleIssueWhere } from "@/lib/issues/visibility";

function toNumber(value: string | null): number | null {
  if (value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n;
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = session.user.role;
  if (role !== "CITIZEN" && role !== "AUTHORITY") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = new URL(req.url);
  const lat = toNumber(url.searchParams.get("lat"));
  const lng = toNumber(url.searchParams.get("lng"));
  if (lat == null || lng == null || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return NextResponse.json({ error: "Invalid lat/lng" }, { status: 400 });
  }

  const radiusRaw = toNumber(url.searchParams.get("radius"));
  const radius = clamp(radiusRaw ?? 500, 50, 2000);

  const status = url.searchParams.get("status");
  const category = url.searchParams.get("category");

  // Bounding box pre-filter (meters -> degrees)
  const latDelta = radius / 111_320;
  const lngDelta = radius / (111_320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));

  const where: Prisma.IssueWhereInput = {
    lat: { gte: lat - latDelta, lte: lat + latDelta },
    lng: { gte: lng - lngDelta, lte: lng + lngDelta },
    // Unconfirmed and rejected reports are visible only to staff and their own reporters.
    AND: [visibleIssueWhere({ id: session.user.id, role })],
  };

  if (status && status !== "ALL") {
    where.status = status as Status;
  }
  if (category && category !== "ALL") {
    where.category = category as Category;
  }

  const candidates = await prisma.issue.findMany({
    where,
    select: {
      id: true,
      lat: true,
      lng: true,
      status: true,
      category: true,
      priority: true,
      address: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 250,
  });

  const reports = candidates
    .filter((r) => haversineMeters(lat, lng, r.lat, r.lng) <= radius)
    .map((r) => ({
      id: r.id,
      latitude: r.lat,
      longitude: r.lng,
      lat: r.lat,
      lng: r.lng,
      title: `${(r.category || "OTHER").replace(/_/g, " ")} at ${r.address || "Location"}`,
      status: r.status,
      category: r.category,
      priorityScore: r.priority,
      address: r.address,
      createdAt: r.createdAt,
    }));

  return NextResponse.json({
    radius,
    count: reports.length,
    reports,
  });
}
