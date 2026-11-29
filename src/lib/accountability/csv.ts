export interface ScorecardRow {
  groupType: "AGENCY" | "CONTRACTOR";
  name: string;
  claimedFixes: number;
  verifiedCount: number;
  disputedCount: number;
  reopenedCount: number;
  disputedSharePct: number | null;
  warrantyReopenRatePct: number | null;
  medianDaysToVerified: number | null;
  openSlaBreaches: number;
}

function csvCell(val: string | number | null): string {
  if (val === null) return "not enough data";
  const str = String(val);
  if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export function scorecardToCsv(rows: ScorecardRow[]): string {
  const header = [
    "Group",
    "Name",
    "Claimed Fixes",
    "Verified",
    "Disputed",
    "Reopened in Warranty",
    "Disputed Share %",
    "Warranty Reopen Rate %",
    "Median Days to Verified",
    "Open SLA Breaches",
  ].join(",");

  const lines = rows.map((r) =>
    [
      r.groupType,
      r.name,
      r.claimedFixes,
      r.verifiedCount,
      r.disputedCount,
      r.reopenedCount,
      r.disputedSharePct,
      r.warrantyReopenRatePct,
      r.medianDaysToVerified,
      r.openSlaBreaches,
    ]
      .map(csvCell)
      .join(",")
  );

  return [header, ...lines].join("\n");
}
