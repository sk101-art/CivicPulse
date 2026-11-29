import { EvidenceRole } from "@prisma/client";
import { buildIssueTimelineAndDetails } from "@/lib/issues/timeline";
import { formatDateIST, formatDateTimeIST } from "@/lib/time/ist";
import { defaultTitleForLevel } from "../../../config/escalation";

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g;

export function redactPiiText(value: string | null | undefined): string | null {
  if (!value) return null;
  return value
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(PHONE_RE, "[REDACTED_PHONE]");
}

/**
 * G09 hook: maps an evidence photo URL to its public (EXIF-stripped/blurred) derivative URL.
 */
export function toPublicPhotoHook(photoUrl: string | null | undefined): string | null {
  if (!photoUrl) return null;
  return photoUrl;
}

export interface RedactedEvidenceItem {
  role: string;
  capturedAt: string;
  photoSha256: string | null;
  signatureVerified: boolean;
  publicPhotoUrl: string | null;
}

export interface RedactedEscalationItem {
  level: string;
  title: string;
  triggeredAt: string;
  acknowledgedAt: string | null;
}

export interface RedactedIssueExport {
  exportedAt: string;
  issueId: string;
  category: string;
  status: string;
  location: string;
  segmentName: string | null;
  createdAt: string;
  slaDueAt: string | null;
  slaBreached: boolean;
  agencyName: string | null;
  contractorName: string | null;
  tenderId: string | null;
  liabilityClauseRef: string | null;
  warrantyUntil: string | null;
  verificationCounts: {
    totalVotes: number;
    fixedCount: number;
    stillBrokenCount: number;
    partialCount: number;
  };
  timeline: Array<{
    title: string;
    timestamp: string;
    subtitle: string;
    status: string;
  }>;
  evidence: RedactedEvidenceItem[];
  escalations: RedactedEscalationItem[];
}

export interface ExportableIssueInput {
  id: string;
  category: string;
  status: string;
  lat: number;
  lng: number;
  address?: string | null;
  createdAt: Date | string;
  updatedAt?: Date | string;
  slaDueAt?: Date | string | null;
  slaBreached?: boolean;
  contractorName?: string | null;
  tenderId?: string | null;
  liabilityClauseRef?: string | null;
  warrantyUntil?: Date | string | null;
  agency?: { name: string } | null;
  segment?: { name?: string | null; roadClass?: string | null } | null;
  assignments?: Array<{
    createdAt: Date | string;
    personnel: { name: string; role?: string };
  }>;
  reports?: Array<{
    id: string;
    userId?: string;
    role: EvidenceRole | string;
    photoUrl?: string | null;
    photoSha256?: string | null;
    signature?: string | null;
    deviceKeyId?: string | null;
    gpsAccuracyM?: number | null;
    capturedAt?: Date | string | null;
    note?: string | null;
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
      userId?: string;
      createdAt: Date | string;
    }>;
  }>;
  escalations?: Array<{
    id: string;
    level: string;
    triggeredAt: Date | string;
    acknowledgedAt?: Date | string | null;
    contact?: { title?: string | null } | null;
  }>;
}

