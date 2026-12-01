/**
 * Hazard-aware route planning (v3).
 *
 * 1. Assess every hazard under live conditions BEFORE any route is scored:
 *      impact = severity (priority, never below its band)
 *             × vehicle sensitivity
 *             × rain on that ward now and in the last 3 h (flooding, water-filled potholes)
 *             × night (visibility)
 *             × traffic on that road (a blocked lane in a jam; a pothole hit at speed)
 *             × exposure (people on foot near schools/hospitals) × corroboration.
 *    Every multiplier is returned as a named factor so the UI can say why.
 *    A full blockage of the carriageway, or flooding in heavy rain for two-wheelers and people on
 *    foot, becomes a closure. Graffiti or a dead sign marked "full" never closes a road.
 * 2. Decide which hazards a route really passes: distance to the route line, and direction.
 *    A pothole on the other carriageway of a divided road, or on a road the route crosses on a
 *    flyover, is not on the route.
 * 3. Search: ask the router for alternatives with closures avoided, then repeatedly ask for a
 *    route around the serious hazards left on the best candidate (up to 5 router calls). A hazard
 *    the router cannot get around (it sits on the only way to the destination) is marked
 *    unavoidable, not penalised.
 * 4. Choose in minutes: time with live traffic + impact × detour budget (the speed/safety slider) +
 *    a prohibitive cost for driving into a closure. Detours longer than 1.6× + 10 min are not
 *    offered. Up to three labelled options: Recommended, Fastest, Safest.
 *
 * Pure apart from the injected router, so it is unit-tested without the network.
 */
import { Category } from "@prisma/client";
import { getCategorySensitivity, isStreetlightsActiveIST, type AvoidRectangle, type VehicleType } from "./cost";

// --- inputs ----------------------------------------------------------------------------------------

/** Live conditions at one hazard, loaded by the API (all optional). */
export interface HazardConditions {
  /** Direction of the road at the hazard, degrees from north. */
  bearingDeg?: number | null;
  /** The road is one carriageway of a divided road (traffic on it flows one way). */
  divided?: boolean;
  roadClass?: string | null;
  lanes?: number | null;
  nearSchoolOrHospital?: boolean;
  /** Latest measured traffic on this hazard's road. */
  speedKmh?: number | null;
  freeFlowKmh?: number | null;
  /** Typical delay ratio (travel time / free flow) for this hour, when no fresh sample exists. */
  typicalDelayRatio?: number | null;
  /** Rain in this ward: this hour, the last 3 hours, and next hour's forecast. */
  rainNowMm?: number | null;
  rainPast3hMm?: number | null;
  rainNextMm?: number | null;
  rainNextProb?: number | null;
  /** Independent reports merged into this issue. */
  reports?: number | null;
}

export interface HazardInput {
  id: string;
  category: Category;
  priority: number; // 0–100
  band: string; // effective band: desk override, else computed
  blockedShare: string; // none | part lane | one lane | partial | full
  lat: number;
  lng: number;
  title?: string | null;
  conditions?: HazardConditions;
}

export interface TripWeather {
  nowMm: number;
  past3hMm: number;
  nextMm: number;
  nextProb: number;
}

export interface RouterCandidate {
  coords: Array<[number, number]>;
  distanceMeters: number;
  travelTimeSeconds: number; // includes live traffic when the router has it
  trafficDelaySeconds: number;
}

export interface RouterResponse {
  routes: RouterCandidate[];
  disabled?: boolean;
  fallbackNote?: string;
  _synthetic?: boolean;
}

export type Router = (call: { avoid: AvoidRectangle[]; maxAlternatives: number }) => Promise<RouterResponse>;

// --- outputs ---------------------------------------------------------------------------------------

export type FactorKey = "rain" | "flood" | "night" | "traffic" | "speed" | "school" | "reports" | "blocking";

export interface Factor {
  key: FactorKey;
  label: string;
  multiplier: number;
}

