/**
 * Hazard-aware route planning.
 *
 * Why this exists: TomTom's own alternatives know nothing about potholes, so asking it for "2
 * alternatives" and scoring them often leaves only routes that drive through the hazard. This
 * engine asks the router again with avoid-areas around the hazards that matter, then compares
 * every candidate on one honest scale: minutes.
 *
 *   cost(route) = travel time with live traffic
 *               + Σ hazard impact × (minutes the user will trade per unit of impact)
 *               + a prohibitive penalty for driving into a full closure
 *
 * The speed-vs-safety setting (β, 0–0.5) is how many minutes of detour one serious hazard is worth:
 * 0 → none (fastest), 0.15 → ~3 min, 0.5 → ~10 min. Full closures are always avoided.
 *
 * Pure apart from the injected router, so it is unit-tested without the network.
 */
import { Category } from "@prisma/client";
import { getCategorySensitivity, isStreetlightsActiveIST, type AvoidRectangle, type VehicleType } from "./cost";

export interface HazardInput {
  id: string;
  category: Category;
  priority: number; // 0–100
  band: string; // effective band: desk override, else computed
  blockedShare: string; // none | partial | full
  lat: number;
  lng: number;
  title?: string | null;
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

export interface RouteIssue {
  id: string;
  category: Category;
  band: string;
  priority: number;
  blockedShare: string;
  lat: number;
  lng: number;
  title: string | null;
  /** Severity for this traveller now: priority × vehicle sensitivity × rain/night context. */
  impact: number;
  closure: boolean;
  /** Serious enough at the current setting to be worth a detour. */
  serious: boolean;
  /** At the start or destination, so no route can avoid it. */
  unavoidable: boolean;
  distanceM: number;
}

export interface PlannedRoute {
  coords: Array<[number, number]>;
  distanceMeters: number;
  travelTimeSeconds: number;
  trafficDelaySeconds: number;
  /** Total impact of issues on the route. */
  hazardCost: number;
  /** Comparable cost in seconds; lowest wins. */
  score: number;
  issues: RouteIssue[];
  /** Ids of hazards on the fastest route that this route avoids. */
  avoidedIds: string[];
}

export interface PlanResult {
  routes: PlannedRoute[];
  recommendedIndex: number;
  fastestIndex: number;
  explanation: string;
  /** Full closures that bent the routes. */
  closuresAvoided: number;
  /** Hazards next to the start or destination: shown, never routed around. */
  unavoidable: RouteIssue[];
  detourSecondsPerSeriousHazard: number;
  routerCalls: number;
  context: { raining: boolean; night: boolean; trafficIncluded: boolean };
  disabled: boolean;
  fallbackNote: string | null;
  synthetic: boolean;
}

export const ON_ROUTE_METERS = 20;
export const CLOSURE_ON_ROUTE_METERS = 25;
/** Hazards this close to the start or destination cannot be routed around. */
export const ENDPOINT_RADIUS_METERS = 60;
/** A closure this close to the chosen route counts as one the route was bent around. */
export const CLOSURE_CORRIDOR_METERS = 800;
const AVOID_PADDING_METERS = 30;
const MAX_AVOID_RECTS = 10; // TomTom limit
const MAX_ROUTER_CALLS = 3;
const CLOSURE_PENALTY_SECONDS = 3600;

const BAND_FLOOR: Record<string, number> = { CRITICAL: 85, HIGH: 65, MEDIUM: 45, LOW: 20 };

/** Seconds of detour worth one unit of hazard impact (a critical pothole is ~0.9 for a two-wheeler). */
export function detourSecondsPerImpact(beta: number): number {
  return Math.max(0, Math.min(0.5, beta)) * 1200;
}

/** Minimum impact a hazard needs before a detour around it is attempted. */
export function seriousThreshold(beta: number): number {
  if (beta < 0.05) return Number.POSITIVE_INFINITY;
  return Math.max(0.15, 0.95 - 1.5 * beta);
}

export function hazardImpact(
  h: Pick<HazardInput, "category" | "priority" | "band" | "blockedShare">,
  vehicle: VehicleType,
  ctx: { now: Date; raining: boolean }
): number {
  const pi = Math.max(Math.min(100, h.priority || 0), BAND_FLOOR[h.band] ?? 0);
  const sensitivity = getCategorySensitivity(vehicle, h.category, ctx.now);
  let weather = 1;
  if (ctx.raining && h.category === Category.WATERLOGGING) weather = 2;
  else if (ctx.raining && h.category === Category.DRAINAGE) weather = 1.5;
  const blocking = h.blockedShare === "partial" ? 1.15 : 1;
  return Math.round((pi / 100) * sensitivity * weather * blocking * 1000) / 1000;
}

// --- geometry (equirectangular; accurate to well under a metre at city scale) ---------------

const M_PER_DEG_LAT = 111_320;

function toXY(lat: number, lng: number, refLat: number): [number, number] {
  return [lng * M_PER_DEG_LAT * Math.cos((refLat * Math.PI) / 180), lat * M_PER_DEG_LAT];
}

export function distanceToPolylineM(lat: number, lng: number, coords: Array<[number, number]>): number {
  if (coords.length === 0) return Number.POSITIVE_INFINITY;
  const [px, py] = toXY(lat, lng, lat);
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < coords.length; i++) {
    const [ax, ay] = toXY(coords[i][0], coords[i][1], lat);
    if (i === coords.length - 1) {
      best = Math.min(best, Math.hypot(px - ax, py - ay));
      break;
    }
    const [bx, by] = toXY(coords[i + 1][0], coords[i + 1][1], lat);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return best;
}

export function haversineM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

export function avoidRect(lat: number, lng: number, paddingM = AVOID_PADDING_METERS): AvoidRectangle {
  const dLat = paddingM / M_PER_DEG_LAT;
  const dLng = paddingM / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  return {
    southWestCorner: { latitude: lat - dLat, longitude: lng - dLng },
    northEastCorner: { latitude: lat + dLat, longitude: lng + dLng },
  };
}

// --- planning ------------------------------------------------------------------------------------

const BAND_WORD: Record<string, string> = { CRITICAL: "critical", HIGH: "serious", MEDIUM: "moderate", LOW: "minor" };

function describe(i: RouteIssue): string {
  const what = i.closure
    ? "road closure"
    : i.category.replace(/_/g, " ").toLowerCase().replace(/s$/, "");
  const where = i.title ? ` (${i.title})` : "";
  return i.closure ? `a ${what}${where}` : `a ${BAND_WORD[i.band] ?? ""} ${what}${where}`.replace(/\s+/g, " ");
}

function minutes(seconds: number): string {
  const m = Math.round(seconds / 60);
  return m <= 0 ? "under a minute" : `${m} min`;
}

export async function planSafeRoute(input: {
  origin: { latitude: number; longitude: number };
  destination: { latitude: number; longitude: number };
  vehicle: VehicleType;
  beta: number;
  hazards: HazardInput[];
  router: Router;
  now?: Date;
  raining?: boolean;
}): Promise<PlanResult> {
  const now = input.now ?? new Date();
  const raining = Boolean(input.raining);
  const night = isStreetlightsActiveIST(now);
  const threshold = seriousThreshold(input.beta);
  const perImpact = detourSecondsPerImpact(input.beta);
  const o = input.origin;
  const d = input.destination;

  const nearEndpoint = (h: { lat: number; lng: number }) =>
    haversineM(h.lat, h.lng, o.latitude, o.longitude) <= ENDPOINT_RADIUS_METERS ||
    haversineM(h.lat, h.lng, d.latitude, d.longitude) <= ENDPOINT_RADIUS_METERS;

  const scored = input.hazards.map((h) => {
    const impact = hazardImpact(h, input.vehicle, { now, raining });
    const closure = h.blockedShare === "full";
    const unavoidable = nearEndpoint(h);
    return { h, impact, closure, unavoidable, serious: closure || impact >= threshold };
  });

  const closures = scored.filter((s) => s.closure && !s.unavoidable).sort((a, b) => b.impact - a.impact);
  let avoidIds = new Set(closures.slice(0, MAX_AVOID_RECTS).map((s) => s.h.id));
  const byId = new Map(scored.map((s) => [s.h.id, s]));

  const candidates: RouterCandidate[] = [];
  let routerCalls = 0;
  let disabled = false;
  let synthetic = false;
  let fallbackNote: string | null = null;

  const callRouter = async (ids: Set<string>, maxAlternatives: number) => {
    if (routerCalls >= MAX_ROUTER_CALLS) return false;
    routerCalls++;
    const avoid = [...ids].map((id) => byId.get(id)!).map((s) => avoidRect(s.h.lat, s.h.lng));
    try {
      const res = await input.router({ avoid, maxAlternatives });
      disabled = disabled || Boolean(res.disabled);
      synthetic = synthetic || Boolean(res._synthetic);
      fallbackNote = fallbackNote ?? res.fallbackNote ?? null;
      candidates.push(...res.routes);
      return res.routes.length > 0;
    } catch (err) {
      // Bad input (e.g. outside India) is the caller's error, not a missing route.
      if (err instanceof Error && /outside India/i.test(err.message)) throw err;
      return false; // e.g. no route exists with these areas avoided
    }
  };

  // Pass 1: closures avoided, the router's own alternatives.
  const pass1 = await callRouter(avoidIds, 2);
  if (!pass1 && avoidIds.size > 0) {
    // Closures can make a destination unreachable; fall back to an honest route through them.
    avoidIds = new Set();
    await callRouter(avoidIds, 2);
  }

  const evaluate = (c: RouterCandidate) => {
    const issues: RouteIssue[] = [];
    for (const s of scored) {
      const dist = distanceToPolylineM(s.h.lat, s.h.lng, c.coords);
      if (dist > (s.closure ? CLOSURE_ON_ROUTE_METERS : ON_ROUTE_METERS)) continue;
      issues.push({
        id: s.h.id,
        category: s.h.category,
        band: s.h.band,
        priority: s.h.priority,
        blockedShare: s.h.blockedShare,
        lat: s.h.lat,
        lng: s.h.lng,
        title: s.h.title ?? null,
        impact: s.impact,
        closure: s.closure,
        serious: s.serious,
        unavoidable: s.unavoidable,
        distanceM: Math.round(dist),
      });
    }
    issues.sort((a, b) => Number(b.closure) - Number(a.closure) || b.impact - a.impact);
    return issues;
  };

  // Passes 2–3: if every candidate still crosses a serious, avoidable hazard, ask for a route
  // around those hazards too. Then let the minutes decide whether the detour is worth it.
  for (let pass = 0; pass < MAX_ROUTER_CALLS - 1 && candidates.length > 0; pass++) {
    const targets = new Set<string>();
    let everyCandidateHit = true;
    for (const c of candidates) {
      const hits = evaluate(c).filter((i) => i.serious && !i.unavoidable && !avoidIds.has(i.id));
      if (hits.length === 0) everyCandidateHit = false;
      for (const i of hits) targets.add(i.id);
    }
    if (!everyCandidateHit || targets.size === 0) break;
    const next = new Set(avoidIds);
    for (const id of [...targets].sort((a, b) => byId.get(b)!.impact - byId.get(a)!.impact)) {
      if (next.size >= MAX_AVOID_RECTS) break;
      next.add(id);
    }
    if (next.size === avoidIds.size) break;
    avoidIds = next;
    const found = await callRouter(avoidIds, 1);
    if (!found) break;
  }

  // Deduplicate near-identical geometries the router returns across passes.
  const unique: RouterCandidate[] = [];
  for (const c of candidates) {
    const dup = unique.some(
      (u) =>
        Math.abs(u.distanceMeters - c.distanceMeters) <= Math.max(15, c.distanceMeters * 0.01) &&
        Math.abs(u.travelTimeSeconds - c.travelTimeSeconds) <= 15
    );
    if (!dup) unique.push(c);
  }

  const planned: PlannedRoute[] = unique.map((c) => {
    const issues = evaluate(c);
    const hazardCost = Math.round(issues.reduce((s, i) => s + i.impact, 0) * 1000) / 1000;
    const closurePenalty = issues.filter((i) => i.closure && !i.unavoidable).length * CLOSURE_PENALTY_SECONDS;
    const score = Math.round(c.travelTimeSeconds + hazardCost * perImpact + closurePenalty);
    return {
      coords: c.coords,
      distanceMeters: c.distanceMeters,
      travelTimeSeconds: c.travelTimeSeconds,
      trafficDelaySeconds: c.trafficDelaySeconds,
      hazardCost,
      score,
      issues,
      avoidedIds: [],
    };
  });

  if (planned.length === 0) {
    return {
      routes: [],
      recommendedIndex: -1,
      fastestIndex: -1,
      explanation: disabled ? "Routing is not configured on this server yet." : "No road route was found.",
      closuresAvoided: 0,
      unavoidable: [],
      detourSecondsPerSeriousHazard: Math.round(perImpact),
      routerCalls,
      context: { raining, night, trafficIncluded: !disabled },
      disabled,
      fallbackNote,
      synthetic,
    };
  }

  // Keep the fastest, the best, and the next best: three clear choices at most.
  const fastest = planned.reduce((a, b) => (b.travelTimeSeconds < a.travelTimeSeconds ? b : a));
  const ranked = [...planned].sort((a, b) => a.score - b.score);
  const kept = [...new Set([ranked[0], fastest, ...ranked.slice(1)])].slice(0, 3);
  const fastestIds = new Set(fastest.issues.map((i) => i.id));
  for (const r of kept) {
    const here = new Set(r.issues.map((i) => i.id));
    r.avoidedIds = [...fastestIds].filter((id) => !here.has(id));
  }
  const recommended = ranked[0];
  const recommendedIndex = kept.indexOf(recommended);
  const fastestIndex = kept.indexOf(fastest);

  // Closures that bent the routes: avoided, and lying near the recommended corridor.
  const closuresAvoided = [...avoidIds].filter((id) => {
    const s = byId.get(id)!;
    return s.closure && distanceToPolylineM(s.h.lat, s.h.lng, recommended.coords) <= CLOSURE_CORRIDOR_METERS &&
      !recommended.issues.some((i) => i.id === id);
  }).length;

  const unavoidable = scored
    .filter((s) => s.unavoidable)
    .map((s) => recommended.issues.find((i) => i.id === s.h.id))
    .filter((i): i is RouteIssue => Boolean(i));

  // Explanation in plain words.
  let explanation: string;
  const extra = recommended.travelTimeSeconds - fastest.travelTimeSeconds;
  const avoidedOnRec = recommended.avoidedIds.map((id) => fastest.issues.find((i) => i.id === id)!).filter(Boolean);
  const seriousOnRec = recommended.issues.filter((i) => i.serious);
  if (recommended !== fastest && avoidedOnRec.length > 0) {
    const named = avoidedOnRec.slice(0, 2).map(describe).join(" and ");
    const more = avoidedOnRec.length > 2 ? ` and ${avoidedOnRec.length - 2} more` : "";
    explanation = `Avoids ${named}${more}, ${extra > 30 ? `+${minutes(extra)}` : "about the same time"}.`;
  } else if (recommended.issues.length === 0) {
    explanation = closuresAvoided > 0 ? "Clear route around the closure, no reported issues on it." : "Fastest route, and no reported issues on it.";
  } else if (seriousOnRec.length > 0) {
    const worst = seriousOnRec[0];
    explanation = worst.unavoidable
      ? `${describe(worst).replace(/^a /, "A ")} is right at your start or destination, so no route avoids it. Take care there.`
      : `No reasonable way around ${describe(worst)}; every alternative is much longer. Take care there.`;
  } else {
    const n = recommended.issues.length;
    explanation = `Passes ${n} reported issue${n === 1 ? "" : "s"}, none worth a detour at this setting.`;
  }

  return {
    routes: kept,
    recommendedIndex,
    fastestIndex,
    explanation,
    closuresAvoided,
    unavoidable,
    detourSecondsPerSeriousHazard: Math.round(perImpact),
    routerCalls,
    context: { raining, night, trafficIncluded: !disabled },
    disabled,
    fallbackNote,
    synthetic,
  };
}