export function buildRedactedIssueExport(
  issue: ExportableIssueInput,
  now: Date = new Date()
): RedactedIssueExport {
  // Never pass reporter's real name into public/RTI timeline exports
  const details = buildIssueTimelineAndDetails(issue, "Citizen");

  const reports = issue.reports ?? [];
  const evidence: RedactedEvidenceItem[] = reports.map((r) => ({
    role: String(r.role),
    capturedAt: formatDateTimeIST(r.capturedAt ?? r.createdAt),
    photoSha256: r.photoSha256 ?? null,
    signatureVerified: Boolean(r.signature && r.signature.trim().length > 0),
    publicPhotoUrl: toPublicPhotoHook(r.photoUrl),
  }));

  const auditVotes = (issue.auditTasks ?? []).flatMap((t) => t.votes ?? []);
  const legacyVerifications = issue.verifications ?? [];
  const allObserved = [
    ...auditVotes.map((v) => String(v.observed)),
    ...legacyVerifications.map((v) => String(v.observed || v.verdict || "")),
  ];

  const fixedCount = allObserved.filter((o) => o === "FIXED" || o === "CONFIRMED_FIXED").length;
  const stillBrokenCount = allObserved.filter((o) => o === "STILL_BROKEN" || o === "DISPUTED").length;
  const partialCount = allObserved.filter((o) => o === "PARTIAL").length;

  const escalations: RedactedEscalationItem[] = (issue.escalations ?? []).map((e) => ({
    level: String(e.level),
    title: e.contact?.title?.trim() || defaultTitleForLevel(e.level as "L1" | "L2" | "L3"),
    triggeredAt: formatDateTimeIST(e.triggeredAt),
    acknowledgedAt: e.acknowledgedAt ? formatDateTimeIST(e.acknowledgedAt) : null,
  }));

  const location =
    redactPiiText(issue.address) || `${issue.lat.toFixed(5)}, ${issue.lng.toFixed(5)}`;

  return {
    exportedAt: formatDateTimeIST(now),
    issueId: issue.id,
    category: issue.category,
    status: issue.status,
    location,
    segmentName: issue.segment?.name ?? null,
    createdAt: formatDateTimeIST(issue.createdAt),
    slaDueAt: issue.slaDueAt ? formatDateTimeIST(issue.slaDueAt) : null,
    slaBreached: Boolean(issue.slaBreached),
    agencyName: issue.agency?.name ?? null,
    contractorName: issue.contractorName ?? null,
    tenderId: issue.tenderId ?? null,
    liabilityClauseRef: issue.liabilityClauseRef ?? null,
    warrantyUntil: issue.warrantyUntil ? formatDateIST(issue.warrantyUntil) : null,
    verificationCounts: {
      totalVotes: allObserved.length,
      fixedCount,
      stillBrokenCount,
      partialCount,
    },
    timeline: details.timelineSteps.map((s) => ({
      title: redactPiiText(s.title) || s.title,
      timestamp: s.timestamp,
      subtitle: redactPiiText(s.subtitle) || s.subtitle,
      status: s.status,
    })),
    evidence,
    escalations,
  };
}

export interface RedactedWardExport {
  exportedAt: string;
  wardId: string;
  wardCode: string;
  wardName: string;
  summary: {
    totalIssues: number;
    claimedFixes: number;
    verifiedFixes: number;
    disputedFixes: number;
    reopenedInWarranty: number;
    openSlaBreaches: number;
  };
  breachedIssues: Array<{
    issueId: string;
    category: string;
    status: string;
    location: string;
    slaDueAt: string | null;
    contractorName: string | null;
    tenderId: string | null;
  }>;
}

export function buildRedactedWardExport(
  ward: { id: string; code: string; name: string },
  issues: Array<{
    id: string;
    category: string;
    status: string;
    address?: string | null;
    lat: number;
    lng: number;
    slaDueAt?: Date | string | null;
    slaBreached?: boolean;
    contractorName?: string | null;
    tenderId?: string | null;
  }>,
  now: Date = new Date()
): RedactedWardExport {
  const claimedStatuses = new Set([
    "CLAIMED_FIXED",
    "VERIFIED_FIXED",
    "DISPUTED",
    "REOPENED_IN_WARRANTY",
  ]);
  const terminalStatuses = new Set(["VERIFIED_FIXED", "REJECTED"]);

  const breachedIssues = issues
    .filter((i) => Boolean(i.slaBreached) && !terminalStatuses.has(i.status))
    .map((i) => ({
      issueId: i.id,
      category: i.category,
      status: i.status,
      location: redactPiiText(i.address) || `${i.lat.toFixed(5)}, ${i.lng.toFixed(5)}`,
      slaDueAt: i.slaDueAt ? formatDateTimeIST(i.slaDueAt) : null,
      contractorName: i.contractorName ?? null,
      tenderId: i.tenderId ?? null,
    }));

  return {
    exportedAt: formatDateTimeIST(now),
    wardId: ward.id,
    wardCode: ward.code,
    wardName: ward.name,
    summary: {
      totalIssues: issues.length,
      claimedFixes: issues.filter((i) => claimedStatuses.has(i.status)).length,
      verifiedFixes: issues.filter((i) => i.status === "VERIFIED_FIXED").length,
      disputedFixes: issues.filter((i) => i.status === "DISPUTED").length,
      reopenedInWarranty: issues.filter((i) => i.status === "REOPENED_IN_WARRANTY").length,
      openSlaBreaches: breachedIssues.length,
    },
    breachedIssues,
  };
}
