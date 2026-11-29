/**
 * Field route planning for the desk Route Optimizer. Pure functions only (no I/O), so the
 * ordering and schedule rules can be tested directly.
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface PlanStopInput extends GeoPoint {
  id: string;
  category: string;
  band: string;
  priority: number;
  slaDueAt: Date | null;
  slaBreached: boolean;
}

/**
 * Planning estimates of on-site work time per category, in minutes. They are defaults for
 * scheduling, not measurements; the desk can override them for a plan.
 */
export const DEFAULT_SERVICE_MINUTES: Record<string, number> = {
  POTHOLES: 60,
  ROAD_CUT: 90,
  DRAINAGE: 90,
  WATERLOGGING: 90,
  STREETLIGHTS: 45,
  SIDEWALKS: 60,
  FOOTPATH: 60,
  TRAFFIC_SIGNS: 30,
  TREE_FALL: 90,
  GRAFFITI: 45,
  TRASH: 30,
  OTHER: 45,
};

export function serviceMinutesFor(category: string, override?: number | null): number {
  if (typeof override === "number" && override >= 0) return override;
  return DEFAULT_SERVICE_MINUTES[category] ?? 45;
}

export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Urgent = already past its SLA, CRITICAL band, or SLA due within the next 24 hours. */
export function isUrgent(stop: Pick<PlanStopInput, "band" | "slaBreached" | "slaDueAt">, now: Date): boolean {
  if (stop.slaBreached || stop.band === "CRITICAL") return true;
  return Boolean(stop.slaDueAt && stop.slaDueAt.getTime() - now.getTime() <= 24 * 3600_000);
}

/** Urgent stops first (most urgent deadline first within ties), then the rest. */
export function splitUrgent<T extends PlanStopInput>(stops: T[], now: Date): { urgent: T[]; rest: T[] } {
  const urgent: T[] = [];
  const rest: T[] = [];
  for (const s of stops) (isUrgent(s, now) ? urgent : rest).push(s);
  return { urgent, rest };
}

function pathLength(start: GeoPoint, order: GeoPoint[], end: GeoPoint | null): number {
  let total = 0;
  let prev = start;
  for (const p of order) {
    total += haversineMeters(prev, p);
    prev = p;
  }
  if (end) total += haversineMeters(prev, end);
  return total;
}

/**
 * Straight-line ordering used only when road routing is unavailable: nearest neighbour,
 * improved with 2-opt. The result is labelled as a straight-line heuristic, never as road time.
 */
export function orderByStraightLine<T extends GeoPoint>(start: GeoPoint, stops: T[], returnTo: GeoPoint | null): T[] {
  const remaining = [...stops];
  const order: T[] = [];
  let cur: GeoPoint = start;
  while (remaining.length > 0) {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineMeters(cur, remaining[i]);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    cur = remaining[best];
    order.push(remaining.splice(best, 1)[0]);
  }
  // 2-opt: reverse segments while that shortens the path.
  let improved = order.length > 3;
  let guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (let i = 0; i < order.length - 1; i++) {
      for (let k = i + 1; k < order.length; k++) {
        const candidate = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
        if (pathLength(start, candidate, returnTo) + 1e-6 < pathLength(start, order, returnTo)) {
          order.splice(0, order.length, ...candidate);
          improved = true;
        }
      }
    }
  }
  return order;
}

export type SlaAtArrival = "ALREADY_BREACHED" | "LATE_ON_ARRIVAL" | "ON_TIME" | "NO_DEADLINE" | "UNKNOWN";

export interface ScheduledStop<T> {
  stop: T;
  sequence: number;
  legMeters: number | null;
  legSeconds: number | null;
  arriveAt: Date | null;
  leaveAt: Date | null;
  serviceMinutes: number;
  sla: SlaAtArrival;
}

export interface Schedule<T> {
  stops: ScheduledStop<T>[];
  driveMeters: number | null;
  driveSeconds: number | null;
  returnLegMeters: number | null;
  returnLegSeconds: number | null;
  serviceMinutes: number;
  finishAt: Date | null;
  exceedsShift: boolean | null;
  lateStops: number;
}

