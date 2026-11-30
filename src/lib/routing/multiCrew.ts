import { isSkillMismatch } from "@/lib/desk/skills";
import {
  haversineMeters,
  isUrgent,
  orderByStraightLine,
  serviceMinutesFor,
  type GeoPoint,
  type PlanStopInput,
} from "./fieldPlan";
import {
  estimateStopMaterials,
  sumCrewMaterials,
  type MaterialLineItem,
} from "../../../config/materials";
import { evaluateWorkWindow } from "../../../config/workWindows";

export interface MultiCrewInput {
  id: string;
  name: string;
  role: string;
  start: GeoPoint;
  shiftMinutes?: number;
}

export interface MultiCrewStopInput extends PlanStopInput {
  address?: string | null;
  sizeClass?: string | null;
  roadClass?: string | null;
  serviceMinutesOverride?: number | null;
}

export interface MultiCrewScheduledStop {
  stopId: string;
  sequence: number;
  category: string;
  band: string;
  lat: number;
  lng: number;
  address: string | null;
  urgent: boolean;
  serviceMinutes: number;
  arriveAt: string;
  leaveAt: string;
  workWindowMovedMinutes: number;
  workWindowFlagged: boolean;
  workWindowReason: string | null;
  materials: MaterialLineItem[];
}

export interface MultiCrewPlan {
  crewId: string;
  crewName: string;
  crewRole: string;
  totalEstimatedMinutes: number;
  shiftMinutes: number;
  stops: MultiCrewScheduledStop[];
  materialsTotals: MaterialLineItem[];
}

export interface UnassignedStop {
  stopId: string;
  category: string;
  reason: string;
}

export interface MultiCrewResult {
  crewPlans: MultiCrewPlan[];
  unassigned: UnassignedStop[];
}

const DEFAULT_SHIFT_MINUTES = 8 * 60;
const TRAVEL_SPEED_M_PER_MIN = 400; // ~24 km/h urban speed fallback

