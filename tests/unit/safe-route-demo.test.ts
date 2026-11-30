import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("next-auth/next", () => ({ getServerSession: vi.fn() }));
const SESSION = {
  user: { id: "test-safe-route-user", email: "route@example.com", role: "CITIZEN" },
  expires: new Date(Date.now() + 3600_000).toISOString(),
};

// No network: the router returns one canned route and records what it was asked to avoid.
const calculateTomTomRoute = vi.fn();
vi.mock("@/lib/external/tomtom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/external/tomtom")>()),
  calculateTomTomRoute: (...args: unknown[]) => calculateTomTomRoute(...args),
}));
vi.mock("@/lib/routing/matchSegments", () => ({
  matchSegmentsToRoute: vi.fn().mockResolvedValue([]),
}));

import { NextRequest } from "next/server";
import { getServerSession } from "next-auth/next";
import { Band, Category } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { POST as safeRoutePOST } from "@/app/api/routes/safe/route";
import { googleMapsRouteUrl } from "@/components/map/RoutePanel";
import { SCENARIOS, pickSegments, haversineM, type CandidateSegment } from "../../scripts/lib/highway-demo";
import { formatDisplayId } from "@/lib/issues/displayId";

function routeRequest(body: unknown) {
  return new NextRequest("http://localhost/api/routes/safe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("safe-route API honours desk band overrides", () => {
  let findManySpy: { mockRestore: () => void } | null = null;

  beforeEach(() => {
    // Re-armed every test so no other test's mock reset can turn this into a 401.
    vi.mocked(getServerSession).mockResolvedValue(SESSION as never);
    calculateTomTomRoute.mockResolvedValue({
      routes: [
        {
          coords: [
            [12.99, 77.69],
            [12.995, 77.695],
          ],
          distanceMeters: 1200,
          travelTimeSeconds: 180,
          trafficDelaySeconds: 0,
          travelMode: "motorcycle",
        },
      ],
      cached: false,
    });
  });

  afterEach(() => {
    findManySpy?.mockRestore();
    findManySpy = null;
    calculateTomTomRoute.mockReset();
  });

  it("asks for closures by effective band and avoids one the desk escalated to CRITICAL", async () => {
    const findMany = vi.spyOn(prisma.issue, "findMany");
    findManySpy = findMany;
    findMany.mockResolvedValue([
      {
        id: "closure-1",
        category: Category.WATERLOGGING,
        priority: 40,
        band: Band.MEDIUM, // computed band is low…
        bandOverride: Band.CRITICAL, // …but the desk escalated it
        blockedShare: "full",
        lat: 12.9925,
        lng: 77.6925,
      },
    ] as never);

    const res = await safeRoutePOST(
      routeRequest({
        origin: { latitude: 12.99, longitude: 77.69 },
        destination: { latitude: 12.995, longitude: 77.695 },
        vehicle: "motorcycle",
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    const where = findMany.mock.calls[0][0]?.where as Record<string, unknown>;
    expect(where.blockedShare).toBe("full");
    expect(where.OR).toEqual([
      { bandOverride: Band.CRITICAL },
      { bandOverride: null, band: Band.CRITICAL },
    ]);

    const routerArgs = calculateTomTomRoute.mock.calls[0][0] as { avoidAreas?: unknown[] };
    expect(routerArgs.avoidAreas).toHaveLength(1);
    expect(body.closuresAvoided).toBe(1);
    expect(Array.isArray(body.routes[0].issues)).toBe(true);
  });

  it("reports no avoided closures when none are confirmed", async () => {
    const findMany = vi.spyOn(prisma.issue, "findMany");
    findManySpy = findMany;
    findMany.mockResolvedValue([] as never);
    const res = await safeRoutePOST(
      routeRequest({
        origin: { latitude: 12.99, longitude: 77.69 },
        destination: { latitude: 12.995, longitude: 77.695 },
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.closuresAvoided).toBe(0);
    expect((calculateTomTomRoute.mock.calls[0][0] as { avoidAreas?: unknown }).avoidAreas).toBeUndefined();
  });
});

describe("googleMapsRouteUrl keeps the chosen path", () => {
  const coords: [number, number][] = Array.from({ length: 40 }, (_, i) => [12.98 + i * 0.001, 77.68 + i * 0.001]);

  it("passes at most 8 intermediate points so Google follows the safer route", () => {
    const url = new URL(googleMapsRouteUrl(coords, "motorcycle")!);
    expect(url.searchParams.get("origin")).toBe("12.980000,77.680000");
    expect(url.searchParams.get("destination")).toBe("13.019000,77.719000");
    expect(url.searchParams.get("waypoints")!.split("|")).toHaveLength(8);
    expect(url.searchParams.get("travelmode")).toBe("driving");
  });

  it("uses walking directions for pedestrians and wheelchair users", () => {
    expect(new URL(googleMapsRouteUrl(coords, "pedestrian")!).searchParams.get("travelmode")).toBe("walking");
    expect(new URL(googleMapsRouteUrl(coords, "wheelchair")!).searchParams.get("travelmode")).toBe("walking");
  });

  it("returns null when there is no route", () => {
    expect(googleMapsRouteUrl([[12.98, 77.68]], "car")).toBeNull();
  });
});

describe("highway demo scenario", () => {
  it("opens with two full CRITICAL closures, so routing visibly avoids them", () => {
    const [a, b] = SCENARIOS;
    for (const s of [a, b]) {
      expect(s.band).toBe(Band.CRITICAL);
      expect(s.blocked).toBe("full");
    }
    expect(SCENARIOS.slice(2).every((s) => s.blocked !== "full")).toBe(true);
  });

  it("only uses categories that have a real demo photo", async () => {
    const { demoPhotoForCategory } = await import("../../prisma/seed-evidence");
    for (const s of SCENARIOS) expect(demoPhotoForCategory(s.category)).not.toMatch(/photo-missing/);
  });

  it("uses unique ids that display as memorable CP numbers", () => {
    const ids = SCENARIOS.map((s) => `seed-hwy-${s.n}`);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.map(formatDisplayId)).toEqual(SCENARIOS.map((s) => `CP-${s.n}`));
  });

  it("spans several crew skills so multi-crew planning has something to split", () => {
    const categories = new Set(SCENARIOS.map((s) => s.category));
    for (const c of [Category.POTHOLES, Category.WATERLOGGING, Category.STREETLIGHTS, Category.TRAFFIC_SIGNS, Category.ROAD_CUT]) {
      expect(categories.has(c)).toBe(true);
    }
  });

  it("picks segments in rank order and keeps them apart", () => {
    const seg = (id: string, lat: number, lng: number): CandidateSegment => ({
      id,
      name: id,
      roadClass: "trunk",
      lat,
      lng,
    });
    const candidates = [
      seg("a", 12.99, 77.69),
      seg("too-close", 12.9901, 77.6901), // ~15 m from a
      seg("b", 12.995, 77.69), // ~550 m from a
      seg("c", 13.0, 77.69),
    ];
    const picked = pickSegments(candidates, 3);
    expect(picked.map((p) => p.id)).toEqual(["a", "b", "c"]);
    for (let i = 0; i < picked.length; i++) {
      for (let j = i + 1; j < picked.length; j++) {
        expect(haversineM(picked[i].lat, picked[i].lng, picked[j].lat, picked[j].lng)).toBeGreaterThanOrEqual(250);
      }
    }
  });

  it("relaxes spacing when roads are scarce rather than placing nothing", () => {
    const candidates: CandidateSegment[] = [
      { id: "a", name: null, roadClass: "primary", lat: 12.99, lng: 77.69 },
      { id: "b", name: null, roadClass: "primary", lat: 12.9915, lng: 77.69 }, // ~167 m
    ];
    expect(pickSegments(candidates, 2).map((p) => p.id)).toEqual(["a", "b"]);
  });
});
