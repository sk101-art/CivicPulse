import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "crypto";
import { calculateTomTomRoute, LatLngPoint, SupportedTravelMode } from "@/lib/external/tomtom";
import type { VehicleType } from "@/lib/routing/cost";
import {
  planSafeRoute,
  distanceToPolylineM,
  isRoadClosure,
  CLOSURE_CORRIDOR_METERS,
  type HazardInput,
  type TripWeather,
} from "@/lib/routing/safeRoute";
import { loadHazardConditions, loadTripWeather } from "@/lib/routing/conditions";
import { recordCommuterImpact, getCommuterImpact } from "@/lib/routing/impact";
import { prisma } from "@/lib/db/prisma";
import { withAuth } from "@/lib/api/auth";
import { ACTIVE_CONFIRMED_STATUSES } from "@/lib/issues/visibility";

/** Hazards are loaded for a corridor around the trip, not the whole city. */
const CORRIDOR_PAD_DEG = 0.04; // ~4.4 km

const pointSchema = z.union([
  z.object({
    latitude: z.number(),
    longitude: z.number(),
  }),
  z.tuple([z.number(), z.number()]).transform(([lat, lon]) => ({
    latitude: lat,
    longitude: lon,
  })),
]);

const avoidRectangleSchema = z.object({
  southWestCorner: z.object({
    latitude: z.number(),
    longitude: z.number(),
  }),
  northEastCorner: z.object({
    latitude: z.number(),
    longitude: z.number(),
  }),
});

const routeRequestSchema = z.object({
  origin: pointSchema,
  destination: pointSchema,
  waypoints: z.array(pointSchema).optional(),
  travelMode: z
    .enum([
      "car",
      "motorcycle",
      "pedestrian",
      "bicycle",
      "wheelchair",
      "truck",
      "taxi",
      "bus",
      "van",
    ])
    .optional(),
  vehicle: z.enum(["motorcycle", "car", "pedestrian", "wheelchair"]).optional(),
  beta: z.number().min(0).max(0.5).optional(),
  maxAlternatives: z.number().int().min(0).max(5).optional(),
  traffic: z.boolean().optional(),
  departAt: z.string().optional(),
  avoidAreas: z.array(avoidRectangleSchema).optional(),
});