export function planMultiCrew(params: {
  crews: readonly MultiCrewInput[];
  stops: readonly MultiCrewStopInput[];
  now?: Date;
  returnToStart?: boolean;
}): MultiCrewResult {
  const now = params.now ?? new Date();
  const returnToStart = params.returnToStart ?? true;

  const states = params.crews.map((c) => ({
    crew: c,
    shiftMinutes: c.shiftMinutes ?? DEFAULT_SHIFT_MINUTES,
    assigned: [] as MultiCrewStopInput[],
    usedMinutes: 0,
    centroid: { ...c.start },
  }));

  const unassigned: UnassignedStop[] = [];
  const urgentStops: MultiCrewStopInput[] = [];
  const regularStops: MultiCrewStopInput[] = [];

  for (const s of params.stops) {
    const qualified = states.filter((st) => !isSkillMismatch(st.crew.role, s.category));
    if (qualified.length === 0) {
      unassigned.push({
        stopId: s.id,
        category: s.category,
        reason: `No selected crew qualified for ${s.category}`,
      });
      continue;
    }
    if (isUrgent(s, now)) {
      urgentStops.push(s);
    } else {
      regularStops.push(s);
    }
  }

  // 1. Spread urgent stops across qualified crews (least-loaded first, tie-break by distance)
  for (const s of urgentStops) {
    const workMin = serviceMinutesFor(s.category, s.serviceMinutesOverride);
    const qualified = states
      .filter((st) => !isSkillMismatch(st.crew.role, s.category))
      .filter((st) => st.usedMinutes + workMin <= st.shiftMinutes);

    if (qualified.length === 0) {
      unassigned.push({
        stopId: s.id,
        category: s.category,
        reason: "Exceeds remaining shift capacity for qualified crews",
      });
      continue;
    }

    qualified.sort((a, b) => {
      if (a.usedMinutes !== b.usedMinutes) return a.usedMinutes - b.usedMinutes;
      return haversineMeters(a.centroid, s) - haversineMeters(b.centroid, s);
    });

    const chosen = qualified[0];
    chosen.assigned.push(s);
    chosen.usedMinutes += workMin;
  }

  // 2. Cluster & balance remaining stops across qualified crews
  for (const s of regularStops) {
    const workMin = serviceMinutesFor(s.category, s.serviceMinutesOverride);
    const qualified = states
      .filter((st) => !isSkillMismatch(st.crew.role, s.category))
      .filter((st) => st.usedMinutes + workMin <= st.shiftMinutes);

    if (qualified.length === 0) {
      unassigned.push({
        stopId: s.id,
        category: s.category,
        reason: "Exceeds remaining shift capacity for qualified crews",
      });
      continue;
    }

    const avgLoad =
      qualified.reduce((acc, st) => acc + st.usedMinutes, 0) / qualified.length;

    // Score combines geographic distance (km) + load-balance penalty so crews stay within ~20% balance
    qualified.sort((a, b) => {
      const distKmA = haversineMeters(a.centroid, s) / 1000;
      const distKmB = haversineMeters(b.centroid, s) / 1000;
      const loadPenaltyA = Math.max(0, a.usedMinutes - avgLoad) / 15;
      const loadPenaltyB = Math.max(0, b.usedMinutes - avgLoad) / 15;
      return distKmA + loadPenaltyA - (distKmB + loadPenaltyB);
    });

    const chosen = qualified[0];
    chosen.assigned.push(s);
    chosen.usedMinutes += workMin;
    // Update running cluster centroid
    const n = chosen.assigned.length;
    chosen.centroid = {
      lat: (chosen.centroid.lat * n + s.lat) / (n + 1),
      lng: (chosen.centroid.lng * n + s.lng) / (n + 1),
    };
  }

  // 3. Order each crew's stops, apply work-window checks, and sum materials
  const crewPlans: MultiCrewPlan[] = states.map((st) => {
    const ordered = orderByStraightLine(
      st.crew.start,
      st.assigned,
      returnToStart ? st.crew.start : null
    );
    const shiftEndUtc = new Date(now.getTime() + st.shiftMinutes * 60_000);

    let cursor = new Date(now.getTime());
    let prevPoint: GeoPoint = st.crew.start;
    let totalMinutes = 0;

    const scheduledStops: MultiCrewScheduledStop[] = ordered.map((stop, idx) => {
      const travelMin = Math.max(
        1,
        Math.round(haversineMeters(prevPoint, stop) / TRAVEL_SPEED_M_PER_MIN)
      );
      const arrival = new Date(cursor.getTime() + travelMin * 60_000);
      const workMin = serviceMinutesFor(stop.category, stop.serviceMinutesOverride);

      const ww = evaluateWorkWindow({
        roadClass: stop.roadClass,
        plannedStartUtc: arrival,
        durationMinutes: workMin,
        shiftEndUtc,
      });

      cursor = ww.adjustedEndUtc;
      prevPoint = stop;
      totalMinutes += travelMin + ww.movedByMinutes + workMin;

      return {
        stopId: stop.id,
        sequence: idx + 1,
        category: stop.category,
        band: stop.band,
        lat: stop.lat,
        lng: stop.lng,
        address: stop.address ?? null,
        urgent: isUrgent(stop, now),
        serviceMinutes: workMin,
        arriveAt: ww.adjustedStartUtc.toISOString(),
        leaveAt: ww.adjustedEndUtc.toISOString(),
        workWindowMovedMinutes: ww.movedByMinutes,
        workWindowFlagged: ww.flagged,
        workWindowReason: ww.reason,
        materials: estimateStopMaterials(stop.category, stop.sizeClass),
      };
    });

    return {
      crewId: st.crew.id,
      crewName: st.crew.name,
      crewRole: st.crew.role,
      totalEstimatedMinutes: totalMinutes,
      shiftMinutes: st.shiftMinutes,
      stops: scheduledStops,
      materialsTotals: sumCrewMaterials(ordered),
    };
  });

  return { crewPlans, unassigned };
}
