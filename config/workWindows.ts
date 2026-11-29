const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface NoWorkWindow {
  /** Start hour in IST (0..23). */
  startHourIst: number;
  /** End hour in IST (0..24). */
  endHourIst: number;
}

/**
 * Road classes with peak-traffic no-work hours (IST).
 * Default arterial roads: 08:00-11:00 and 17:00-21:00 IST.
 */
export const NO_WORK_WINDOWS_BY_ROAD_CLASS: Record<string, readonly NoWorkWindow[]> = {
  arterial: [
    { startHourIst: 8, endHourIst: 11 },
    { startHourIst: 17, endHourIst: 21 },
  ],
  primary: [
    { startHourIst: 8, endHourIst: 11 },
    { startHourIst: 17, endHourIst: 21 },
  ],
  trunk: [
    { startHourIst: 8, endHourIst: 11 },
    { startHourIst: 17, endHourIst: 21 },
  ],
};

export interface WorkWindowResult {
  adjustedStartUtc: Date;
  adjustedEndUtc: Date;
  movedByMinutes: number;
  flagged: boolean;
  reason: string | null;
}

function getIstMinutesOfDay(utcDate: Date): number {
  const ist = new Date(utcDate.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function overlappingWindow(
  startMinIst: number,
  durationMin: number,
  windows: readonly NoWorkWindow[]
): NoWorkWindow | null {
  const endMinIst = startMinIst + durationMin;
  for (const w of windows) {
    const wStart = w.startHourIst * 60;
    const wEnd = w.endHourIst * 60;
    if (startMinIst < wEnd && endMinIst > wStart) {
      return w;
    }
  }
  return null;
}

/**
 * Checks whether [plannedStartUtc, plannedStartUtc + durationMinutes] overlaps
 * a no-work window for `roadClass`. If it overlaps, shifts the start later to the
 * end of the window when that still fits inside `shiftEndUtc`; otherwise flags it.
 */
export function evaluateWorkWindow(params: {
  roadClass?: string | null;
  plannedStartUtc: Date;
  durationMinutes: number;
  shiftEndUtc?: Date | null;
}): WorkWindowResult {
  const { roadClass, plannedStartUtc, durationMinutes, shiftEndUtc } = params;
  const key = (roadClass || "").toLowerCase();
  const windows = NO_WORK_WINDOWS_BY_ROAD_CLASS[key] ?? [];

  if (windows.length === 0) {
    return {
      adjustedStartUtc: plannedStartUtc,
      adjustedEndUtc: new Date(plannedStartUtc.getTime() + durationMinutes * 60_000),
      movedByMinutes: 0,
      flagged: false,
      reason: null,
    };
  }

  let candidate = new Date(plannedStartUtc.getTime());
  let movedByMinutes = 0;

  for (let guard = 0; guard < 4; guard++) {
    const startMin = getIstMinutesOfDay(candidate);
    const hit = overlappingWindow(startMin, durationMinutes, windows);
    if (!hit) {
      return {
        adjustedStartUtc: candidate,
        adjustedEndUtc: new Date(candidate.getTime() + durationMinutes * 60_000),
        movedByMinutes,
        flagged: false,
        reason:
          movedByMinutes > 0
            ? `Moved +${movedByMinutes}m to avoid ${key} peak no-work window (${hitLabel(windows)})`
            : null,
      };
    }

    const deltaMin = hit.endHourIst * 60 - startMin;
    if (deltaMin <= 0) break;
    const shifted = new Date(candidate.getTime() + deltaMin * 60_000);
    const shiftedEnd = new Date(shifted.getTime() + durationMinutes * 60_000);

    if (shiftEndUtc && shiftedEnd.getTime() > shiftEndUtc.getTime()) {
      return {
        adjustedStartUtc: candidate,
        adjustedEndUtc: new Date(candidate.getTime() + durationMinutes * 60_000),
        movedByMinutes,
        flagged: true,
        reason: `Falls inside ${key} no-work window (${hit.startHourIst}:00-${hit.endHourIst}:00 IST) and cannot be moved within shift`,
      };
    }

    candidate = shifted;
    movedByMinutes += deltaMin;
  }

  return {
    adjustedStartUtc: candidate,
    adjustedEndUtc: new Date(candidate.getTime() + durationMinutes * 60_000),
    movedByMinutes,
    flagged: true,
    reason: `Falls inside ${key} no-work window (${hitLabel(windows)})`,
  };
}

function hitLabel(windows: readonly NoWorkWindow[]): string {
  return windows
    .map((w) => `${String(w.startHourIst).padStart(2, "0")}:00-${String(w.endHourIst).padStart(2, "0")}:00 IST`)
    .join(", ");
}
