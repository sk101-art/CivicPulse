import { EvidenceRole, Prisma, Status } from "@prisma/client";

/**
 * Review gate. A citizen report is an unverified claim until the desk confirms it.
 * Until then (and after a rejection) it is visible only to desk staff and to the citizens who
 * submitted evidence for it. Confirmed issues (and everything after confirmation) are public.
 */
export const UNREVIEWED_STATUSES: Status[] = [Status.OPEN, Status.REJECTED];

export const DESK_CONFIRMED_STATUSES: Status[] = Object.values(Status).filter(
  (s) => !UNREVIEWED_STATUSES.includes(s)
);

/** Repair work and its SLA apply only to issues the desk has recognised and not closed. */
export const ACTIVE_CONFIRMED_STATUSES: Status[] = [
  Status.CONFIRMED,
  Status.ASSIGNED,
  Status.IN_PROGRESS,
  Status.DISPUTED,
  Status.REOPENED_IN_WARRANTY,
];

export function isDeskConfirmed(status: Status | string): boolean {
  return DESK_CONFIRMED_STATUSES.includes(status as Status);
}

export interface IssueViewer {
  id?: string | null;
  role?: string | null;
}

const OWN_EVIDENCE_ROLES: EvidenceRole[] = [EvidenceRole.REPORT, EvidenceRole.CONFIRM];

/** Prisma filter for issues a viewer may see on maps, lists and pages. */
export function visibleIssueWhere(viewer: IssueViewer | null | undefined): Prisma.IssueWhereInput {
  if (viewer?.role === "AUTHORITY") return {};
  const confirmed: Prisma.IssueWhereInput = { status: { in: DESK_CONFIRMED_STATUSES } };
  if (!viewer?.id) return confirmed;
  return {
    OR: [confirmed, { reports: { some: { userId: viewer.id, role: { in: OWN_EVIDENCE_ROLES } } } }],
  };
}

/** Same rule for an issue already loaded with its reports. */
export function canViewIssue(
  viewer: IssueViewer | null | undefined,
  issue: { status: Status | string; reports?: Array<{ userId?: string | null; role: EvidenceRole | string }> }
): boolean {
  if (viewer?.role === "AUTHORITY") return true;
  if (isDeskConfirmed(issue.status)) return true;
  if (!viewer?.id) return false;
  return (issue.reports ?? []).some(
    (r) => r.userId === viewer.id && OWN_EVIDENCE_ROLES.includes(r.role as EvidenceRole)
  );
}
