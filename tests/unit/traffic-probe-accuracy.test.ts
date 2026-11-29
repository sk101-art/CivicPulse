import { describe, it, expect } from "vitest";
import {
  isRepresentativeProbe,
  speedReductionToDelayRatio,
  delayRatioToSlowerPct,
  PROFILE_LOGIC_VERSION,
} from "@/lib/traffic/profile";

// ~150 m either side of a point on a local road (east-west).
const issue = { latitude: 12.9575, longitude: 77.7011 };
const dLng = 150 / (111_320 * Math.cos((issue.latitude * Math.PI) / 180));
const west: [number, number] = [issue.latitude, issue.longitude - dLng];
const east: [number, number] = [issue.latitude, issue.longitude + dLng];

describe("Traffic profile probe accuracy", () => {
  it("accepts a probe that runs along the issue's own road", () => {
    expect(isRepresentativeProbe({ distanceMeters: 310, coords: [west, east] }, issue, 300)).toBe(true);
  });

  it("rejects a probe that detours via another road", () => {
    expect(isRepresentativeProbe({ distanceMeters: 900, coords: [west, east] }, issue, 300)).toBe(false);
  });

  it("rejects a probe whose geometry never comes near the issue point", () => {
    const north = 0.0009; // ~100 m north: a parallel main road
    const route = { distanceMeters: 320, coords: [[west[0] + north, west[1]], [east[0] + north, east[1]]] as [number, number][] };
    expect(isRepresentativeProbe(route, issue, 300)).toBe(false);
  });

  it("puts speed-reduction samples and travel-time profiles on one scale", () => {
    // 50% slower speed doubles travel time: delay ratio 1.0, shown as 50% slower.
    expect(speedReductionToDelayRatio(0.5)).toBeCloseTo(1, 5);
    expect(delayRatioToSlowerPct(1)).toBe(50);
    expect(delayRatioToSlowerPct(speedReductionToDelayRatio(0.13))).toBe(13);
    // An 85% longer travel time is 46% slower, not "85% congestion".
    expect(delayRatioToSlowerPct(0.85)).toBe(46);
    expect(delayRatioToSlowerPct(0)).toBe(0);
  });

  it("marks profiles built with validated probes as a new logic version", () => {
    expect(PROFILE_LOGIC_VERSION).toBeGreaterThanOrEqual(2);
  });
});