export interface RouteIssue {
  id: string;
  category: Category;
  band: string;
  priority: number;
  blockedShare: string;
  lat: number;
  lng: number;
  title: string | null;
  /** Base severity for this vehicle before conditions. */
  baseImpact: number;
  /** Severity now, conditions included. */
  impact: number;
  /** Why the impact differs from the base. */
  factors: Factor[];
  closure: boolean;
  /** Worth a detour at the current setting. */
  serious: boolean;
  /** No route avoids it (at the start/destination, or the only way through). */
  unavoidable: boolean;
  distanceM: number;
}

export type RouteLabel = "recommended" | "fastest" | "safest";

export interface PlannedRoute {
  coords: Array<[number, number]>;
  distanceMeters: number;
  travelTimeSeconds: number;
  trafficDelaySeconds: number;
  hazardCost: number;
  score: number;
  issues: RouteIssue[];
  /** Hazards on the fastest route that this route avoids. */
  avoidedIds: string[];
  labels: RouteLabel[];
  /** One line for the card: what this route trades. */
  summary: string;
}

export interface PlanContext {
  raining: boolean;
  /** Heaviest rain (mm/h, recent rain included) among the trip and its hazards. */
  rainMm: number;
  night: boolean;
  trafficIncluded: boolean;
  /** Hazards whose road is congested right now. */
  congestedHazards: number;
}

export interface PlanResult {
  routes: PlannedRoute[];
  recommendedIndex: number;
  fastestIndex: number;
  safestIndex: number;
  explanation: string;
  closuresAvoided: number;
  unavoidable: RouteIssue[];
  detourSecondsPerSeriousHazard: number;
  routerCalls: number;
  context: PlanContext;
  disabled: boolean;
  fallbackNote: string | null;
  synthetic: boolean;
}

// --- tuning ----------------------------------------------------------------------------------------

export const ON_ROUTE_METERS = 20;
export const CLOSURE_ON_ROUTE_METERS = 25;
/** A snapped hazard on a divided road: tighter, so the other carriageway is not matched. */
const SNAPPED_DIVIDED_ON_ROUTE_METERS = 14;
export const ENDPOINT_RADIUS_METERS = 75;
export const CLOSURE_CORRIDOR_METERS = 800;
const MAX_AVOID_RECTS = 10; // TomTom limit
const MAX_ROUTER_CALLS = 5;
const CLOSURE_PENALTY_SECONDS = 3600;
const MAX_MULTIPLIER = 4;

const BAND_FLOOR: Record<string, number> = { CRITICAL: 85, HIGH: 65, MEDIUM: 45, LOW: 20 };

/** Categories that physically obstruct a carriageway; only these can close a road. */
const ROAD_BLOCKING = new Set<Category>([
  Category.POTHOLES,
  Category.WATERLOGGING,
  Category.DRAINAGE,
  Category.ROAD_CUT,
  Category.TREE_FALL,
  Category.OTHER,
]);
const FOOT_BLOCKING = new Set<Category>([...ROAD_BLOCKING, Category.SIDEWALKS, Category.FOOTPATH]);
const SPEED_SENSITIVE = new Set<Category>([Category.POTHOLES, Category.ROAD_CUT, Category.WATERLOGGING, Category.DRAINAGE]);
const VISIBILITY_SENSITIVE = new Set<Category>([Category.POTHOLES, Category.ROAD_CUT, Category.TREE_FALL, Category.DRAINAGE]);

const onFoot = (v: VehicleType) => v === "pedestrian" || v === "wheelchair";
const vulnerable = (v: VehicleType) => v === "motorcycle" || onFoot(v);

/** Seconds of detour worth one unit of impact (a critical pothole is ~0.9 for a two-wheeler). */
export function detourSecondsPerImpact(beta: number): number {
  return Math.max(0, Math.min(0.5, beta)) * 2400; // Balanced (0.15) ≈ 6 min, Safest (0.5) = 20 min
}

/** Minimum impact before a detour around a hazard is attempted. */
export function seriousThreshold(beta: number): number {
  if (beta < 0.05) return Number.POSITIVE_INFINITY;
  return Math.max(0.15, 0.95 - 1.5 * beta);
}

export function normalizeBlocking(s: string | null | undefined): "none" | "partial" | "full" {
  const v = (s ?? "").toLowerCase().trim();
  if (v === "full") return "full";
  if (!v || v === "none") return "none";
  return "partial"; // "part lane", "one lane", "partial"
}

