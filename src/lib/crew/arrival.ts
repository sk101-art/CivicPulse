import {
  CREW_ARRIVAL_MAX_ACCURACY_M,
  CREW_ARRIVAL_MAX_DISTANCE_M,
} from "../../../config/crew";
import { haversineDistanceM } from "@/lib/evidence/sign";

export interface CrewArrivalInput {
  issueLat: number;
  issueLng: number;
  crewLat: number;
  crewLng: number;
  accuracyM: number;
}

export type CrewArrivalCheckResult =
  | { ok: true; distanceM: number; accuracyM: number }
  | { ok: false; distanceM: number; accuracyM: number; reason: string };

/**
 * Server- and client-usable check for crew on-site arrival and FIELD claim-fix GPS.
 * Requires distance <= 75 m and reported GPS accuracy <= 50 m.
 */
export function checkCrewArrival(input: CrewArrivalInput): CrewArrivalCheckResult {
  const { issueLat, issueLng, crewLat, crewLng, accuracyM } = input;
  if (
    !Number.isFinite(issueLat) ||
    !Number.isFinite(issueLng) ||
    !Number.isFinite(crewLat) ||
    !Number.isFinite(crewLng) ||
    !Number.isFinite(accuracyM) ||
    accuracyM < 0
  ) {
    return {
      ok: false,
      distanceM: Number.POSITIVE_INFINITY,
      accuracyM: Number.isFinite(accuracyM) ? accuracyM : Number.POSITIVE_INFINITY,
      reason: "Invalid GPS coordinates or accuracy.",
    };
  }

  const distanceM = Math.round(haversineDistanceM(issueLat, issueLng, crewLat, crewLng));
  const roundedAcc = Math.round(accuracyM);

  if (roundedAcc > CREW_ARRIVAL_MAX_ACCURACY_M) {
    return {
      ok: false,
      distanceM,
      accuracyM: roundedAcc,
      reason: `GPS accuracy ±${roundedAcc} m exceeds the ${CREW_ARRIVAL_MAX_ACCURACY_M} m limit (distance ${distanceM} m).`,
    };
  }

  if (distanceM > CREW_ARRIVAL_MAX_DISTANCE_M) {
    return {
      ok: false,
      distanceM,
      accuracyM: roundedAcc,
      reason: `You are ${distanceM} m away (must be within ${CREW_ARRIVAL_MAX_DISTANCE_M} m; accuracy ±${roundedAcc} m).`,
    };
  }

  return { ok: true, distanceM, accuracyM: roundedAcc };
}
