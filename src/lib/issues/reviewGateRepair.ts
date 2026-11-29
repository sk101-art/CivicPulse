import { Status } from "@prisma/client";

/**
 * Plans corrections for issues changed before the review gate existed, when route dispatch and
 * personnel assignment could move an unconfirmed report straight into field work.
 * Pure planning only; scripts/repair-review-gate.ts applies the plan after a dry run.
 */
export interface RepairCandidate {
  id: string;
  status: Status;
  isSeed: boolean;
  slaBreached: boolean;
  deteriorationScore: number | null;
  actions: Array<{ action: string; actorId: string; toStatus: Status | null }>;
}

export type RepairStep =
  | { kind: "revert-to-open"; from: Status }
  | { kind: "clear-sla-breach" }
  | { kind: "clear-deterioration" }
  | { kind: "report-only"; reason: string };

export interface RepairPlan {
  id: string;
  status: Status;
  steps: RepairStep[];
}

const IN_WORK: Status[] = [Status.ASSIGNED, Status.IN_PROGRESS];
const PAST_CLAIM: Status[] = [Status.CLAIMED_FIXED, Status.VERIFIED_FIXED, Status.DISPUTED, Status.REOPENED_IN_WARRANTY];

/** A desk recognised the issue: explicit CONFIRM, a desk-filed issue, or a desk status change to CONFIRMED. */
export function wasDeskConfirmed(actions: RepairCandidate["actions"]): boolean {
  return actions.some(
    (a) =>
      a.action === "CONFIRM" ||
      a.action === "AUTHORITY_FILED" ||
      (a.toStatus === Status.CONFIRMED && a.actorId !== "system")
  );
}

export function planReviewGateRepair(issue: RepairCandidate): RepairPlan {
  const steps: RepairStep[] = [];
  if (issue.isSeed) return { id: issue.id, status: issue.status, steps };
  const confirmed = wasDeskConfirmed(issue.actions);

  if (!confirmed && IN_WORK.includes(issue.status)) {
    steps.push({ kind: "revert-to-open", from: issue.status });
  } else if (!confirmed && PAST_CLAIM.includes(issue.status)) {
    // Repair claims and citizen verifications are evidence in their own right: list, never rewrite.
    steps.push({ kind: "report-only", reason: `${issue.status} without a recorded desk confirmation` });
  }

  const willBeOpen = issue.status === Status.OPEN || steps.some((s) => s.kind === "revert-to-open");
  if (willBeOpen && issue.slaBreached) steps.push({ kind: "clear-sla-breach" });
  if (willBeOpen && issue.deteriorationScore !== null) steps.push({ kind: "clear-deterioration" });

  return { id: issue.id, status: issue.status, steps };
}

export const REVERT_NOTE =
  "Moved back to OPEN: field work started before any desk confirmation (route dispatch/assignment before the review gate). " +
  "Confirm or reject the report to continue; assignment history is kept.";
