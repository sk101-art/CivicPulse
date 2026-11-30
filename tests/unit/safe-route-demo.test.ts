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

import { NextRequest } from "next/server";
import { getServerSession } from "next-auth/next";
import { Band, Category } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { POST as safeRoutePOST } from "@/app/api/routes/safe/route";
import { googleMapsRouteUrl } from "@/components/map/RoutePanel";
import { SCENARIOS, ANCHORED_SCENARIOS, NHCE_ANCHOR, pickSegments, haversineM, type CandidateSegment } from "../../scripts/lib/highway-demo";
import { formatDisplayId } from "@/lib/issues/displayId";

function routeRequest(body: unknown) {
  return new NextRequest("http://localhost/api/routes/safe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("safe-route API reroutes around confirmed hazards", () => {
  let findManySpy: { mockRestore: () => void } | null = null;
  const STRAIGHT = { coords: [[12.99, 77.69], [12.995, 77.695]], distanceMeters: 1200, travelTimeSeconds: 180, trafficDelaySeconds: 40, travelMode: "motorcycle" };
  const DETOUR = { coords: [[12.99, 77.69], [12.99, 77.695], [12.995, 77.695]], distanceMeters: 1500, travelTimeSeconds: 240, trafficDelaySeconds: 0, travelMode: "motorcycle" };

  beforeEach(() => {
    // Re-armed every test so no other test's mock reset can turn this into a 401.
    vi.mocked(getServerSession).mockResolvedValue(SESSION as never);
    // The router only finds the detour when asked to avoid something.
    calculateTomTomRoute.mockImplementation(async (opts: { avoidAreas?: unknown[] }) => ({
      routes: [opts.avoidAreas?.length ? DETOUR : STRAIGHT],
      cached: false,
    }));
  });

  afterEach(() => {
    findManySpy?.mockRestore();
    findManySpy = null;
    calculateTomTomRoute.mockReset();
  });

  const post = (extra: Record<string, unknown> = {}) =>
    safeRoutePOST(
      routeRequest({
        origin: { latitude: 12.99, longitude: 77.69 },
        destination: { latitude: 12.995, longitude: 77.695 },
        vehicle: "motorcycle",
        ...extra,
      })
    );

  it("avoids a full closure whatever its band, and reports the desk's effective band", async () => {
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
        address: "Outer Ring Road (Demo)",
        segment: null,
      },
    ] as never);

    const res = await post();
    expect(res.status).toBe(200);
    const body = await res.json();

    // Only confirmed issues reroute anyone.
    const where = findMany.mock.calls[0][0]?.where as { status: { in: string[] } };
    expect(where.status.in).toContain("CONFIRMED");
    expect(where.status.in).not.toContain("OPEN");

    const firstCall = calculateTomTomRoute.mock.calls[0][0] as { avoidAreas?: unknown[]; traffic?: boolean };
    expect(firstCall.avoidAreas).toHaveLength(1);
    expect(firstCall.traffic).toBe(true);
    expect(body.closuresAvoided).toBe(1);
    expect(body.routes[body.selectedRouteIndex].duration).toBe(240);
    expect(Array.isArray(body.routes[0].issues)).toBe(true);
  });

  it("detours around a critical pothole that is not a closure, and lists it on the fast route", async () => {
    const findMany = vi.spyOn(prisma.issue, "findMany");
    findManySpy = findMany;
    findMany.mockResolvedValue([
      {
        id: "pothole-1",
        category: Category.POTHOLES,
        priority: 88,
        band: Band.HIGH,
        bandOverride: Band.CRITICAL,
        blockedShare: "partial",
        lat: 12.9925,
        lng: 77.6925,
        address: null,
        segment: { name: "Outer Ring Road" },
      },
    ] as never);

    const body = await (await post({ beta: 0.15 })).json();
    expect(calculateTomTomRoute).toHaveBeenCalledTimes(2);
    const rec = body.routes[body.selectedRouteIndex];
    expect(rec.duration).toBe(240);
    expect(rec.avoidedIds).toEqual(["pothole-1"]);
    const fast = body.routes[body.fastestRouteIndex];
    expect(fast.issues[0]).toMatchObject({ id: "pothole-1", band: "CRITICAL", title: "Outer Ring Road", serious: true });
    expect(body.explanation).toMatch(/Avoids a critical pothole/);
  });

  it("asks for no avoid areas when the corridor is clear", async () => {
    const findMany = vi.spyOn(prisma.issue, "findMany");
    findManySpy = findMany;
    findMany.mockResolvedValue([] as never);
    const res = await post();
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
    for (const s of [...SCENARIOS, ...ANCHORED_SCENARIOS]) expect(demoPhotoForCategory(s.category)).not.toMatch(/photo-missing/);
  });

  it("pins a critical, passable hazard on ORR at New Horizon College, plus a low-priority one", () => {
    const [crater, low] = ANCHORED_SCENARIOS;
    expect(crater).toMatchObject({ band: Band.CRITICAL, blocked: "partial", category: Category.POTHOLES });
    expect(crater.roadClasses).not.toContain("secondary"); // snaps to the highway, not a side street
    expect(low.band).toBe(Band.LOW);
    // Kadubeesanahalli, on the Outer Ring Road
    expect(haversineM(NHCE_ANCHOR.lat, NHCE_ANCHOR.lng, 12.9346, 77.6942)).toBeLessThan(300);
  });

  it("uses unique ids that display as memorable CP numbers", () => {
    const ids = [...SCENARIOS, ...ANCHORED_SCENARIOS].map((s) => `seed-hwy-${s.n}`);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.map(formatDisplayId)).toEqual([...SCENARIOS, ...ANCHORED_SCENARIOS].map((s) => `CP-${s.n}`));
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
