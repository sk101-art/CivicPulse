import { describe, expect, it } from "vitest";
import { planMultiCrew } from "@/lib/routing/multiCrew";
import {
  estimateStopMaterials,
  formatMaterialsForDispatch,
  MATERIALS_LABEL,
  sumCrewMaterials,
} from "../../config/materials";
import { evaluateWorkWindow } from "../../config/workWindows";

describe("G11 multi-crew planning, materials, and work windows", () => {
  const now = new Date("2026-11-29T06:00:00.000Z"); // 11:30 IST (outside peak windows)

  it("respects crew skills and reports unassignable stops with reasons", () => {
    const res = planMultiCrew({
      crews: [
        { id: "c1", name: "Crew Drain", role: "Drainage Plumber", start: { lat: 12.95, lng: 77.70 } },
        { id: "c2", name: "Crew Road", role: "Road Paving Crew", start: { lat: 12.96, lng: 77.71 } },
      ],
      stops: [
        { id: "s-drain", category: "DRAINAGE", band: "HIGH", priority: 70, lat: 12.951, lng: 77.701, slaDueAt: null, slaBreached: false },
        { id: "s-pothole", category: "POTHOLES", band: "HIGH", priority: 70, lat: 12.961, lng: 77.711, slaDueAt: null, slaBreached: false },
        { id: "s-light", category: "STREETLIGHTS", band: "MEDIUM", priority: 50, lat: 12.955, lng: 77.705, slaDueAt: null, slaBreached: false },
      ],
      now,
    });

    const drainPlan = res.crewPlans.find((c) => c.crewId === "c1")!;
    const roadPlan = res.crewPlans.find((c) => c.crewId === "c2")!;

    expect(drainPlan.stops.map((s) => s.stopId)).toEqual(["s-drain"]);
    expect(roadPlan.stops.map((s) => s.stopId)).toEqual(["s-pothole"]);
    expect(res.unassigned).toEqual([
      {
        stopId: "s-light",
        category: "STREETLIGHTS",
        reason: "No selected crew qualified for STREETLIGHTS",
      },
    ]);
  });

  it("spreads urgent stops across crews and balances workload within 20%", () => {
    const stops = Array.from({ length: 6 }, (_, i) => ({
      id: `p-${i}`,
      category: "POTHOLES",
      band: i < 2 ? "CRITICAL" : "MEDIUM",
      priority: i < 2 ? 90 : 50,
      lat: 12.95 + i * 0.002,
      lng: 77.7 + i * 0.002,
      slaDueAt: null,
      slaBreached: i < 2,
    }));

    const res = planMultiCrew({
      crews: [
        { id: "c1", name: "Engineer A", role: "Field Engineer", start: { lat: 12.95, lng: 77.70 } },
        { id: "c2", name: "Engineer B", role: "Field Engineer", start: { lat: 12.95, lng: 77.70 } },
      ],
      stops,
      now,
    });

    const c1 = res.crewPlans[0];
    const c2 = res.crewPlans[1];
    expect(c1.stops.some((s) => s.urgent)).toBe(true);
    expect(c2.stops.some((s) => s.urgent)).toBe(true);
    expect(c1.stops.length).toBe(3);
    expect(c2.stops.length).toBe(3);

    const maxMin = Math.max(c1.totalEstimatedMinutes, c2.totalEstimatedMinutes);
    const minMin = Math.min(c1.totalEstimatedMinutes, c2.totalEstimatedMinutes);
    expect((maxMin - minMin) / maxMin).toBeLessThanOrEqual(0.2);
  });

  it("moves arterial stops out of peak no-work windows (08:00-11:00 / 17:00-21:00 IST) or flags if unable to fit", () => {
    // 03:30 UTC = 09:00 IST (inside 08:00-11:00 IST arterial no-work window)
    const morningPeakUtc = new Date("2026-11-29T03:30:00.000Z");
    const moved = evaluateWorkWindow({
      roadClass: "arterial",
      plannedStartUtc: morningPeakUtc,
      durationMinutes: 60,
      shiftEndUtc: new Date("2026-11-29T11:30:00.000Z"),
    });

    expect(moved.flagged).toBe(false);
    expect(moved.movedByMinutes).toBe(120); // shifted from 09:00 IST to 11:00 IST
    expect(moved.adjustedStartUtc.toISOString()).toBe("2026-11-29T05:30:00.000Z");

    // Shift ends too early to move past 11:00 IST -> flagged
    const flagged = evaluateWorkWindow({
      roadClass: "arterial",
      plannedStartUtc: morningPeakUtc,
      durationMinutes: 60,
      shiftEndUtc: new Date("2026-11-29T05:45:00.000Z"),
    });
    expect(flagged.flagged).toBe(true);
    expect(flagged.reason).toContain("no-work window");
  });

  it("estimates per-stop and per-crew materials labelled as estimates", () => {
    const largePothole = estimateStopMaterials("POTHOLES", "large");
    expect(largePothole[0]?.item).toBe("Cold-mix asphalt");
    expect(largePothole[0]?.quantity).toBe(40); // 25 * 1.6
    expect(largePothole[0]?.note).toBe(MATERIALS_LABEL);

    const totals = sumCrewMaterials([
      { category: "POTHOLES", sizeClass: "medium" },
      { category: "POTHOLES", sizeClass: "medium" },
    ]);
    expect(totals.find((m) => m.item === "Cold-mix asphalt")?.quantity).toBe(50);
    expect(formatMaterialsForDispatch(totals)).toContain(MATERIALS_LABEL);
  });
});
