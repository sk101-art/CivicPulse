import { formatDateTimeIST } from "@/lib/time/ist";

import { EscalationLevel, EvidenceRole, Status } from "@prisma/client";
import { formatPublicEscalationLine } from "@/lib/escalation/policy";

/** Marks the planned-visit sentence in a dispatch note, so the citizen timeline can show it. */
export const PLANNED_VISIT_PREFIX = "Planned visit: ";

export const TIME_NOT_RECORDED = "Time not recorded";

export interface TimelineStepItem {
  title: string;
  timestamp: string;
  subtitle: string;
  status: "completed" | "current" | "pending" | "disputed";
}

export interface AuditLogItem {
  id: string;
  action: string;
  actorName: string;
  note?: string | null;
  createdAt: string;
}

export interface VerificationItem {
  id: string;
  observed: string;
  createdAt: string;
  verifierName?: string;
}

interface BuildInputIssue {
  id: string;
  status: Status | string;
  createdAt: Date | string;
  updatedAt?: Date | string;
  contractorName?: string | null;
  agency?: { name: string } | null;
  assignments?: Array<{
    createdAt: Date | string;
    personnel: { name: string; role?: string };
  }>;
  reports?: Array<{
    id: string;
    userId?: string;
    role: EvidenceRole | string;
    note?: string | null;
    photoSha256?: string | null;
    signature?: string | null;
    gpsAccuracyM?: number | null;
    capturedAt?: Date | string | null;
    createdAt: Date | string;
  }>;
  actions?: Array<{
    id: string;
    action: string;
    actorId: string;
    toStatus?: string | null;
    note?: string | null;
    createdAt: Date | string;
  }>;
  verifications?: Array<{
    id: string;
    observed?: string;
    verdict?: string;
    createdAt: Date | string;
  }>;
  auditTasks?: Array<{
    id: string;
    status: string;
    votes?: Array<{
      id: string;
      observed: string;
      createdAt: Date | string;
    }>;
  }>;
  escalations?: Array<{
    id: string;
    level: EscalationLevel | string;
    triggeredAt: Date | string;
    acknowledgedAt?: Date | string | null;
    contact?: { title?: string | null } | null;
  }>;
}

