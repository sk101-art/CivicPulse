/**
 * Pure pieces of the highway demo scenario (no database access), shared by
 * scripts/seed-demo-highway.ts and its unit tests.
 */
import { Band, Category } from "@prisma/client";

export type Blocked = "full" | "partial" | "none";

export interface Scenario {
  n: number; // id suffix: seed-hwy-<n> displays as CP-<n>
  category: Category;
  band: Band;
  blocked: Blocked;
  title: string;
  note: string;
  hoursAgo: number;
  /** Hours of SLA left; omitted = the agency's normal SLA from the report time. */
  slaHoursLeft?: number;
}

// Order matters: the closures are placed first, on the highest-ranked roads.
export const SCENARIOS: Scenario[] = [
  {
    n: 9101,
    category: Category.WATERLOGGING,
    band: Band.CRITICAL,
    blocked: "full",
    title: "Flooded carriageway, road closed",
    note: "Knee-deep water across all lanes after overnight rain. Police have closed the road.",
    hoursAgo: 5,
    slaHoursLeft: 2,
  },
  {
    n: 9102,
    category: Category.POTHOLES,
    band: Band.CRITICAL,
    blocked: "full",
    title: "Carriageway cave-in, road closed",
    note: "Road surface has caved in over a broken pipe. Barricaded, no vehicles getting through.",
    hoursAgo: 9,
  },
  {
    n: 9103,
    category: Category.POTHOLES,
    band: Band.HIGH,
    blocked: "partial",
    title: "Deep pothole cluster in the fast lane",
    note: "Three deep potholes in the right lane. Two-wheelers swerving into traffic.",
    hoursAgo: 20,
  },
  {
    n: 9104,
    category: Category.ROAD_CUT,
    band: Band.HIGH,
    blocked: "partial",
    title: "Open utility trench across the left lane",
    note: "Unfilled trench left after cable work; only one lane usable.",
    hoursAgo: 3,
  },
  {
    n: 9105,
    category: Category.WATERLOGGING,
    band: Band.MEDIUM,
    blocked: "partial",
    title: "Water pooling across two lanes",
    note: "Drain inlet choked with silt; water pools across two lanes after every shower.",
    hoursAgo: 26,
  },
  {
    n: 9106,
    category: Category.STREETLIGHTS,
    band: Band.MEDIUM,
    blocked: "none",
    title: "Streetlights out along a 400 m stretch",
    note: "Whole stretch dark at night; several poles not working.",
    hoursAgo: 30,
  },
  {
    n: 9107,
    category: Category.TRAFFIC_SIGNS,
    band: Band.MEDIUM,
    blocked: "partial",
    title: "Junction signal down",
    note: "Signal dead at the junction; traffic backing up in both directions.",
    hoursAgo: 7,
  },
  {
    n: 9108,
    category: Category.POTHOLES,
    band: Band.HIGH,
    blocked: "partial",
    title: "Road edge collapse near the bus bay",
    note: "Edge of the road broken away next to the bus bay; buses stopping in the live lane.",
    hoursAgo: 14,
  },
];

/**
 * Issues pinned to a real place rather than to whichever highway the ward has, so the demo can be
 * driven past landmarks. Each is snapped onto the nearest major road to its anchor (within
 * `radiusM`), exactly on the line, so routes along that road really pass through it.
 */
export interface AnchoredScenario extends Scenario {
  anchor: { lat: number; lng: number; label: string };
  radiusM: number;
  /** Road classes to snap to, biggest first. */
  roadClasses: readonly string[];
  /** Keep at least this far from other anchored issues (metres). */
  minGapM?: number;
}

/** Outer Ring Road at New Horizon College of Engineering, Kadubeesanahalli (Marathahalli side). */
export const NHCE_ANCHOR = { lat: 12.9345, lng: 77.694, label: "New Horizon College of Engineering, ORR" };

export const ANCHORED_SCENARIOS: AnchoredScenario[] = [
  {
    n: 9109,
    category: Category.POTHOLES,
    band: Band.CRITICAL,
    blocked: "partial",
    title: "Deep crater across two lanes near New Horizon College",
    note: "Crater about 30 cm deep spanning two lanes of the Outer Ring Road outside New Horizon College. Two-wheelers braking hard and swerving; one fall reported this morning.",
    hoursAgo: 4,
    slaHoursLeft: 6,
    anchor: NHCE_ANCHOR,
    radiusM: 600,
    roadClasses: ["motorway", "trunk", "primary"],
  },
  {
    n: 9110,
    category: Category.TRAFFIC_SIGNS,
    band: Band.LOW,
    blocked: "none",
    title: "Faded lane markings and a bent sign board",
    note: "Lane markings worn away for about 100 m and a direction sign bent towards the road. Low risk, but confusing at night.",
    hoursAgo: 40,
    anchor: NHCE_ANCHOR,
    radiusM: 900,
    roadClasses: ["motorway", "trunk", "primary", "secondary"],
    minGapM: 250,
  },
];

export const PRIORITY_FOR_BAND: Record<Band, number> = {
  [Band.CRITICAL]: 92,
  [Band.HIGH]: 74,
  [Band.MEDIUM]: 52,
  [Band.LOW]: 25,
};

export const AGENCY_FOR_CATEGORY: Partial<Record<Category, string>> = {
  [Category.POTHOLES]: "GBA",
  [Category.ROAD_CUT]: "GBA",
  [Category.TREE_FALL]: "GBA",
  [Category.WATERLOGGING]: "BWSSB",
  [Category.DRAINAGE]: "BWSSB",
  [Category.STREETLIGHTS]: "BESCOM",
  [Category.TRAFFIC_SIGNS]: "BTP",
};

/** OSM highway classes, biggest first. Links come last: they are short ramps. */
export const ROAD_RANK = ["motorway", "trunk", "primary", "secondary", "tertiary"] as const;

export interface CandidateSegment {
  id: string;
  name: string | null;
  roadClass: string;
  lat: number;
  lng: number;
}

export function haversineM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Greedy pick in rank order, keeping issues at least `spacingM` apart so they read as separate
 * hazards and routes have room to bend between them. Relaxes spacing once if roads are scarce.
 */
export function pickSegments(candidates: CandidateSegment[], count: number, spacingM = 250): CandidateSegment[] {
  const picked: CandidateSegment[] = [];
  for (const spacing of [spacingM, Math.round(spacingM / 2)]) {
    for (const c of candidates) {
      if (picked.length >= count) break;
      if (picked.some((p) => p.id === c.id)) continue;
      if (picked.every((p) => haversineM(p.lat, p.lng, c.lat, c.lng) >= spacing)) picked.push(c);
    }
    if (picked.length >= count) break;
  }
  return picked;
}

