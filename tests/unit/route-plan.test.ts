import { describe, it, expect, vi, afterEach } from "vitest";
import { Role, Status } from "@prisma/client";
import * as authModule from "@/lib/api/auth";
import * as tomtomModule from "@/lib/external/tomtom";
import { prisma } from "@/lib/db/prisma";
import { POST as postPlan } from "@/app/api/desk/route-plan/route";
import {
  buildSchedule,
  googleMapsLinks,
  haversineMeters,
  isUrgent,
  orderByStraightLine,
  splitUrgent,
  type PlanStopInput,
} from "@/lib/routing/fieldPlan";
import { isSkillMismatch, qualifiedCategories } from "@/lib/desk/skills";
import { formatDisplayId } from "@/lib/issues/displayId";

const now = new Date("2026-11-30T04:30:00.000Z"); // 10:00 IST
const stop = (id: string, lat: number, lng: number, extra: Partial<PlanStopInput> = {}): PlanStopInput => ({
  id,
  lat,
  lng,
  category: "POTHOLES",
  band: "MEDIUM",
  priority: 40,
  slaDueAt: new Date(now.getTime() + 3 * 86400_000),
  slaBreached: false,
  ...extra,
});

describe("Field route planning rules", () => {
  it("treats overdue, critical and due-within-24h stops as urgent and keeps the rest after them", () => {
    const a = stop("a", 12.97, 77.6);
    const b = stop("b", 12.97, 77.61, { slaBreached: true });
    const c = stop("c", 12.97, 77.62, { band: "CRITICAL" });
    const d = stop("d", 12.97, 77.63, { slaDueAt: new Date(now.getTime() + 5 * 3600_000) });
    expect([a, b, c, d].map((s) => isUrgent(s, now))).toEqual([false, true, true, true]);
    const { urgent, rest } = splitUrgent([a, b, c, d], now);
    expect(urgent.map((s) => s.id)).toEqual(["b", "c", "d"]);
    expect(rest.map((s) => s.id)).toEqual(["a"]);
  });

  it("straight-line fallback removes crossings with 2-opt", () => {
    const start = { lat: 0, lng: 0 };
    // Four corners of a square visited in a crossing order by nearest neighbour from an offset start.
    const pts = [stop("p1", 0, 0.01), stop("p2", 0.01, 0.01), stop("p3", 0.01, 0), stop("p4", 0.005, 0.005)];
    const order = orderByStraightLine(start, pts, null);
    let length = 0;
    let prev = start;
    for (const p of order) {
      length += haversineMeters(prev, p);
      prev = p;
    }
    // Any order is at least the convex-hull walk; the result must not exceed the naive given order.
    let naive = 0;
    prev = start;
    for (const p of pts) {
      naive += haversineMeters(prev, p);
      prev = p;
    }
    expect(length).toBeLessThanOrEqual(naive + 1e-6);
    expect(new Set(order.map((p) => p.id)).size).toBe(4);
  });

  it("schedules arrivals with on-site work time, flags a late stop and an over-long shift", () => {
    const due = new Date(now.getTime() + 40 * 60_000); // due 40 min after departure
    const s1 = stop("s1", 12.97, 77.6, { category: "DRAINAGE" }); // 90 min work
    const s2 = stop("s2", 12.98, 77.6, { slaDueAt: due }); // reached after s1's work: late
    const schedule = buildSchedule({
      orderedStops: [s1, s2],
      legs: [
        { lengthMeters: 2000, travelTimeSeconds: 600 },
        { lengthMeters: 1500, travelTimeSeconds: 300 },
        { lengthMeters: 3000, travelTimeSeconds: 900 }, // return leg
      ],
      departAt: now,
      shiftHours: 2,
    });
    expect(schedule.stops[0].arriveAt?.toISOString()).toBe(new Date(now.getTime() + 600_000).toISOString());
    expect(schedule.stops[0].leaveAt?.toISOString()).toBe(new Date(now.getTime() + 600_000 + 90 * 60_000).toISOString());
    expect(schedule.stops[1].sla).toBe("LATE_ON_ARRIVAL");
    expect(schedule.lateStops).toBe(1);
    expect(schedule.driveMeters).toBe(6500);
    expect(schedule.returnLegMeters).toBe(3000);
    // 10 + 90 + 5 + 60 + 15 = 180 min > 2 h shift
    expect(schedule.finishAt?.toISOString()).toBe(new Date(now.getTime() + 180 * 60_000).toISOString());
    expect(schedule.exceedsShift).toBe(true);
  });

  it("gives no times at all without road legs instead of inventing them", () => {
    const schedule = buildSchedule({ orderedStops: [stop("x", 12.97, 77.6)], legs: null, departAt: now, shiftHours: 8 });
    expect(schedule.stops[0].arriveAt).toBeNull();
    expect(schedule.stops[0].sla).toBe("UNKNOWN");
    expect(schedule.driveSeconds).toBeNull();
    expect(schedule.finishAt).toBeNull();
  });

  it("splits Google Maps navigation into links of at most 9 stops, continuing from the last stop", () => {
    const start = { lat: 12.9, lng: 77.6 };
    const stops = Array.from({ length: 12 }, (_, i) => ({ lat: 12.9 + i * 0.001, lng: 77.6 }));
    const links = googleMapsLinks(start, stops, true, "motorcycle");
    expect(links).toHaveLength(2); // 12 stops + return = 13 points
    const first = new URL(links[0]);
    expect(first.searchParams.get("origin")).toBe("12.9,77.6");
    expect(first.searchParams.get("travelmode")).toBe("two-wheeler");
    expect(first.searchParams.get("waypoints")!.split("|")).toHaveLength(8);
    const second = new URL(links[1]);
    expect(second.searchParams.get("origin")).toBe(first.searchParams.get("destination"));
    expect(second.searchParams.get("destination")).toBe("12.9,77.6");
  });

  it("matches crew roles to categories and treats general roles as qualified for everything", () => {
    expect(isSkillMismatch("Drainage Technician", "STREETLIGHTS")).toBe(true);
    expect(isSkillMismatch("Drainage Technician", "WATERLOGGING")).toBe(false);
    expect(isSkillMismatch("Senior Field Engineer", "STREETLIGHTS")).toBe(false);
    expect(qualifiedCategories("Electrician (Streetlights)")).toEqual(new Set(["STREETLIGHTS"]));
    expect(qualifiedCategories("Helper")).toBeNull();
    // "Streetlights" contains "tree" and "Designer" contains "sign": neither may leak a skill.
    expect(isSkillMismatch("Electrician (Streetlights)", "TREE_FALL")).toBe(true);
    expect(qualifiedCategories("Tree Cutting Crew")).toEqual(new Set(["TREE_FALL"]));
  });

  it("uses one displayed ID everywhere", () => {
    expect(formatDisplayId("cmvvxdb05000108l6osdihegy")).toBe("CP-1086");
    expect(formatDisplayId("CP-2025-0184")).toBe("CP-2025-0184");
  });
});

