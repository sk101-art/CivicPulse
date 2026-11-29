import { Status } from "@prisma/client";
import { haversineDistanceM } from "@/lib/evidence/sign";

export const WARRANTY_PROXIMITY_METERS = 25;

export interface WarrantyCandidate {
  id: string;
  lat: number;
  lng: number;
  contractorName: string | null;
  tenderId: string | null;
  liabilityClauseRef: string | null;
  warrantyUntil: Date | string | null;
}

export interface WarrantyLiabilityResult {
  liable: boolean;
  label?: "Contractor liable";
  contractorName?: string;
  workOrder?: string | null;
  liabilityClauseRef?: string | null;
  warrantyUntil?: string | null;
  distanceM?: number;
}

export function assessWarrantyLiability(
  issue: {
    id: string;
    status: Status | string;
    lat: number;
    lng: number;
    contractorName?: string | null;
    tenderId?: string | null;
    liabilityClauseRef?: string | null;
    warrantyUntil?: Date | string | null;
  },
  nearbyRepaired: WarrantyCandidate[],
  now: Date = new Date()
): WarrantyLiabilityResult {
  // Direct warranty reopen on the issue itself
  if (issue.status === Status.REOPENED_IN_WARRANTY && issue.contractorName) {
    return {
      liable: true,
      label: "Contractor liable",
      contractorName: issue.contractorName,
      workOrder: issue.tenderId ?? null,
      liabilityClauseRef: issue.liabilityClauseRef ?? null,
      warrantyUntil: issue.warrantyUntil ? new Date(issue.warrantyUntil).toISOString() : null,
      distanceM: 0,
    };
  }

  // Confirmed (non-OPEN) issue within 25m of a repaired issue/segment still under warranty
  if (issue.status === Status.OPEN) {
    return { liable: false };
  }

  for (const cand of nearbyRepaired) {
    if (cand.id === issue.id) continue;
    if (!cand.contractorName || !cand.warrantyUntil) continue;
    const until = new Date(cand.warrantyUntil);
    if (Number.isNaN(until.getTime()) || until <= now) continue;

    const dist = Math.round(haversineDistanceM(issue.lat, issue.lng, cand.lat, cand.lng));
    if (dist <= WARRANTY_PROXIMITY_METERS) {
      return {
        liable: true,
        label: "Contractor liable",
        contractorName: cand.contractorName,
        workOrder: cand.tenderId ?? null,
        liabilityClauseRef: cand.liabilityClauseRef ?? null,
        warrantyUntil: until.toISOString(),
        distanceM: dist,
      };
    }
  }

  return { liable: false };
}
