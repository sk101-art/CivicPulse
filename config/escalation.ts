import { EscalationLevel, Status } from "@prisma/client";

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export interface EscalationLevelPolicy {
  level: EscalationLevel;
  defaultTitle: string;
  /** Delay after SLA breach (L1) or after previous level (L2, L3). */
  delayMs: number;
}

export const ESCALATION_POLICY: readonly EscalationLevelPolicy[] = [
  {
    level: EscalationLevel.L1,
    defaultTitle: "Ward engineer",
    delayMs: 0,
  },
  {
    level: EscalationLevel.L2,
    defaultTitle: "Zonal officer",
    delayMs: 48 * HOUR_MS,
  },
  {
    level: EscalationLevel.L3,
    defaultTitle: "Corporator",
    delayMs: 7 * DAY_MS,
  },
] as const;

/** Desk acknowledgement pauses further escalation levels for 72 hours unless progress occurs. */
export const ESCALATION_ACKNOWLEDGE_PAUSE_MS = 72 * HOUR_MS;

/** After progress resets the escalation chain, wait 48 hours without further progress before re-escalating. */
export const ESCALATION_POST_PROGRESS_GRACE_MS = 48 * HOUR_MS;

/** Terminal issue statuses where escalations must stop completely. */
export const ESCALATION_TERMINAL_STATUSES: ReadonlySet<Status> = new Set<Status>([
  Status.VERIFIED_FIXED,
  Status.REJECTED,
]);

export function defaultTitleForLevel(level: EscalationLevel): string {
  return (
    ESCALATION_POLICY.find((p) => p.level === level)?.defaultTitle ??
    (level === EscalationLevel.L1
      ? "Ward engineer"
      : level === EscalationLevel.L2
        ? "Zonal officer"
        : "Corporator")
  );
}
