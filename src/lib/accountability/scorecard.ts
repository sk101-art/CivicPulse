import { Status } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { scorecardToCsv, type ScorecardRow } from "./csv";

export { scorecardToCsv, type ScorecardRow };

export const MIN_RATE_SAMPLE_SIZE = 5;

export interface ScorecardIssueInput {
  id: string;
  status: Status | string;
  isSeed: boolean;
  slaBreached: boolean;
  createdAt: Date | string;
  repairClaimedAt: Date | string | null;
  verifiedAt?: Date | string | null;
  contractorName: string | null;
  agency?: { id: string; code: string; name: string } | null;
}

const CLAIMED_OR_BEYOND = new Set<string>([
  Status.CLAIMED_FIXED,
  Status.VERIFIED_FIXED,
  Status.DISPUTED,
  Status.REOPENED_IN_WARRANTY,
]);

const TERMINAL_STATUSES = new Set<string>([Status.VERIFIED_FIXED, Status.REJECTED]);

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return Number(sorted[mid].toFixed(1));
  return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
}

export function computeScorecardRows(
  issues: ScorecardIssueInput[],
  options: { groupType: "AGENCY" | "CONTRACTOR"; includeSeed: boolean }
): ScorecardRow[] {
  const filtered = options.includeSeed ? issues : issues.filter((i) => !i.isSeed);
  const buckets = new Map<string, ScorecardIssueInput[]>();

  for (const issue of filtered) {
    const key =
      options.groupType === "AGENCY"
        ? issue.agency?.name || issue.agency?.code || null
        : issue.contractorName?.trim() || null;
    if (!key) continue;
    const list = buckets.get(key) ?? [];
    list.push(issue);
    buckets.set(key, list);
  }

  const rows: ScorecardRow[] = [];

  for (const [name, list] of buckets.entries()) {
    let claimedFixes = 0;
    let verifiedCount = 0;
    let disputedCount = 0;
    let reopenedCount = 0;
    let openSlaBreaches = 0;
    const daysToVerified: number[] = [];

    for (const issue of list) {
      const isClaimed =
        Boolean(issue.repairClaimedAt) || CLAIMED_OR_BEYOND.has(String(issue.status));
      if (isClaimed) claimedFixes += 1;

      if (issue.status === Status.VERIFIED_FIXED) {
        verifiedCount += 1;
        if (issue.verifiedAt) {
          const startMs = new Date(issue.createdAt).getTime();
          const endMs = new Date(issue.verifiedAt).getTime();
          if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
            daysToVerified.push((endMs - startMs) / (24 * 3600 * 1000));
          }
        }
      } else if (issue.status === Status.DISPUTED) {
        disputedCount += 1;
      } else if (issue.status === Status.REOPENED_IN_WARRANTY) {
        reopenedCount += 1;
      }

      if (issue.slaBreached && !TERMINAL_STATUSES.has(String(issue.status))) {
        openSlaBreaches += 1;
      }
    }

    const decidedCount = verifiedCount + disputedCount + reopenedCount;
    const disputedSharePct =
      decidedCount >= MIN_RATE_SAMPLE_SIZE
        ? Number((((disputedCount + reopenedCount) / decidedCount) * 100).toFixed(1))
        : null;

    const warrantyReopenRatePct =
      claimedFixes >= MIN_RATE_SAMPLE_SIZE
        ? Number(((reopenedCount / claimedFixes) * 100).toFixed(1))
        : null;

    const medianDaysToVerified =
      daysToVerified.length >= MIN_RATE_SAMPLE_SIZE ? median(daysToVerified) : null;

    rows.push({
      groupType: options.groupType,
      name,
      claimedFixes,
      verifiedCount,
      disputedCount,
      reopenedCount,
      disputedSharePct,
      warrantyReopenRatePct,
      medianDaysToVerified,
      openSlaBreaches,
    });
  }

  return rows.sort((a, b) => b.claimedFixes - a.claimedFixes || a.name.localeCompare(b.name));
}

export async function loadAccountabilityScorecards(options: {
  periodDays?: number;
  includeSeed?: boolean;
}) {
  const periodDays = options.periodDays ?? 90;
  const includeSeed = options.includeSeed ?? false;
  const since = new Date(Date.now() - periodDays * 24 * 3600 * 1000);

  const rawIssues = await prisma.issue.findMany({
    where: {
      ...(includeSeed ? {} : { isSeed: false }),
      createdAt: { gte: since },
    },
    select: {
      id: true,
      status: true,
      isSeed: true,
      slaBreached: true,
      createdAt: true,
      repairClaimedAt: true,
      contractorName: true,
      agency: { select: { id: true, code: true, name: true } },
      actions: {
        where: { action: { in: ["VERIFY_FIX", "AUDIT_VERIFIED"] } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { createdAt: true },
      },
    },
  });

  const mapped: ScorecardIssueInput[] = rawIssues.map((i) => ({
    id: i.id,
    status: i.status,
    isSeed: i.isSeed,
    slaBreached: i.slaBreached,
    createdAt: i.createdAt,
    repairClaimedAt: i.repairClaimedAt,
    verifiedAt: i.actions[0]?.createdAt ?? null,
    contractorName: i.contractorName,
    agency: i.agency,
  }));

  const agencies = computeScorecardRows(mapped, { groupType: "AGENCY", includeSeed });
  const contractors = computeScorecardRows(mapped, { groupType: "CONTRACTOR", includeSeed });

  return { agencies, contractors, periodDays, includeSeed };
}