describe("POST /api/desk/route-plan", () => {
  afterEach(() => vi.restoreAllMocks());

  const desk = () =>
    vi.spyOn(authModule, "withAuth").mockResolvedValue({
      user: { id: "desk-a", email: "desk@local", role: Role.AUTHORITY },
      error: null,
    } as never);

  const row = (id: string, lat: number, extra: Record<string, unknown> = {}) => ({
    id,
    category: "POTHOLES",
    status: Status.CONFIRMED,
    band: "MEDIUM",
    bandOverride: null,
    priority: 40,
    slaDueAt: new Date(Date.now() + 3 * 86400_000),
    slaBreached: false,
    lat,
    lng: 77.6,
    address: `${id} road`,
    assignments: [],
    ...extra,
  });

  const call = (body: unknown) =>
    postPlan(new Request("http://localhost/api/desk/route-plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

  it("visits urgent stops first in TomTom road order and returns per-stop arrival times", async () => {
    desk();
    vi.spyOn(prisma.issue, "findMany").mockResolvedValue([
      row("near", 12.971),
      row("overdue", 12.99, { slaBreached: true }),
      row("mid", 12.975, { assignments: [{ personnel: { id: "other", name: "Ravi", role: "Road Crew" } }] }),
    ] as never);
    vi.spyOn(prisma.personnel, "findUnique").mockResolvedValue({ id: "p1", name: "Arjun", role: "Drainage Technician", active: true } as never);
    const order = vi.spyOn(tomtomModule, "tomtomBestWaypointOrder").mockImplementation(async (_o, wps) => wps.map((_, i) => wps.length - 1 - i));
    vi.spyOn(tomtomModule, "tomtomFixedOrderRoute").mockImplementation(async (points) => ({
      coords: points.map((p) => [p.latitude, p.longitude] as [number, number]),
      legs: points.slice(1).map(() => ({ lengthMeters: 1000, travelTimeSeconds: 300, trafficDelaySeconds: 0 })),
      lengthMeters: 1000 * (points.length - 1),
      travelTimeSeconds: 300 * (points.length - 1),
      trafficDelaySeconds: 0,
      travelModeUsed: "motorcycle",
    }));

    const res = await call({ stopIds: ["near", "overdue", "mid"], start: { lat: 12.97, lng: 77.6, label: "Ward office" }, personnelId: "p1" });
    expect(res.status).toBe(200);
    const plan = await res.json();
    expect(plan.source).toBe("TOMTOM_ROAD");
    expect(plan.orderedBy).toBe("TOMTOM_BEST_ORDER");
    expect(plan.stops[0].id).toBe("overdue"); // urgent group first
    expect(plan.stops.map((s: { id: string }) => s.id).slice(1)).toEqual(["mid", "near"]); // TomTom order (reversed by the mock)
    expect(plan.stops.every((s: { arriveAt: string | null }) => s.arriveAt)).toBe(true);
    expect(plan.stops.find((s: { id: string }) => s.id === "mid").reassigns).toBe(true);
    expect(plan.stops.every((s: { skillMismatch: boolean }) => s.skillMismatch)).toBe(true); // drainage crew on potholes
    expect(plan.navigationLinks.length).toBe(1);
    expect(order).toHaveBeenCalledTimes(1); // the single urgent stop needs no ordering call
  });

  it("falls back to an explicitly labelled straight-line order with no times when TomTom is unavailable", async () => {
    desk();
    vi.spyOn(prisma.issue, "findMany").mockResolvedValue([row("a", 12.971), row("b", 12.98)] as never);
    vi.spyOn(tomtomModule, "tomtomBestWaypointOrder").mockResolvedValue(null);
    vi.spyOn(tomtomModule, "tomtomFixedOrderRoute").mockResolvedValue(null);
    const res = await call({ stopIds: ["a", "b"], start: { lat: 12.97, lng: 77.6, label: "Start" }, urgentFirst: false });
    const plan = await res.json();
    expect(plan.source).toBe("STRAIGHT_LINE_FALLBACK");
    expect(plan.orderedBy).toBe("STRAIGHT_LINE_HEURISTIC");
    expect(plan.stops.every((s: { arriveAt: string | null }) => s.arriveAt === null)).toBe(true);
    expect(plan.totals.driveSeconds).toBeNull();
    expect(plan.notes.join(" ")).toMatch(/no travel or arrival times/);
  });

  it("refuses to route reports that are not confirmed work orders", async () => {
    desk();
    vi.spyOn(prisma.issue, "findMany").mockResolvedValue([row("open", 12.971, { status: Status.OPEN })] as never);
    const res = await call({ stopIds: ["open"], start: { lat: 12.97, lng: 77.6, label: "Start" } });
    expect(res.status).toBe(409);
  });

  it("keeps a manual order exactly as given", async () => {
    desk();
    vi.spyOn(prisma.issue, "findMany").mockResolvedValue([row("a", 12.971), row("b", 12.98), row("c", 12.975)] as never);
    const order = vi.spyOn(tomtomModule, "tomtomBestWaypointOrder");
    vi.spyOn(tomtomModule, "tomtomFixedOrderRoute").mockResolvedValue(null);
    const res = await call({ stopIds: ["b", "a", "c"], start: { lat: 12.97, lng: 77.6, label: "Start" }, optimize: false });
    const plan = await res.json();
    expect(plan.orderedBy).toBe("MANUAL");
    expect(plan.stops.map((s: { id: string }) => s.id)).toEqual(["b", "a", "c"]);
    expect(order).not.toHaveBeenCalled();
  });
});
