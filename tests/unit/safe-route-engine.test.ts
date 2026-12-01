import { describe, it, expect, vi } from "vitest";
import { Category } from "@prisma/client";
import {
  planSafeRoute,
  hazardImpact,
  distanceToPolylineM,
  seriousThreshold,
  type HazardInput,
  type Router,
} from "@/lib/routing/safeRoute";
import { impactDeltas } from "@/lib/routing/impact";
import { assessHazard, passes, isRoadClosure } from "@/lib/routing/safeRoute";

// A 1.1 km straight road, and a detour around its midpoint that takes 2 minutes longer.
const O = { latitude: 12.99, longitude: 77.69 };
const D = { latitude: 13.0, longitude: 77.69 };
const STRAIGHT = { coords: [[12.99, 77.69], [12.995, 77.69], [13.0, 77.69]] as Array<[number, number]>, distanceMeters: 1110, travelTimeSeconds: 300, trafficDelaySeconds: 60 };
const DETOUR = { coords: [[12.99, 77.69], [12.99, 77.695], [13.0, 77.695], [13.0, 77.69]] as Array<[number, number]>, distanceMeters: 2200, travelTimeSeconds: 420, trafficDelaySeconds: 0 };
const NOON = new Date("2026-11-30T06:30:00Z"); // 12:00 IST, daytime

/** Router that only finds the detour when asked to avoid something. */
function fakeRouter() {
  return vi.fn<Router>(async ({ avoid }) => ({ routes: [avoid.length ? DETOUR : STRAIGHT] }));
}

const hazard = (over: Partial<HazardInput>): HazardInput => ({
  id: "h1",
  category: Category.POTHOLES,
  priority: 90,
  band: "CRITICAL",
  blockedShare: "partial",
  lat: 12.995,
  lng: 77.69,
  title: "Outer Ring Road",
  ...over,
});

describe("hazard-aware rerouting engine", () => {
  it("takes the fastest road when the user picks speed (β = 0), and still lists the hazard", async () => {
    const router = fakeRouter();
    const plan = await planSafeRoute({ origin: O, destination: D, vehicle: "motorcycle", beta: 0, hazards: [hazard({})], router, now: NOON });
    expect(router).toHaveBeenCalledTimes(1);
    expect(plan.routes[plan.recommendedIndex].travelTimeSeconds).toBe(300);
    expect(plan.routes[plan.recommendedIndex].issues.map((i) => i.id)).toEqual(["h1"]);
  });

  it("asks the router for a path around a critical pothole on the only road, and takes it", async () => {
    const router = fakeRouter();
    const plan = await planSafeRoute({ origin: O, destination: D, vehicle: "motorcycle", beta: 0.15, hazards: [hazard({})], router, now: NOON });
    expect(router).toHaveBeenCalledTimes(2);
    expect(router.mock.calls[1][0].avoid).toHaveLength(1);
    const rec = plan.routes[plan.recommendedIndex];
    expect(rec.travelTimeSeconds).toBe(420);
    expect(rec.issues).toHaveLength(0);
    expect(rec.avoidedIds).toEqual(["h1"]);
    expect(plan.routes[plan.fastestIndex].travelTimeSeconds).toBe(300);
    expect(plan.explanation).toMatch(/Avoids a critical pothole \(Outer Ring Road\), \+2 min/);
    expect(plan.routes[plan.recommendedIndex].labels).toEqual(["recommended", "safest"]);
    expect(plan.routes[plan.fastestIndex].labels).toEqual(["fastest"]);
  });

  it("weighs the hazard by vehicle: a car only detours at a safety-first setting", async () => {
    const mid = await planSafeRoute({ origin: O, destination: D, vehicle: "car", beta: 0.15, hazards: [hazard({})], router: fakeRouter(), now: NOON });
    expect(mid.routes[mid.recommendedIndex].travelTimeSeconds).toBe(300);
    const safe = await planSafeRoute({ origin: O, destination: D, vehicle: "car", beta: 0.5, hazards: [hazard({})], router: fakeRouter(), now: NOON });
    expect(safe.routes[safe.recommendedIndex].travelTimeSeconds).toBe(420);
  });

  it("always avoids a full closure, even at the fastest setting and a low band", async () => {
    const router = fakeRouter();
    const plan = await planSafeRoute({
      origin: O, destination: D, vehicle: "car", beta: 0,
      hazards: [hazard({ blockedShare: "full", band: "MEDIUM", priority: 30, category: Category.TREE_FALL })],
      router, now: NOON,
    });
    expect(router.mock.calls[0][0].avoid).toHaveLength(1);
    expect(plan.routes[plan.recommendedIndex].travelTimeSeconds).toBe(420);
    expect(plan.closuresAvoided).toBe(1);
  });

  it("does not try to route around a hazard at the destination; it flags it instead", async () => {
    const router = fakeRouter();
    const plan = await planSafeRoute({
      origin: O, destination: D, vehicle: "motorcycle", beta: 0.3,
      hazards: [hazard({ lat: 13.0, lng: 77.69 })],
      router, now: NOON,
    });
    expect(router).toHaveBeenCalledTimes(1);
    expect(plan.unavoidable.map((i) => i.id)).toEqual(["h1"]);
    expect(plan.explanation).toMatch(/start\/destination; no route avoids it/);
  });

  it("lists every issue on the route, low priority included, most severe first", async () => {
    const plan = await planSafeRoute({
      origin: O, destination: D, vehicle: "motorcycle", beta: 0.15,
      hazards: [
        hazard({ id: "trash", category: Category.TRASH, band: "LOW", priority: 12, blockedShare: "none", lat: 12.993, lng: 77.69 }),
        hazard({ id: "sign", category: Category.TRAFFIC_SIGNS, band: "MEDIUM", priority: 40, blockedShare: "none", lat: 12.997, lng: 77.69 }),
      ],
      router: fakeRouter(), now: NOON,
    });
    const rec = plan.routes[plan.recommendedIndex];
    expect(rec.travelTimeSeconds).toBe(300);
    expect(rec.issues.map((i) => i.id)).toEqual(["sign", "trash"]);
    expect(rec.issues.every((i) => !i.serious)).toBe(true);
    expect(plan.explanation).toMatch(/Passes 2 minor issues/);
  });

  it("ignores issues on parallel streets", async () => {
    const plan = await planSafeRoute({
      origin: O, destination: D, vehicle: "motorcycle", beta: 0.15,
      hazards: [hazard({ lng: 77.6905 })], // ~54 m east of the road
      router: fakeRouter(), now: NOON,
    });
    expect(plan.routes[plan.recommendedIndex].issues).toHaveLength(0);
  });
});