/** Wetness in mm/h: rain falling now, or water still standing from the last three hours. */
export function wetness(c: { rainNowMm?: number | null; rainPast3hMm?: number | null }): number {
  return Math.max(c.rainNowMm ?? 0, 0.5 * (c.rainPast3hMm ?? 0));
}

/** 0 (free flow) … 1 (standstill). */
export function congestionOf(c: HazardConditions): number | null {
  if (c.speedKmh != null && c.freeFlowKmh != null && c.freeFlowKmh > 0) {
    return Math.max(0, Math.min(1, 1 - c.speedKmh / c.freeFlowKmh));
  }
  if (c.typicalDelayRatio != null && c.typicalDelayRatio > 0) {
    return Math.max(0, Math.min(1, 1 - 1 / c.typicalDelayRatio));
  }
  return null;
}

// --- hazard assessment ----------------------------------------------------------------------------

export interface Assessment {
  baseImpact: number;
  impact: number;
  factors: Factor[];
  closure: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function assessHazard(
  h: Pick<HazardInput, "category" | "priority" | "band" | "blockedShare" | "conditions">,
  vehicle: VehicleType,
  ctx: { now: Date; trip?: TripWeather | null }
): Assessment {
  const c: HazardConditions = h.conditions ?? {};
  const pi = Math.max(Math.min(100, h.priority || 0), BAND_FLOOR[h.band] ?? 0);
  const base = (pi / 100) * getCategorySensitivity(vehicle, h.category, ctx.now);
  const blocking = normalizeBlocking(h.blockedShare);
  const night = isStreetlightsActiveIST(ctx.now);
  const factors: Factor[] = [];
  const add = (key: FactorKey, label: string, m: number) => {
    if (m > 1.001 || m < 0.999) factors.push({ key, label, multiplier: r2(m) });
  };

  // Weather: the hazard's own ward when known, otherwise the trip's.
  const hasOwnWeather = c.rainNowMm != null || c.rainPast3hMm != null;
  const w = hasOwnWeather
    ? wetness(c)
    : wetness({ rainNowMm: ctx.trip?.nowMm, rainPast3hMm: ctx.trip?.past3hMm });
  const nextMm = hasOwnWeather ? c.rainNextMm ?? 0 : ctx.trip?.nextMm ?? 0;
  const nextProb = hasOwnWeather ? c.rainNextProb ?? 0 : ctx.trip?.nextProb ?? 0;
  const rainWord = w >= 7.5 ? "Heavy rain" : w >= 2.5 ? "Rain" : "Light rain";

  if (h.category === Category.WATERLOGGING) {
    if (w >= 0.5) add("flood", `${rainWord} (${w.toFixed(1)} mm/h): deeper water`, 1 + Math.min(w / 4, 1.5));
    else if (nextMm >= 2.5 && nextProb >= 60) add("flood", "Rain expected within the hour", 1.15);
  } else if (h.category === Category.DRAINAGE) {
    if (w >= 0.5) add("flood", `${rainWord}: drain overflowing`, 1 + Math.min(w / 6, 1));
  } else if (h.category === Category.POTHOLES || h.category === Category.ROAD_CUT) {
    if (w >= 0.5) add("rain", `${rainWord}: water hides its depth`, 1 + Math.min(w / 10, 0.5));
  }

  // Night: hard to see. Unlit streets are already weighted by vehicle at night.
  if (night && VISIBILITY_SENSITIVE.has(h.category)) {
    add("night", w >= 0.5 ? "Dark and wet: hard to see" : "Dark: hard to see", w >= 0.5 ? 1.4 : 1.25);
  }

  // Traffic on this hazard's road.
  const cong = congestionOf(c);
  if (cong != null && blocking === "partial" && cong >= 0.25 && !onFoot(vehicle)) {
    add("traffic", `Lane blocked in ${cong >= 0.5 ? "heavy" : "slow"} traffic`, 1 + 0.8 * cong);
  }
  const speed = c.speedKmh ?? (c.freeFlowKmh != null && cong != null ? c.freeFlowKmh * (1 - cong) : null);
  if (speed != null && speed >= 40 && SPEED_SENSITIVE.has(h.category) && !onFoot(vehicle)) {
    add("speed", `Traffic moving at ${Math.round(speed)} km/h`, 1 + Math.min((speed - 30) / 60, 0.5));
  }

  if (blocking === "partial") add("blocking", "Blocks part of the road", 1.15);
  if (c.nearSchoolOrHospital && onFoot(vehicle)) add("school", "Near a school or hospital", 1.2);
  if ((c.reports ?? 0) >= 3) add("reports", `${c.reports} people reported it`, 1.1);

  const mult = Math.min(MAX_MULTIPLIER, factors.reduce((m, f) => m * f.multiplier, 1));
  const impact = r3(base * mult);

  // Closures: a real obstruction of the way this traveller uses.
  const blockingSet = onFoot(vehicle) ? FOOT_BLOCKING : ROAD_BLOCKING;
  let closure = blocking === "full" && blockingSet.has(h.category);
  if (h.category === Category.WATERLOGGING && vulnerable(vehicle)) {
    if (w >= 7.5 && blocking !== "none") closure = true; // flooded lane in heavy rain
    if (vehicle === "wheelchair" && w >= 2.5) closure = true;
  }
  return { baseImpact: r3(base), impact, factors, closure };
}

/** Back-compatible single-number impact. */
export function hazardImpact(
  h: Pick<HazardInput, "category" | "priority" | "band" | "blockedShare"> & { conditions?: HazardConditions },
  vehicle: VehicleType,
  ctx: { now: Date; raining?: boolean }
): number {
  const trip = ctx.raining ? { nowMm: 4, past3hMm: 0, nextMm: 0, nextProb: 0 } : null;
  return assessHazard(h, vehicle, { now: ctx.now, trip }).impact;
}

/** True for issues that close the road for vehicles (used by the hazard list and map). */
export function isRoadClosure(category: Category, blockedShare: string): boolean {
  return normalizeBlocking(blockedShare) === "full" && ROAD_BLOCKING.has(category);
}

// --- geometry (equirectangular; accurate to well under a metre at city scale) ---------------------

const M_PER_DEG_LAT = 111_320;

function toXY(lat: number, lng: number, refLat: number): [number, number] {
  return [lng * M_PER_DEG_LAT * Math.cos((refLat * Math.PI) / 180), lat * M_PER_DEG_LAT];
}

/** Distance to the route line, and the route's bearing at the closest point. */
export function closestOnPolyline(
  lat: number,
  lng: number,
  coords: Array<[number, number]>
): { distanceM: number; bearingDeg: number | null } {
  if (coords.length === 0) return { distanceM: Number.POSITIVE_INFINITY, bearingDeg: null };
  const [px, py] = toXY(lat, lng, lat);
  if (coords.length === 1) {
    const [ax, ay] = toXY(coords[0][0], coords[0][1], lat);
    return { distanceM: Math.hypot(px - ax, py - ay), bearingDeg: null };
  }
  let best = Number.POSITIVE_INFINITY;
  let bearing: number | null = null;
  for (let i = 0; i < coords.length - 1; i++) {
    const [ax, ay] = toXY(coords[i][0], coords[i][1], lat);
    const [bx, by] = toXY(coords[i + 1][0], coords[i + 1][1], lat);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (d < best) {
      best = d;
      if (len2 > 0) bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    }
  }
  return { distanceM: best, bearingDeg: bearing };
}

export function distanceToPolylineM(lat: number, lng: number, coords: Array<[number, number]>): number {
  return closestOnPolyline(lat, lng, coords).distanceM;
}

/** Smallest angle between two bearings, 0–180. */
export function angleBetween(a: number, b: number): number {
  const d = (((a - b) % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}

export function haversineM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

export function avoidRect(lat: number, lng: number, paddingM = 30): AvoidRectangle {
  const dLat = paddingM / M_PER_DEG_LAT;
  const dLng = paddingM / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  return {
    southWestCorner: { latitude: lat - dLat, longitude: lng - dLng },
    northEastCorner: { latitude: lat + dLat, longitude: lng + dLng },
  };
}

/**
 * Does a route really pass this hazard? Close to the line, and travelling along the hazard's
 * road: not on the opposite carriageway, not crossing above or below it.
 */
export function passes(
  h: Pick<HazardInput, "lat" | "lng" | "conditions">,
  closure: boolean,
  coords: Array<[number, number]>
): { on: boolean; distanceM: number } {
  const { distanceM, bearingDeg } = closestOnPolyline(h.lat, h.lng, coords);
  const c = h.conditions ?? {};
  const limit = closure
    ? CLOSURE_ON_ROUTE_METERS
    : c.divided && c.bearingDeg != null
    ? SNAPPED_DIVIDED_ON_ROUTE_METERS
    : ON_ROUTE_METERS;
  if (distanceM > limit) return { on: false, distanceM };
  if (c.bearingDeg != null && bearingDeg != null) {
    const diff = angleBetween(bearingDeg, c.bearingDeg);
    if (c.divided && diff > 100) return { on: false, distanceM }; // other carriageway
    if (diff > 55 && diff < 125 && distanceM > 6) return { on: false, distanceM }; // crossing it
  }
  return { on: true, distanceM };
}

// --- planning ---------------------------------------------------------------------------------------

const BAND_WORD: Record<string, string> = { CRITICAL: "critical", HIGH: "serious", MEDIUM: "moderate", LOW: "minor" };

function noun(i: Pick<RouteIssue, "category" | "closure">): string {
  if (i.closure) return "road closure";
  const n = i.category.replace(/_/g, " ").toLowerCase();
  return n.endsWith("s") ? n.slice(0, -1) : n;
}

export function describe(i: Pick<RouteIssue, "category" | "closure" | "band" | "title">): string {
  const where = i.title ? ` (${i.title})` : "";
  return i.closure ? `a ${noun(i)}${where}` : `a ${BAND_WORD[i.band] ?? ""} ${noun(i)}${where}`.replace(/\s+/g, " ");
}

function minutes(seconds: number): string {
  const m = Math.round(seconds / 60);
  return m <= 0 ? "under a minute" : `${m} min`;
}

interface Scored {
  h: HazardInput;
  a: Assessment;
  serious: boolean;
  nearEnd: boolean;
}

export async function planSafeRoute(input: {
  origin: { latitude: number; longitude: number };
  destination: { latitude: number; longitude: number };
  vehicle: VehicleType;
  beta: number;
  hazards: HazardInput[];
  router: Router;
  now?: Date;
  /** Trip-level weather, used for hazards without their own ward forecast. */
  weather?: TripWeather | null;
  /** @deprecated use weather */
  raining?: boolean;
}): Promise<PlanResult> {
  const now = input.now ?? new Date();
  const trip: TripWeather | null =
    input.weather ?? (input.raining ? { nowMm: 4, past3hMm: 0, nextMm: 0, nextProb: 0 } : null);
  const night = isStreetlightsActiveIST(now);
  const threshold = seriousThreshold(input.beta);
  const perImpact = detourSecondsPerImpact(input.beta);
  const o = input.origin;
  const d = input.destination;

  const nearEndpoint = (h: { lat: number; lng: number }) =>
    haversineM(h.lat, h.lng, o.latitude, o.longitude) <= ENDPOINT_RADIUS_METERS ||
    haversineM(h.lat, h.lng, d.latitude, d.longitude) <= ENDPOINT_RADIUS_METERS;

  const scored: Scored[] = input.hazards.map((h) => {
    const a = assessHazard(h, input.vehicle, { now, trip });
    return { h, a, serious: a.closure || (a.impact > 0 && a.impact >= threshold), nearEnd: nearEndpoint(h) };
  });
  const byId = new Map(scored.map((s) => [s.h.id, s]));
  /** Hazards the router cannot get around, learned during the search. */
  const stuck = new Set<string>(scored.filter((s) => s.nearEnd).map((s) => s.h.id));

  const rectFor = (s: Scored) => {
    const snapped = s.h.conditions?.bearingDeg != null;
    return avoidRect(s.h.lat, s.h.lng, s.a.closure ? 20 : snapped ? 14 : 25);
  };

  const candidates: Array<RouterCandidate & { avoided: Set<string> }> = [];
  let routerCalls = 0;
  let disabled = false;
  let synthetic = false;
  let fallbackNote: string | null = null;

  const callRouter = async (ids: Set<string>, maxAlternatives: number): Promise<boolean> => {
    if (routerCalls >= MAX_ROUTER_CALLS) return false;
    routerCalls++;
    const avoid = [...ids].map((id) => rectFor(byId.get(id)!));
    try {
      const res = await input.router({ avoid, maxAlternatives });
      disabled = disabled || Boolean(res.disabled);
      synthetic = synthetic || Boolean(res._synthetic);
      fallbackNote = fallbackNote ?? res.fallbackNote ?? null;
      for (const r of res.routes) candidates.push({ ...r, avoided: new Set(ids) });
      return res.routes.length > 0;
    } catch (err) {
      // Bad input (e.g. outside India) is the caller's error, not a missing route.
      if (err instanceof Error && /outside India/i.test(err.message)) throw err;
      return false;
    }
  };

  const onRoute = (c: RouterCandidate) =>
    scored.map((s) => ({ s, p: passes(s.h, s.a.closure, c.coords) })).filter((x) => x.p.on);

  const quickScore = (c: RouterCandidate) => {
    let cost = c.travelTimeSeconds;
    for (const { s } of onRoute(c)) {
      cost += s.a.impact * perImpact;
      if (s.a.closure && !stuck.has(s.h.id)) cost += CLOSURE_PENALTY_SECONDS;
    }
    return cost;
  };

  // Pass 1: closures avoided, the router's own alternatives.
  let avoidIds = new Set(
    scored
      .filter((s) => s.a.closure && !stuck.has(s.h.id))
      .sort((a, b) => b.a.impact - a.a.impact)
      .slice(0, MAX_AVOID_RECTS)
      .map((s) => s.h.id)
  );
  const ok = await callRouter(avoidIds, 3);
  if (!ok && avoidIds.size > 0) {
    // The closures cut the destination off: route honestly through them and say so.
    for (const id of avoidIds) stuck.add(id);
    avoidIds = new Set();
    await callRouter(avoidIds, 3);
  }

  // Passes 2–5: steer the best candidate off its remaining serious hazards.
  const learnStuck = () => {
    // A route asked to avoid a hazard that still passes it: the router has no way around it.
    for (const c of candidates)
      for (const { s } of onRoute(c)) if (c.avoided.has(s.h.id)) stuck.add(s.h.id);
  };
  while (candidates.length > 0 && routerCalls < MAX_ROUTER_CALLS) {
    learnStuck();
    const best = candidates.reduce((a, b) => (quickScore(b) < quickScore(a) ? b : a));
    const targets = onRoute(best)
      .filter(({ s }) => s.serious && !stuck.has(s.h.id))
      .map(({ s }) => s);
    const fresh: Scored[] = [];
    for (const s of targets) {
      // Asked to avoid it, and the route still passes it: the router has no way around.
      if (best.avoided.has(s.h.id)) stuck.add(s.h.id);
      else fresh.push(s);
    }
    if (fresh.length === 0) {
      if (targets.length > 0) continue; // re-pick the best now that some are unavoidable
      break;
    }
    const next = new Set(avoidIds);
    for (const s of fresh.sort((a, b) => b.a.impact - a.a.impact)) {
      if (next.size >= MAX_AVOID_RECTS) break;
      next.add(s.h.id);
    }
    if (next.size === avoidIds.size) break;
    const found = await callRouter(next, 1);
    if (!found) {
      // No route exists around these: they are on the only way through.
      for (const s of fresh) stuck.add(s.h.id);
      continue;
    }
    avoidIds = next;
  }

  learnStuck();

  // Deduplicate near-identical geometries returned across passes.
  const unique: RouterCandidate[] = [];
  for (const c of candidates) {
    const dup = unique.some(
      (u) =>
        Math.abs(u.distanceMeters - c.distanceMeters) <= Math.max(15, c.distanceMeters * 0.01) &&
        Math.abs(u.travelTimeSeconds - c.travelTimeSeconds) <= 15
    );
    if (!dup) unique.push(c);
  }

  const evaluate = (c: RouterCandidate): RouteIssue[] =>
    onRoute(c)
      .map(({ s, p }) => ({
        id: s.h.id,
        category: s.h.category,
        band: s.h.band,
        priority: s.h.priority,
        blockedShare: s.h.blockedShare,
        lat: s.h.lat,
        lng: s.h.lng,
        title: s.h.title ?? null,
        baseImpact: s.a.baseImpact,
        impact: s.a.impact,
        factors: s.a.factors,
        closure: s.a.closure,
        serious: s.serious,
        unavoidable: stuck.has(s.h.id),
        distanceM: Math.round(p.distanceM),
      }))
      .sort((a, b) => Number(b.closure) - Number(a.closure) || b.impact - a.impact);

  const planned: PlannedRoute[] = unique.map((c) => {
    const issues = evaluate(c);
    const hazardCost = r3(issues.reduce((s, i) => s + i.impact, 0));
    const closurePenalty = issues.filter((i) => i.closure && !i.unavoidable).length * CLOSURE_PENALTY_SECONDS;
    return {
      coords: c.coords,
      distanceMeters: c.distanceMeters,
      travelTimeSeconds: c.travelTimeSeconds,
      trafficDelaySeconds: c.trafficDelaySeconds,
      hazardCost,
      score: Math.round(c.travelTimeSeconds + hazardCost * perImpact + closurePenalty),
      issues,
      avoidedIds: [],
      labels: [],
      summary: "",
    };
  });

  const rainMm = r2(
    Math.max(
      trip ? wetness({ rainNowMm: trip.nowMm, rainPast3hMm: trip.past3hMm }) : 0,
      ...scored.map((s) => wetness(s.h.conditions ?? {}))
    )
  );
  const context: PlanContext = {
    raining: rainMm >= 0.5,
    rainMm,
    night,
    trafficIncluded: !disabled,
    congestedHazards: scored.filter((s) => (congestionOf(s.h.conditions ?? {}) ?? 0) >= 0.4).length,
  };

  if (planned.length === 0) {
    return {
      routes: [],
      recommendedIndex: -1,
      fastestIndex: -1,
      safestIndex: -1,
      explanation: disabled ? "Routing is not configured on this server yet." : "No road route was found.",
      closuresAvoided: 0,
      unavoidable: [],
      detourSecondsPerSeriousHazard: Math.round(perImpact),
      routerCalls,
      context,
      disabled,
      fallbackNote,
      synthetic,
    };
  }

  const fastest = planned.reduce((a, b) => (b.travelTimeSeconds < a.travelTimeSeconds ? b : a));
  // Detours beyond this are not offered: nobody takes a 2× trip to skip a pothole.
  const fastestBlocked = fastest.issues.some((i) => i.closure && !i.unavoidable);
  const cap = fastest.travelTimeSeconds * 1.6 + 600;
  const offerable = planned.filter((r) => r === fastest || fastestBlocked || r.travelTimeSeconds <= cap);

  const ranked = [...offerable].sort((a, b) => a.score - b.score);
  const recommended = ranked[0];
  const avoidableOn = (r: PlannedRoute) => r.issues.filter((i) => !i.unavoidable);
  const safest = [...offerable].sort(
    (a, b) =>
      avoidableOn(a).filter((i) => i.closure).length - avoidableOn(b).filter((i) => i.closure).length ||
      avoidableOn(a).filter((i) => i.serious).length - avoidableOn(b).filter((i) => i.serious).length ||
      a.hazardCost - b.hazardCost ||
      a.travelTimeSeconds - b.travelTimeSeconds
  )[0];

  const kept = [...new Set([recommended, fastest, safest, ...ranked])].slice(0, 3);
  const fastestIds = new Set(fastest.issues.map((i) => i.id));
  for (const r of kept) {
    const here = new Set(r.issues.map((i) => i.id));
    r.avoidedIds = [...fastestIds].filter((id) => !here.has(id));
    if (r === recommended) r.labels.push("recommended");
    if (r === fastest) r.labels.push("fastest");
    if (r === safest) r.labels.push("safest");
  }

  for (const r of kept) {
    const extra = r.travelTimeSeconds - fastest.travelTimeSeconds;
    const serious = r.issues.filter((i) => i.serious && !i.unavoidable);
    const parts: string[] = [];
    if (r.avoidedIds.length) {
      const first = fastest.issues.find((i) => i.id === r.avoidedIds[0])!;
      parts.push(`avoids ${describe({ ...first, title: null })}${r.avoidedIds.length > 1 ? ` +${r.avoidedIds.length - 1} more` : ""}`);
    }
    if (serious.length) parts.push(`passes ${serious.length} serious`);
    else if (r.issues.length === 0) parts.push("no reported issues");
    else if (r.issues.every((i) => i.unavoidable)) parts.push("only unavoidable issues");
    else parts.push(`${r.issues.length} minor issue${r.issues.length === 1 ? "" : "s"}`);
    if (r !== fastest && extra > 30) parts.push(`+${minutes(extra)}`);
    r.summary = parts.join(" · ").replace(/^./, (ch) => ch.toUpperCase());
  }

  const recommendedIndex = kept.indexOf(recommended);
  const fastestIndex = kept.indexOf(fastest);
  const safestIndex = kept.indexOf(safest);

  // Closures the routes were bent around: avoided, near the chosen route, and not on it.
  const closuresAvoided = scored.filter(
    (s) =>
      s.a.closure &&
      !stuck.has(s.h.id) &&
      !recommended.issues.some((i) => i.id === s.h.id) &&
      distanceToPolylineM(s.h.lat, s.h.lng, recommended.coords) <= CLOSURE_CORRIDOR_METERS
  ).length;

  const unavoidable = recommended.issues.filter((i) => i.unavoidable);

  // Explanation in plain words, for the recommended route.
  const extra = recommended.travelTimeSeconds - fastest.travelTimeSeconds;
  const avoidedOnRec = recommended.avoidedIds
    .map((id) => fastest.issues.find((i) => i.id === id))
    .filter((i): i is RouteIssue => Boolean(i));
  const seriousOnRec = recommended.issues.filter((i) => i.serious && !i.unavoidable);
  const sentences: string[] = [];
  if (recommended !== fastest && avoidedOnRec.length > 0) {
    const named = avoidedOnRec.slice(0, 2).map(describe).join(" and ");
    const more = avoidedOnRec.length > 2 ? ` and ${avoidedOnRec.length - 2} more` : "";
    sentences.push(`Avoids ${named}${more}, ${extra > 30 ? `+${minutes(extra)}` : "about the same time"}.`);
  } else if (recommended.issues.length === 0) {
    sentences.push(
      closuresAvoided > 0
        ? "Clear route around the closed road; no reported issues on it."
        : "Fastest route, and no reported issues on it."
    );
  } else if (seriousOnRec.length > 0) {
    sentences.push(`Passes ${describe(seriousOnRec[0])}: every way around it is much longer. Slow down there.`);
  } else if (unavoidable.length === 0) {
    const n = recommended.issues.length;
    sentences.push(`Passes ${n} minor issue${n === 1 ? "" : "s"}, none worth a detour at this setting.`);
  }
  if (unavoidable.length > 0) {
    const u = unavoidable[0];
    sentences.push(
      `${describe(u).replace(/^a /, "A ")} is on the only way ${
        nearEndpoint(u) ? "in or out of your start/destination" : "through"
      }; no route avoids it. Take care there.`
    );
  }
  if (
    safest !== recommended &&
    safest.issues.filter((i) => i.serious && !i.unavoidable).length < seriousOnRec.length
  ) {
    sentences.push(
      `Safest option: ${minutes(Math.max(0, safest.travelTimeSeconds - fastest.travelTimeSeconds))} longer than the fastest, with fewer serious hazards.`
    );
  }

  return {
    routes: kept,
    recommendedIndex,
    fastestIndex,
    safestIndex,
    explanation: sentences.join(" "),
    closuresAvoided,
    unavoidable,
    detourSecondsPerSeriousHazard: Math.round(perImpact),
    routerCalls,
    context,
    disabled,
    fallbackNote,
    synthetic,
  };
}
