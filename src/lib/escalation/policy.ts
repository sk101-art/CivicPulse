import { EscalationLevel, Status } from "@prisma/client";
import {
  ESCALATION_ACKNOWLEDGE_PAUSE_MS,
  ESCALATION_POLICY,
  ESCALATION_POST_PROGRESS_GRACE_MS,
  ESCALATION_TERMINAL_STATUSES,
  defaultTitleForLevel,
} from "../../../config/escalation";
import { formatDateIST } from "@/lib/time/ist";

export interface EscalationEvalIssue {
  status: Status;
  slaDueAt: Date;
  slaBreached: boolean;
}

export interface EscalationEvalRecord {
  level: EscalationLevel;
  triggeredAt: Date;
  acknowledgedAt: Date | null;
}

export interface EscalationEvalAction {
  action: string;
  fromStatus?: Status | string | null;
  toStatus?: Status | string | null;
  createdAt: Date;
}

export function isProgressAction(action: EscalationEvalAction): boolean {
  if (action.action === "CREW_ARRIVED") return true;
  if (
    action.fromStatus != null &&
    action.toStatus != null &&
    action.fromStatus !== action.toStatus
  ) {
    return true;
  }
  return false;
}

export function getLatestProgressAt(actions: readonly EscalationEvalAction[]): Date | null {
  let latest: Date | null = null;
  for (const a of actions) {
    if (!isProgressAction(a)) continue;
    if (!latest || a.createdAt.getTime() > latest.getTime()) {
      latest = a.createdAt;
    }
  }
  return latest;
}

/**
 * Pure policy evaluator: given an issue's SLA state, past escalations, progress actions,
 * and current timestamp, returns the next EscalationLevel due (or null if none is due).
 */
export function evaluateNextEscalation(params: {
  issue: EscalationEvalIssue;
  escalations: readonly EscalationEvalRecord[];
  actions: readonly EscalationEvalAction[];
  now: Date;
}): EscalationLevel | null {
  const { issue, escalations, actions, now } = params;

  if (ESCALATION_TERMINAL_STATUSES.has(issue.status)) {
    return null;
  }

  const nowMs = now.getTime();
  const isBreached = issue.slaBreached || nowMs >= issue.slaDueAt.getTime();
  if (!isBreached) {
    return null;
  }

  const sortedEscalations = [...escalations].sort(
    (a, b) => a.triggeredAt.getTime() - b.triggeredAt.getTime()
  );
  const lastProgressAt = getLatestProgressAt(actions);
  const lastProgressMs = lastProgressAt ? lastProgressAt.getTime() : null;

  // Progress after the previous escalation resets the escalation chain back to L1,
  // with a 48h grace period from that progress before re-escalating.
  const cycleEscalations = sortedEscalations.filter(
    (e) => lastProgressMs === null || e.triggeredAt.getTime() > lastProgressMs
  );

  if (cycleEscalations.length === 0) {
    if (sortedEscalations.length > 0 && lastProgressMs !== null) {
      if (nowMs < lastProgressMs + ESCALATION_POST_PROGRESS_GRACE_MS) {
        return null;
      }
    }
    return EscalationLevel.L1;
  }

  const latestInCycle = cycleEscalations[cycleEscalations.length - 1];
  const nextIndex =
    ESCALATION_POLICY.findIndex((p) => p.level === latestInCycle.level) + 1;
  if (nextIndex <= 0 || nextIndex >= ESCALATION_POLICY.length) {
    return null;
  }

  const nextPolicy = ESCALATION_POLICY[nextIndex];
  const triggeredDueMs = latestInCycle.triggeredAt.getTime() + nextPolicy.delayMs;
  const ackDueMs = latestInCycle.acknowledgedAt
    ? latestInCycle.acknowledgedAt.getTime() + ESCALATION_ACKNOWLEDGE_PAUSE_MS
    : 0;

  if (nowMs < Math.max(triggeredDueMs, ackDueMs)) {
    return null;
  }

  return nextPolicy.level;
}

/**
 * Formats the public timeline line for an escalation without exposing names or contact details.
 * Example: "Escalated to Zonal officer (L2) on 29 Nov 2026"
 */
export function formatPublicEscalationLine(params: {
  level: EscalationLevel;
  title?: string | null;
  triggeredAt: Date | string;
}): string {
  const title = (params.title || defaultTitleForLevel(params.level)).trim();
  const dateStr = formatDateIST(params.triggeredAt);
  return `Escalated to ${title} (${params.level}) on ${dateStr}`;
}