describe("hazard impact", () => {
  it("doubles waterlogging when it is raining", () => {
    const h = { category: Category.WATERLOGGING, priority: 50, band: "MEDIUM", blockedShare: "none" };
    expect(hazardImpact(h, "motorcycle", { now: NOON, raining: true })).toBeCloseTo(2 * hazardImpact(h, "motorcycle", { now: NOON, raining: false }));
  });

  it("never rates an issue below its band", () => {
    expect(hazardImpact({ category: Category.POTHOLES, priority: 10, band: "CRITICAL", blockedShare: "none" }, "motorcycle", { now: NOON, raining: false })).toBeCloseTo(0.85);
  });

  it("counts dark streets only at night", () => {
    const h = { category: Category.STREETLIGHTS, priority: 60, band: "HIGH", blockedShare: "none" };
    expect(hazardImpact(h, "pedestrian", { now: NOON, raining: false })).toBe(0);
    expect(hazardImpact(h, "pedestrian", { now: new Date("2026-11-30T16:30:00Z"), raining: false })).toBeGreaterThan(0.4);
  });

  it("turns detours off entirely at the fastest setting", () => {
    expect(seriousThreshold(0)).toBe(Number.POSITIVE_INFINITY);
    expect(seriousThreshold(0.5)).toBeLessThan(seriousThreshold(0.15));
  });

  it("measures distance to the route line, not just its vertices", () => {
    expect(distanceToPolylineM(12.995, 77.69, [[12.99, 77.69], [13.0, 77.69]])).toBeLessThan(1);
  });
});

describe("commuter impact counters", () => {
  it("credits the avoided hazard with the extra minutes, and only counts aggregates", async () => {
    const plan = await planSafeRoute({ origin: O, destination: D, vehicle: "motorcycle", beta: 0.15, hazards: [hazard({})], router: fakeRouter(), now: NOON });
    const deltas = impactDeltas(plan, []);
    expect(deltas.get("h1")).toEqual({ tripsRerouted: 1, secondsAdded: 120, tripsPassed: 0 });
  });

  it("counts trips that still had to pass a hazard", async () => {
    const plan = await planSafeRoute({ origin: O, destination: D, vehicle: "motorcycle", beta: 0, hazards: [hazard({})], router: fakeRouter(), now: NOON });
    expect(impactDeltas(plan, []).get("h1")).toEqual({ tripsRerouted: 0, secondsAdded: 0, tripsPassed: 1 });
  });
});

