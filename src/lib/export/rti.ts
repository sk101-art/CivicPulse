import type { RedactedIssueExport } from "./redaction";

/**
 * Fixed RTI Act 2005 Section 6(1) draft template (no LLM).
 * Contains only redacted public/official metadata — never citizen PII.
 */
export function renderRtiDraftText(issue: RedactedIssueExport): string {
  const agency = issue.agencyName || "Concerned Municipal Engineering Division (BBMP)";
  const segmentDesc = issue.segmentName
    ? `${issue.segmentName} (${issue.location})`
    : issue.location;

  return [
    "APPLICATION UNDER SECTION 6(1) OF THE RIGHT TO INFORMATION ACT, 2005",
    "",
    "To,",
    "The Public Information Officer (PIO),",
    `${agency}`,
    "",
    `Subject: Request for Work Order, Measurement Book, and Completion Records for ${issue.category.replace(/_/g, " ")} at ${segmentDesc} (CivicPulse Ref: ${issue.issueId})`,
    "",
    "Sir / Madam,",
    "",
    `Under Section 6(1) of the Right to Information Act, 2005, I request certified copies / inspection of the following official records pertaining to the road/civic work at ${segmentDesc}:`,
    "",
    `1. Copy of the sanctioned Work Order / Tender document${issue.tenderId ? ` (Tender Ref: ${issue.tenderId})` : ""} and Contractor details${issue.contractorName ? ` (Contractor: ${issue.contractorName})` : ""}.`,
    "2. Certified copies of the Measurement Book (MB) entries, material quantity bills, and pre/post-repair quality inspection reports for the claimed work.",
    `3. Copy of the Completion Certificate and applicable Defect Liability / Warranty clause${issue.liabilityClauseRef ? ` (Clause Ref: ${issue.liabilityClauseRef})` : ""}${issue.warrantyUntil ? ` valid until ${issue.warrantyUntil}` : ""}.`,
    "4. Action taken and escalation records following SLA breach, if any.",
    "",
    "Attached Evidence Summary (Redacted Public Ledger):",
    `- Issue ID: ${issue.issueId}`,
    `- Category: ${issue.category} | Current Status: ${issue.status}`,
    `- Reported On: ${issue.createdAt} | SLA Breached: ${issue.slaBreached ? "Yes" : "No"}`,
    `- Evidence Items Recorded: ${issue.evidence.length}`,
    `- Citizen Audit Votes: ${issue.verificationCounts.totalVotes} (Fixed: ${issue.verificationCounts.fixedCount}, Still Broken: ${issue.verificationCounts.stillBrokenCount}, Partial: ${issue.verificationCounts.partialCount})`,
    "",
    "I am an Indian citizen and am enclosing/remitting the prescribed application fee as applicable.",
    "",
    "Applicant Name: [Applicant Name]",
    "Postal / Email Address for Reply: [Applicant Contact]",
    `Date: ${issue.exportedAt}`,
  ].join("\n");
}
