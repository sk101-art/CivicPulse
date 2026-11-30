import { NextResponse } from "next/server";
import { z } from "zod";
import { AssignmentStatus, Role } from "@prisma/client";
import { withAuth } from "@/lib/api/auth";
import { parseJson } from "@/lib/api/validate";
import { apiError, formatSafeApiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";
import { ACTIVE_CONFIRMED_STATUSES } from "@/lib/issues/visibility";
import { tomtomBestWaypointOrder, tomtomFixedOrderRoute, type FieldTravelMode } from "@/lib/external/tomtom";
import {
  buildSchedule,
  googleMapsLinks,
  orderByStraightLine,
  splitUrgent,
  type GeoPoint,
  type PlanStopInput,
} from "@/lib/routing/fieldPlan";
import { isSkillMismatch } from "@/lib/desk/skills";
import { planMultiCrew } from "@/lib/routing/multiCrew";
import { estimateStopMaterials, sumCrewMaterials } from "../../../../../config/materials";
import { evaluateWorkWindow } from "../../../../../config/workWindows";

export const dynamic = "force-dynamic";

const planSchema = z.object({
  stopIds: z.array(z.string().min(1)).min(1).max(40),
  start: z.object({ lat: z.number().finite(), lng: z.number().finite(), label: z.string().min(1).max(120) }),
  travelMode: z.enum(["car", "motorcycle"]).optional(),
  returnToStart: z.boolean().optional(),
  urgentFirst: z.boolean().optional(),
  /** false keeps the stop order exactly as given (manual reordering). */
  optimize: z.boolean().optional(),
  serviceMinutes: z.number().int().min(0).max(480).nullable().optional(),
  shiftHours: z.number().min(1).max(14).optional(),
  personnelId: z.string().min(1).optional(),
  personnelIds: z.array(z.string().min(1)).max(10).optional(),
});

interface Stop extends PlanStopInput {
  address: string | null;
  status: string;
  sizeClass: string | null;
  roadClass: string | null;
  assignedTo: { id: string; name: string; role: string } | null;
}

const toLatLng = (p: GeoPoint) => ({ latitude: p.lat, longitude: p.lng });

/**
 * POST /api/desk/route-plan (desk staff)
 * Plans a field visit route: order by TomTom road travel time (urgent stops first), road legs
 * with live traffic, arrival/finish times including on-site work, SLA-at-arrival and shift checks.
 * When TomTom is unavailable the order is a labelled straight-line heuristic and no times are given.
 * Read-only: nothing is assigned until the desk confirms dispatch.
 */
export async function POST(req: Request) {
  try {
    const auth = await withAuth(Role.AUTHORITY);
    if (auth.error) return auth.error;

    const parsed = await parseJson(req, planSchema);
    if (parsed.error) return parsed.error;
    const body = parsed.data;
    const travelMode: FieldTravelMode = body.travelMode ?? "motorcycle";
    const returnToStart = body.returnToStart ?? true;
    const urgentFirst = body.urgentFirst ?? true;
    const optimize = body.optimize ?? true;
    const shiftHours = body.shiftHours ?? 8;
    const ids = Array.from(new Set(body.stopIds));

    const rows = await prisma.issue.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        category: true,
        status: true,
        band: true,
        bandOverride: true,
        priority: true,
        slaDueAt: true,
        slaBreached: true,
        lat: true,
        lng: true,
        address: true,
        sizeClass: true,
        segment: { select: { roadClass: true } },
        assignments: {
          where: { status: { in: [AssignmentStatus.PENDING, AssignmentStatus.IN_PROGRESS] } },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { personnel: { select: { id: true, name: true, role: true } } },
        },
      },
    });
    if (rows.length !== ids.length) return apiError(404, "NOT_FOUND", "One or more selected work orders could not be found");
    const notWorkable = rows.filter((r) => !ACTIVE_CONFIRMED_STATUSES.includes(r.status));
    if (notWorkable.length > 0) {
      return apiError(
        409,
        "NOT_ROUTABLE",
        `Only confirmed, unfinished work orders can be routed: ${notWorkable.map((r) => `${r.id} (${r.status})`).join(", ")}`
      );
    }

    const byId = new Map(rows.map((r) => [r.id, r]));
    const stops: Stop[] = ids.map((id) => {
      const r = byId.get(id)!;
      return {
        id: r.id,
        lat: r.lat,
        lng: r.lng,
        category: r.category,
        band: r.bandOverride || r.band,
        priority: r.priority,
        slaDueAt: r.slaDueAt,
        slaBreached: r.slaBreached,
        address: r.address,
        status: r.status,
        sizeClass: r.sizeClass ?? null,
        roadClass: r.segment?.roadClass ?? null,
        assignedTo: r.assignments[0]?.personnel ?? null,
      };
    });

    const now = new Date();
    const start: GeoPoint = { lat: body.start.lat, lng: body.start.lng };

    if (body.personnelIds && body.personnelIds.length > 0) {
      const crews = await prisma.personnel.findMany({
        where: { id: { in: body.personnelIds }, active: true },
        select: { id: true, name: true, role: true },
      });
      if (crews.length === 0) {
        return apiError(404, "NOT_FOUND", "No active personnel found for multi-crew plan.");
      }

      const multiResult = planMultiCrew({
        crews: crews.map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          start,
          shiftMinutes: Math.round(shiftHours * 60),
        })),
        stops: stops.map((s) => ({
          ...s,
          serviceMinutesOverride: body.serviceMinutes ?? null,
        })),
        now,
        returnToStart,
      });

      return NextResponse.json(
        {
          mode: "multi-crew",
          departAt: now.toISOString(),
          shiftHours,
          start: body.start,
          ...multiResult,
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const personnel = body.personnelId
      ? await prisma.personnel.findUnique({ where: { id: body.personnelId }, select: { id: true, name: true, role: true, active: true } })
      : null;

    const notes: string[] = [];
    let orderedBy: "TOMTOM_BEST_ORDER" | "STRAIGHT_LINE_HEURISTIC" | "MANUAL" = "MANUAL";
    let ordered: Stop[] = stops;

    if (optimize) {
      const groups = urgentFirst ? (() => { const g = splitUrgent(stops, now); return [g.urgent, g.rest]; })() : [stops];
      ordered = [];
      let from = start;
      let usedTomTom = true;
      for (const group of groups) {
        if (group.length === 0) continue;
        let groupOrder: Stop[] | null = group.length === 1 ? group : null;
        if (!groupOrder) {
          try {
            // Ordering a loop back to the start gives a sound open path and lets TomTom reorder every stop.
            const idx = await tomtomBestWaypointOrder(toLatLng(from), group.map(toLatLng), toLatLng(start), travelMode);
            if (idx) groupOrder = idx.map((i) => group[i]);
          } catch (err) {
            notes.push(`TomTom stop ordering failed (${err instanceof Error ? err.message : "error"}); straight-line ordering used.`);
          }
        }
        if (!groupOrder) {
          usedTomTom = false;
          groupOrder = orderByStraightLine(from, group, returnToStart ? start : null);
        }
        ordered.push(...groupOrder);
        from = groupOrder[groupOrder.length - 1];
      }
      orderedBy = usedTomTom ? "TOMTOM_BEST_ORDER" : "STRAIGHT_LINE_HEURISTIC";
      if (urgentFirst && groups[0].length > 0 && groups.length > 1 && groups[1].length > 0) {
        notes.push(`${groups[0].length} urgent stop(s) (overdue, critical or due within 24 h) are visited first.`);
      }
    }

    const routePoints = [start, ...ordered, ...(returnToStart ? [start] : [])].map(toLatLng);
    let road: Awaited<ReturnType<typeof tomtomFixedOrderRoute>> = null;
    try {
      road = await tomtomFixedOrderRoute(routePoints, travelMode);
    } catch (err) {
      notes.push(`TomTom road routing failed (${err instanceof Error ? err.message : "error"}).`);
    }
    if (!road) notes.push("Road routing unavailable: the map shows straight lines and no travel or arrival times are given.");
    if (road && road.travelModeUsed !== travelMode) notes.push("Two-wheeler routing was not available on this corridor; car travel times are shown.");

    const schedule = buildSchedule({
      orderedStops: ordered,
      legs: road?.legs ?? null,
      departAt: now,
      serviceMinutesOverride: body.serviceMinutes ?? null,
      shiftHours,
    });

    return NextResponse.json(
      {
        source: road ? "TOMTOM_ROAD" : "STRAIGHT_LINE_FALLBACK",
        orderedBy,
        travelMode: road?.travelModeUsed ?? travelMode,
        returnToStart,
        departAt: now.toISOString(),
        shiftHours,
        start: body.start,
        coords: road?.coords ?? routePoints.map((p) => [p.latitude, p.longitude]),
        stops: schedule.stops.map((s) => {
          const ww = s.arriveAt
            ? evaluateWorkWindow({
                roadClass: s.stop.roadClass,
                plannedStartUtc: s.arriveAt,
                durationMinutes: s.serviceMinutes,
                shiftEndUtc: new Date(now.getTime() + shiftHours * 3600_000),
              })
            : null;
          return {
            id: s.stop.id,
            sequence: s.sequence,
            lat: s.stop.lat,
            lng: s.stop.lng,
            category: s.stop.category,
            band: s.stop.band,
            status: s.stop.status,
            address: s.stop.address,
            slaDueAt: s.stop.slaDueAt?.toISOString() ?? null,
            sla: s.sla,
            legMeters: s.legMeters,
            legSeconds: s.legSeconds,
            arriveAt: s.arriveAt?.toISOString() ?? null,
            leaveAt: s.leaveAt?.toISOString() ?? null,
            serviceMinutes: s.serviceMinutes,
            assignedTo: s.stop.assignedTo,
            reassigns: Boolean(personnel && s.stop.assignedTo && s.stop.assignedTo.id !== personnel.id),
            skillMismatch: personnel ? isSkillMismatch(personnel.role, s.stop.category) : false,
            materials: estimateStopMaterials(s.stop.category, s.stop.sizeClass),
            workWindowFlagged: ww?.flagged ?? false,
            workWindowReason: ww?.reason ?? null,
          };
        }),
        materialsTotals: sumCrewMaterials(ordered),
        totals: {
          driveMeters: schedule.driveMeters,
          driveSeconds: schedule.driveSeconds,
          returnLegMeters: schedule.returnLegMeters,
          serviceMinutes: schedule.serviceMinutes,
          finishAt: schedule.finishAt?.toISOString() ?? null,
          exceedsShift: schedule.exceedsShift,
          lateStops: schedule.lateStops,
          trafficDelaySeconds: road?.trafficDelaySeconds ?? null,
        },
        personnel: personnel ? { id: personnel.id, name: personnel.name, role: personnel.role, active: personnel.active } : null,
        navigationLinks: googleMapsLinks(start, ordered, returnToStart, road?.travelModeUsed ?? travelMode),
        notes,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("POST /api/desk/route-plan failed:", error);
    const safe = formatSafeApiError(error);
    return apiError(safe.status, safe.code, safe.message);
  }
}