describe("conditions are applied before any route is scored", () => {
  const NIGHT = new Date("2026-11-30T16:30:00Z"); // 22:00 IST

  it("rain makes a pothole worse and says why", () => {
    const dry = assessHazard(hazard({}), "motorcycle", { now: NOON });
    const wet = assessHazard(hazard({ conditions: { rainNowMm: 5 } }), "motorcycle", { now: NOON });
    expect(wet.impact).toBeGreaterThan(dry.impact);
    expect(wet.factors.map((f) => f.key)).toContain("rain");
  });

  it("uses recent rain too: water stands after the shower stops", () => {
    const a = assessHazard(hazard({ category: Category.WATERLOGGING, blockedShare: "none", conditions: { rainNowMm: 0, rainPast3hMm: 6 } }), "car", { now: NOON });
    expect(a.factors[0]).toMatchObject({ key: "flood" });
  });

  it("a lane blocked in heavy traffic counts more; a pothole hit at speed counts more", () => {
    const jam = assessHazard(hazard({ conditions: { speedKmh: 15, freeFlowKmh: 60 } }), "car", { now: NOON });
    expect(jam.factors.find((f) => f.key === "traffic")?.multiplier).toBeCloseTo(1.6);
    const fast = assessHazard(hazard({ blockedShare: "none", conditions: { speedKmh: 60, freeFlowKmh: 65 } }), "motorcycle", { now: NOON });
    expect(fast.factors.find((f) => f.key === "speed")?.multiplier).toBeCloseTo(1.5);
  });

  it("night makes potholes harder to see", () => {
    const a = assessHazard(hazard({}), "motorcycle", { now: NIGHT });
    expect(a.factors.map((f) => f.key)).toContain("night");
  });

  it("flooding in heavy rain closes the road for two-wheelers, not for cars", () => {
    const flood = hazard({ category: Category.WATERLOGGING, blockedShare: "one lane", band: "HIGH", conditions: { rainNowMm: 9 } });
    expect(assessHazard(flood, "motorcycle", { now: NOON }).closure).toBe(true);
    expect(assessHazard(flood, "car", { now: NOON }).closure).toBe(false);
  });

  it("only real obstructions close a road: graffiti or a sign marked 'full' does not", () => {
    expect(isRoadClosure(Category.GRAFFITI, "full")).toBe(false);
    expect(isRoadClosure(Category.TRAFFIC_SIGNS, "full")).toBe(false);
    expect(isRoadClosure(Category.ROAD_CUT, "full")).toBe(true);
    expect(assessHazard(hazard({ category: Category.GRAFFITI, blockedShare: "full", band: "LOW" }), "car", { now: NOON }).closure).toBe(false);
  });

  it("treats citizen blocking values ('part lane', 'one lane') as partial", () => {
    const a = assessHazard(hazard({ blockedShare: "part lane" }), "motorcycle", { now: NOON });
    expect(a.factors.map((f) => f.key)).toContain("blocking");
  });
});

describe("which hazards a route really passes", () => {
  const route = STRAIGHT.coords; // heading north

  it("ignores a pothole on the other carriageway of a divided road", () => {
    const southbound = hazard({ conditions: { bearingDeg: 180, divided: true } });
    expect(passes(southbound, false, route).on).toBe(false);
    const northbound = hazard({ conditions: { bearingDeg: 0, divided: true } });
    expect(passes(northbound, false, route).on).toBe(true);
  });

  it("ignores a hazard on a road the route crosses on a flyover", () => {
    const below = hazard({ lng: 77.69 + 10 / (111_320 * Math.cos((13 * Math.PI) / 180)), conditions: { bearingDeg: 90 } });
    expect(passes(below, false, route).on).toBe(false);
  });

  it("does not offer a detour that doubles the trip; says so instead", async () => {
    const LONG = { ...DETOUR, travelTimeSeconds: 2000 };
    const router = vi.fn<Router>(async ({ avoid }) => ({ routes: [avoid.length ? LONG : STRAIGHT] }));
    const plan = await planSafeRoute({ origin: O, destination: D, vehicle: "motorcycle", beta: 0.15, hazards: [hazard({})], router, now: NOON });
    expect(plan.routes[plan.recommendedIndex].travelTimeSeconds).toBe(300);
    expect(plan.routes).toHaveLength(1);
    expect(plan.explanation).toMatch(/every way around it is much longer/);
  });

  it("marks a hazard unavoidable when the router still passes it after being asked to avoid it", async () => {
    const router = vi.fn<Router>(async () => ({ routes: [STRAIGHT] }));
    const plan = await planSafeRoute({ origin: O, destination: D, vehicle: "motorcycle", beta: 0.3, hazards: [hazard({})], router, now: NOON });
    expect(router).toHaveBeenCalledTimes(2);
    expect(plan.routes[plan.recommendedIndex].issues[0].unavoidable).toBe(true);
    expect(plan.explanation).toMatch(/only way through/);
  });
});