export async function POST(req: NextRequest) {
  // Routing spends the free TomTom quota, so only signed-in users may call it.
  const auth = await withAuth();
  if (auth.error) {
    return auth.error;
  }

  try {
    const rawBody = await req.json();
    const parsed = routeRequestSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid route request parameters",
          details: parsed.error.issues,
        },
        { status: 400 }
      );
    }

    const { origin, destination, waypoints, travelMode, vehicle, beta, maxAlternatives, traffic, departAt, avoidAreas } =
      parsed.data;

    const selectedVehicle: VehicleType =
      vehicle ||
      (travelMode === "pedestrian"
        ? "pedestrian"
        : travelMode === "wheelchair"
        ? "wheelchair"
        : travelMode === "car"
        ? "car"
        : "motorcycle");
    const effectiveBeta = beta !== undefined ? beta : 0.15;

    // Confirmed, still-open issues in the trip corridor. Unconfirmed reports never reroute anyone.
    const lats = [origin.latitude, destination.latitude, ...(waypoints ?? []).map((w) => w.latitude)];
    const lngs = [origin.longitude, destination.longitude, ...(waypoints ?? []).map((w) => w.longitude)];
    let hazards: HazardInput[] = [];
    try {
      const rows = await prisma.issue.findMany({
        where: {
          status: { in: ACTIVE_CONFIRMED_STATUSES },
          lat: { gte: Math.min(...lats) - CORRIDOR_PAD_DEG, lte: Math.max(...lats) + CORRIDOR_PAD_DEG },
          lng: { gte: Math.min(...lngs) - CORRIDOR_PAD_DEG, lte: Math.max(...lngs) + CORRIDOR_PAD_DEG },
        },
        select: {
          id: true,
          category: true,
          priority: true,
          band: true,
          bandOverride: true,
          blockedShare: true,
          lat: true,
          lng: true,
          address: true,
          segment: { select: { name: true } },
        },
        take: 2000,
      });
      hazards = rows.map((i) => ({
        id: i.id,
        category: i.category,
        priority: i.priority,
        // Effective band: a desk officer's override wins over the computed band.
        band: String(i.bandOverride ?? i.band),
        blockedShare: i.blockedShare,
        lat: i.lat,
        lng: i.lng,
        title: i.segment?.name ?? i.address?.replace(/\s*\(Demo\)$/, "") ?? null,
      }));
    } catch {
      // isolated tests / no database: plan without hazards
    }

    // Live conditions at every hazard (its ward's rain, traffic on its road, road direction) and
    // the trip's own weather, so each hazard is assessed under today's conditions before scoring.
    try {
      const conditions = await loadHazardConditions(hazards.map((h) => h.id));
      hazards = hazards.map((h) => ({ ...h, conditions: conditions.get(h.id) }));
    } catch {
      // conditions are best-effort: assess on severity alone
    }
    let weather: TripWeather | null = null;
    try {
      weather = await loadTripWeather([origin, destination]);
    } catch {
      // no weather data: treat as dry
    }

    const plan = await planSafeRoute({
      origin,
      destination,
      vehicle: selectedVehicle,
      beta: effectiveBeta,
      hazards,
      weather,
      router: ({ avoid, maxAlternatives: alts }) =>
        calculateTomTomRoute({
          origin: origin as LatLngPoint,
          destination: destination as LatLngPoint,
          waypoints: waypoints as LatLngPoint[] | undefined,
          travelMode: (travelMode || selectedVehicle) as SupportedTravelMode,
          maxAlternatives: maxAlternatives === 0 ? 0 : alts,
          traffic: traffic !== false, // live traffic in travel times unless the caller opts out
          departAt,
          avoidAreas: [...(avoidAreas ?? []), ...avoid].length ? [...(avoidAreas ?? []), ...avoid] : undefined,
        }),
    });

    // Commuter impact: anonymous per-issue daily counters (see src/lib/routing/impact.ts).
    const rec = plan.routes[plan.recommendedIndex];
    if (rec && !plan.disabled && !plan.synthetic) {
      const closureIdsAvoided = hazards
        .filter((h) => isRoadClosure(h.category, h.blockedShare) && !rec.issues.some((i) => i.id === h.id))
        .filter((h) => distanceToPolylineM(h.lat, h.lng, rec.coords) <= CLOSURE_CORRIDOR_METERS)
        .map((h) => h.id);
      const dedupeKey = createHash("sha256").update(`${auth.user.id}`).digest("hex").slice(0, 16);
      try {
        await recordCommuterImpact(plan, closureIdsAvoided, dedupeKey);
      } catch {
        // never fail a route because a counter could not be written
      }
    }

    // Impact figures for every issue shown, so the panel can say what each one is costing people.
    const shownIds = [...new Set(plan.routes.flatMap((r) => r.issues.map((i) => i.id)))];
    let impact = new Map<string, { tripsRerouted: number; minutesAdded: number; tripsPassed: number }>();
    try {
      impact = await getCommuterImpact(shownIds);
    } catch {
      // impact is optional
    }

    return NextResponse.json({
      routes: plan.routes.map((r) => ({
        coords: r.coords,
        distance: r.distanceMeters,
        duration: r.travelTimeSeconds,
        delay: r.trafficDelaySeconds,
        hazardCost: r.hazardCost,
        routeScore: r.score,
        hazardsCount: r.issues.filter((i) => i.serious).length,
        avoidedIds: r.avoidedIds,
        labels: r.labels,
        note: r.summary,
        // Every confirmed issue on the route, low priority included, most severe first.
        issues: r.issues.map((i) => ({
          id: i.id,
          category: i.category,
          band: i.band,
          priority: Math.round(i.priority),
          blockedShare: i.blockedShare,
          lat: i.lat,
          lng: i.lng,
          title: i.title,
          baseImpact: i.baseImpact,
          impact: i.impact,
          factors: i.factors,
          serious: i.serious,
          closure: i.closure,
          unavoidable: i.unavoidable,
          commuterImpact7d: impact.get(i.id) ?? null,
        })),
        summary: {
          lengthInMeters: r.distanceMeters,
          travelTimeInSeconds: r.travelTimeSeconds,
          trafficDelayInSeconds: r.trafficDelaySeconds,
        },
      })),
      selectedRouteIndex: plan.recommendedIndex >= 0 ? plan.recommendedIndex : null,
      fastestRouteIndex: plan.fastestIndex >= 0 ? plan.fastestIndex : null,
      safestRouteIndex: plan.safestIndex >= 0 ? plan.safestIndex : null,
      explanation: plan.explanation,
      closuresAvoided: plan.closuresAvoided,
      detourSecondsPerSeriousHazard: plan.detourSecondsPerSeriousHazard,
      context: plan.context,
      routerCalls: plan.routerCalls,
      vehicle: selectedVehicle,
      beta: effectiveBeta,
      disabled: plan.disabled,
      fallbackNote: plan.fallbackNote,
      _synthetic: plan.synthetic,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to calculate route";
    const status = message.includes("outside India") ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function GET(req: NextRequest) {
  const auth = await withAuth();
  if (auth.error) {
    return auth.error;
  }

  try {
    const url = new URL(req.url);
    const originParam = url.searchParams.get("origin");
    const destParam = url.searchParams.get("destination");
    const vehicleParam = (url.searchParams.get("vehicle") ||
      url.searchParams.get("travelMode") ||
      "motorcycle") as VehicleType;
    const betaParam = url.searchParams.get("beta");

    if (!originParam || !destParam) {
      return NextResponse.json(
        { error: "Both 'origin' and 'destination' query parameters are required" },
        { status: 400 }
      );
    }

    const [origLat, origLng] = originParam.split(",").map(Number);
    const [destLat, destLng] = destParam.split(",").map(Number);

    if (
      isNaN(origLat) ||
      isNaN(origLng) ||
      isNaN(destLat) ||
      isNaN(destLng)
    ) {
      return NextResponse.json(
        { error: "Coordinates must be comma-separated numbers (lat,lng)" },
        { status: 400 }
      );
    }

    const reqPost = new NextRequest(req.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: { latitude: origLat, longitude: origLng },
        destination: { latitude: destLat, longitude: destLng },
        vehicle: vehicleParam,
        beta: betaParam ? parseFloat(betaParam) : 0.15,
      }),
    });

    return POST(reqPost);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to calculate route";
    const status = message.includes("outside India") ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