/**
 * Builds the day schedule. With road legs (from TomTom) every stop gets an arrival and finish
 * time; without them, times are left empty rather than estimated from straight lines.
 * legs[i] is the leg arriving at stop i; an extra final leg is the return to start.
 */
export function buildSchedule<T extends PlanStopInput>(input: {
  orderedStops: T[];
  legs: Array<{ lengthMeters: number; travelTimeSeconds: number }> | null;
  departAt: Date;
  serviceMinutesOverride?: number | null;
  shiftHours: number;
}): Schedule<T> {
  const { orderedStops, legs, departAt, shiftHours } = input;
  let clock: Date | null = legs ? new Date(departAt) : null;
  let driveMeters = legs ? 0 : null;
  let driveSeconds = legs ? 0 : null;
  let totalService = 0;
  let lateStops = 0;

  const stops = orderedStops.map((stop, i): ScheduledStop<T> => {
    const leg = legs?.[i] ?? null;
    const svc = serviceMinutesFor(stop.category, input.serviceMinutesOverride);
    totalService += svc;
    let arriveAt: Date | null = null;
    let leaveAt: Date | null = null;
    if (clock && leg) {
      arriveAt = new Date(clock.getTime() + leg.travelTimeSeconds * 1000);
      leaveAt = new Date(arriveAt.getTime() + svc * 60_000);
      clock = leaveAt;
      driveMeters = (driveMeters ?? 0) + leg.lengthMeters;
      driveSeconds = (driveSeconds ?? 0) + leg.travelTimeSeconds;
    }
    let sla: SlaAtArrival;
    if (stop.slaBreached) sla = "ALREADY_BREACHED";
    else if (!stop.slaDueAt) sla = "NO_DEADLINE";
    else if (!arriveAt) sla = "UNKNOWN";
    else sla = arriveAt.getTime() > stop.slaDueAt.getTime() ? "LATE_ON_ARRIVAL" : "ON_TIME";
    if (sla === "LATE_ON_ARRIVAL") lateStops++;
    return {
      stop,
      sequence: i + 1,
      legMeters: leg?.lengthMeters ?? null,
      legSeconds: leg?.travelTimeSeconds ?? null,
      arriveAt,
      leaveAt,
      serviceMinutes: svc,
      sla,
    };
  });

  const returnLeg = legs && legs.length > orderedStops.length ? legs[orderedStops.length] : null;
  let finishAt: Date | null = clock;
  if (finishAt && returnLeg) {
    finishAt = new Date(finishAt.getTime() + returnLeg.travelTimeSeconds * 1000);
    driveMeters = (driveMeters ?? 0) + returnLeg.lengthMeters;
    driveSeconds = (driveSeconds ?? 0) + returnLeg.travelTimeSeconds;
  }

  return {
    stops,
    driveMeters,
    driveSeconds,
    returnLegMeters: returnLeg?.lengthMeters ?? null,
    returnLegSeconds: returnLeg?.travelTimeSeconds ?? null,
    serviceMinutes: totalService,
    finishAt,
    exceedsShift: finishAt ? finishAt.getTime() - departAt.getTime() > shiftHours * 3600_000 : null,
    lateStops,
  };
}

/**
 * Google Maps directions links for the crew's phone. Google accepts a limited number of
 * waypoints per link, so long routes are split into consecutive links of up to 9 stops.
 */
export function googleMapsLinks(start: GeoPoint, stops: GeoPoint[], returnToStart: boolean, mode: "car" | "motorcycle"): string[] {
  const points = [...stops, ...(returnToStart ? [start] : [])];
  const links: string[] = [];
  const travelmode = mode === "motorcycle" ? "two-wheeler" : "driving";
  let origin = start;
  for (let i = 0; i < points.length; i += 9) {
    const chunk = points.slice(i, i + 9);
    const destination = chunk[chunk.length - 1];
    const waypoints = chunk.slice(0, -1);
    const params = new URLSearchParams({
      api: "1",
      origin: `${origin.lat},${origin.lng}`,
      destination: `${destination.lat},${destination.lng}`,
      travelmode,
    });
    if (waypoints.length) params.set("waypoints", waypoints.map((w) => `${w.lat},${w.lng}`).join("|"));
    links.push(`https://www.google.com/maps/dir/?${params.toString()}`);
    origin = destination;
  }
  return links;
}