export function buildIssueTimelineAndDetails(
  issue: BuildInputIssue,
  reporterName: string
) {
  const reports = issue.reports || [];
  const primaryReport =
    reports.find((r) => r.role === EvidenceRole.REPORT) ?? reports[0] ?? null;
  const claimReport =
    reports.find((r) => r.role === EvidenceRole.CLAIM_FIX) ?? null;
  const actions = issue.actions || [];
  const assignment = issue.assignments?.[0] ?? null;

  const findAction = (names: string[], targetStatus?: string) =>
    actions.find(
      (a) =>
        names.includes(a.action) ||
        (a.action === "DESK_STATUS_CHANGE" && targetStatus && a.toStatus === targetStatus)
    );

  // The assignment a citizen sees is the most recent dispatch, not the first one, and a desk
  // CONFIRM is not an assignment (it only says the report is real). Older data where CONFIRM
  // itself moved the issue to ASSIGNED is still honoured as a last resort.
  const latestAction = (names: string[], targetStatus?: string) => {
    for (let i = actions.length - 1; i >= 0; i--) {
      const a = actions[i];
      if (names.includes(a.action) || (a.action === "DESK_STATUS_CHANGE" && targetStatus && a.toStatus === targetStatus)) return a;
    }
    return undefined;
  };
  const assignAction =
    latestAction(["ASSIGN_PERSONNEL", "ASSIGN_AGENCY", "REASSIGN_AGENCY"], "ASSIGNED") ??
    actions.find((a) => a.action === "CONFIRM" && a.toStatus === "ASSIGNED");
  const plannedVisit = (() => {
    const note = assignAction?.action === "ASSIGN_PERSONNEL" ? assignAction.note : null;
    const at = note ? note.indexOf(PLANNED_VISIT_PREFIX) : -1;
    return at >= 0 && note ? note.slice(at).replace(/\s*\(estimate[^)]*\)\.?$/, "").trim() : null;
  })();
  const crewArrivedAction = latestAction(["CREW_ARRIVED"]);
  const startWorkAction = findAction(["START_WORK"], "IN_PROGRESS");
  const claimAction = findAction(["CLAIM_FIX"], "CLAIMED_FIXED");
  const verifyAction = findAction(["VERIFY_FIX", "AUDIT_VERIFIED"], "VERIFIED_FIXED");
  const disputeAction = findAction(
    ["DISPUTE", "AUDIT_DISPUTED", "REOPEN", "REOPEN_IN_WARRANTY"],
    "DISPUTED"
  );
  const rejectAction = findAction(["REJECT"], "REJECTED");

  const reportedTime = formatDateTimeIST(
    primaryReport?.capturedAt || issue.createdAt
  );

  const isAssignedOrBeyond =
    issue.status !== "OPEN" || Boolean(issue.agency) || Boolean(assignment) || Boolean(assignAction);

  // Stage times come only from recorded events. issue.updatedAt is not an event time: it changes
  // whenever any field is rewritten (for example the hourly priority recompute).
  const assignTime = assignAction
    ? formatDateTimeIST(assignAction.createdAt)
    : assignment
      ? formatDateTimeIST(assignment.createdAt)
      : isAssignedOrBeyond
        ? TIME_NOT_RECORDED
        : "Pending";

  const assignedTarget =
    issue.agency?.name ||
    (assignment?.personnel
      ? `${assignment.personnel.name}${assignment.personnel.role ? ` (${assignment.personnel.role})` : ""}`
      : "Municipal Operations Desk");

  const isClaimedOrBeyond =
    issue.status === "CLAIMED_FIXED" ||
    issue.status === "VERIFIED_FIXED" ||
    issue.status === "DISPUTED" ||
    Boolean(claimAction) ||
    Boolean(claimReport);

  const isInProgress = issue.status === "IN_PROGRESS";

  const claimTime = claimAction?.createdAt || claimReport?.createdAt;
  const repairTime = isClaimedOrBeyond
    ? claimTime
      ? formatDateTimeIST(claimTime)
      : TIME_NOT_RECORDED
    : isInProgress
      ? startWorkAction
        ? formatDateTimeIST(startWorkAction.createdAt)
        : "In progress"
      : "Pending";

  const repairStepStatus: TimelineStepItem["status"] = isClaimedOrBeyond
    ? "completed"
    : isInProgress
      ? "current"
      : "pending";

  const repairTitle = isClaimedOrBeyond
    ? "Repair Claimed"
    : isInProgress
      ? "Repair In Progress"
      : "Field Repair";

  const repairSubtitle = isClaimedOrBeyond
    ? issue.contractorName
      ? `Contractor: ${issue.contractorName}`
      : "Repair claimed with signed on-site photo"
    : isInProgress
      ? startWorkAction
        ? `Work started ${formatDateTimeIST(startWorkAction.createdAt)}${crewArrivedAction ? ` · Crew arrived ${formatDateTimeIST(crewArrivedAction.createdAt)}` : ""}`
        : "Field team work underway"
      : crewArrivedAction
        ? `Crew arrived ${formatDateTimeIST(crewArrivedAction.createdAt)}`
        : "Awaiting field dispatch & repair photo";

  let verificationStep: TimelineStepItem;
  if (issue.status === "VERIFIED_FIXED") {
    verificationStep = {
      title: "Verified Fixed",
      timestamp: verifyAction ? formatDateTimeIST(verifyAction.createdAt) : TIME_NOT_RECORDED,
      subtitle: "Repair independently verified by citizen audit",
      status: "completed",
    };
  } else if (issue.status === "DISPUTED") {
    verificationStep = {
      title: "Repair Disputed",
      timestamp: disputeAction ? formatDateTimeIST(disputeAction.createdAt) : TIME_NOT_RECORDED,
      subtitle: "Community ground-truth audit disputed claimed repair",
      status: "disputed",
    };
  } else if (issue.status === "REJECTED") {
    verificationStep = {
      title: "Issue Rejected",
      timestamp: rejectAction ? formatDateTimeIST(rejectAction.createdAt) : TIME_NOT_RECORDED,
      subtitle: rejectAction?.note || "Closed by municipal operations desk",
      status: "disputed",
    };
  } else if (issue.status === "CLAIMED_FIXED") {
    verificationStep = {
      title: "Awaiting Verification",
      timestamp: "In progress",
      subtitle: "Awaiting independent citizen ground-truth confirmation",
      status: "current",
    };
  } else {
    verificationStep = {
      title: "Independent Verification",
      timestamp: "Pending",
      subtitle: "Blind citizen audit begins after repair is claimed",
      status: "pending",
    };
  }

  const timelineSteps: TimelineStepItem[] = [
    {
      title: "Reported",
      timestamp: reportedTime,
      subtitle: `Citizen: ${reporterName} (Digitally signed ECDSA P-256)`,
      status: "completed",
    },
    {
      title: "Assigned to Agency",
      timestamp: assignTime,
      subtitle: isAssignedOrBeyond
        ? `Assigned to: ${assignedTarget}${plannedVisit ? ` · ${plannedVisit} (estimate)` : ""}`
        : "Awaiting agency or personnel assignment",
      status: isAssignedOrBeyond ? "completed" : "current",
    },
    {
      title: repairTitle,
      timestamp: repairTime,
      subtitle: repairSubtitle,
      status: repairStepStatus,
    },
    ...(issue.escalations ?? []).map((esc) => ({
      title: formatPublicEscalationLine({
        level: esc.level as EscalationLevel,
        title: esc.contact?.title ?? null,
        triggeredAt: esc.triggeredAt,
      }),
      timestamp: formatDateTimeIST(esc.triggeredAt),
      subtitle: esc.acknowledgedAt
        ? "Acknowledged by operations desk"
        : "SLA escalation triggered",
      status: "completed" as const,
    })),
    verificationStep,
  ];

  // Citizens act through their own evidence submissions; everyone else here is desk staff.
  const citizenIds = new Set(
    reports
      .filter((r) => r.userId && ["REPORT", "CONFIRM", "VERIFY"].includes(String(r.role)))
      .map((r) => r.userId as string)
  );
  const auditLogs: AuditLogItem[] = actions.map((a) => ({
    id: a.id,
    action: a.action,
    actorName:
      a.actorId === "system" ? "System" : citizenIds.has(a.actorId) ? "Citizen" : "Municipal Desk",
    note: a.note,
    createdAt: formatDateTimeIST(a.createdAt),
  }));

  const auditVotes = (issue.auditTasks || []).flatMap((t) => t.votes || []);
  const legacyVerifications = issue.verifications || [];
  const verifications: VerificationItem[] = [
    ...auditVotes.map((v) => ({
      id: v.id,
      observed: v.observed,
      createdAt: formatDateTimeIST(v.createdAt),
      verifierName: "Independent Citizen Auditor",
    })),
    ...legacyVerifications.map((v) => ({
      id: v.id,
      observed: v.observed || v.verdict || "VERIFIED",
      createdAt: formatDateTimeIST(v.createdAt),
      verifierName: "Community Verifier",
    })),
  ];

  return {
    timelineSteps,
    auditLogs,
    verifications,
    notes: primaryReport?.note?.trim() || null,
    photoSha256: primaryReport?.photoSha256 || null,
    signature: primaryReport?.signature || null,
    gpsAccuracyM: primaryReport?.gpsAccuracyM ?? null,
    reportedAtFormatted: reportedTime,
  };
}
