import type { RedactedIssueExport, RedactedWardExport } from "./redaction";
import { renderRtiDraftText } from "./rti";

function esc(value: string | null | undefined): string {
  return String(value ?? "—")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderIssueExportHtml(
  issue: RedactedIssueExport,
  options: { includeRti?: boolean } = {}
): string {
  const includeRti = options.includeRti ?? true;
  const rtiText = includeRti ? renderRtiDraftText(issue) : null;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>CivicPulse Evidence Export · ${esc(issue.issueId)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #1f2937; max-width: 900px; margin: 24px auto; padding: 0 16px; line-height: 1.5; }
    h1, h2 { color: #111827; margin-top: 24px; }
    .meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 16px; background: #f9fafb; border: 1px solid #e5e7eb; padding: 12px 16px; border-radius: 8px; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
    th, td { border: 1px solid #e5e7eb; padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; font-weight: 600; }
    pre { white-space: pre-wrap; background: #f9fafb; border: 1px solid #e5e7eb; padding: 14px; border-radius: 8px; font-size: 13px; }
    .actions { margin-bottom: 16px; }
    .btn { padding: 8px 14px; background: #1f2937; color: #fff; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; }
    @media print { .actions { display: none; } body { margin: 0; } }
  </style>
</head>
<body>
  <div class="actions">
    <button class="btn" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <h1>CivicPulse Public Evidence Bundle</h1>
  <div class="meta">
    <div><strong>Issue ID:</strong> ${esc(issue.issueId)}</div>
    <div><strong>Exported At:</strong> ${esc(issue.exportedAt)}</div>
    <div><strong>Category:</strong> ${esc(issue.category)}</div>
    <div><strong>Status:</strong> ${esc(issue.status)}</div>
    <div><strong>Location:</strong> ${esc(issue.location)}</div>
    <div><strong>Agency:</strong> ${esc(issue.agencyName)}</div>
    <div><strong>SLA Due:</strong> ${esc(issue.slaDueAt)} (${issue.slaBreached ? "Breached" : "On Time"})</div>
    <div><strong>Contractor / Tender:</strong> ${esc(issue.contractorName)} / ${esc(issue.tenderId)}</div>
    <div><strong>Warranty Until:</strong> ${esc(issue.warrantyUntil)}</div>
    <div><strong>Liability Clause:</strong> ${esc(issue.liabilityClauseRef)}</div>
  </div>

  <h2>Timeline</h2>
  <table>
    <thead><tr><th>Step</th><th>Time (IST)</th><th>Details</th></tr></thead>
    <tbody>
      ${issue.timeline.map((t) => `<tr><td>${esc(t.title)}</td><td>${esc(t.timestamp)}</td><td>${esc(t.subtitle)}</td></tr>`).join("")}
    </tbody>
  </table>

  <h2>Evidence Hashes &amp; Signatures (${issue.evidence.length})</h2>
  ${
    issue.evidence.length === 0
      ? "<p>No photo evidence items recorded.</p>"
      : `<table>
          <thead><tr><th>Role</th><th>Captured At</th><th>SHA-256</th><th>Signature</th><th>Public Photo</th></tr></thead>
          <tbody>
            ${issue.evidence
              .map(
                (e) =>
                  `<tr><td>${esc(e.role)}</td><td>${esc(e.capturedAt)}</td><td><code>${esc(e.photoSha256)}</code></td><td>${e.signatureVerified ? "Verified" : "Unverified"}</td><td>${e.publicPhotoUrl ? `<a href="${esc(e.publicPhotoUrl)}">View</a>` : "—"}</td></tr>`
              )
              .join("")}
          </tbody>
        </table>`
  }

  <h2>Independent Verification Votes</h2>
  <p>Total: ${issue.verificationCounts.totalVotes} · Fixed: ${issue.verificationCounts.fixedCount} · Still Broken: ${issue.verificationCounts.stillBrokenCount} · Partial: ${issue.verificationCounts.partialCount}</p>

  <h2>Escalation History</h2>
  ${
    issue.escalations.length === 0
      ? "<p>No escalations recorded.</p>"
      : `<table>
          <thead><tr><th>Level</th><th>Role Title</th><th>Triggered At</th><th>Acknowledged At</th></tr></thead>
          <tbody>
            ${issue.escalations
              .map(
                (e) =>
                  `<tr><td>${esc(e.level)}</td><td>${esc(e.title)}</td><td>${esc(e.triggeredAt)}</td><td>${esc(e.acknowledgedAt)}</td></tr>`
              )
              .join("")}
          </tbody>
        </table>`
  }

  ${rtiText ? `<h2>RTI Section 6(1) Draft</h2><pre>${esc(rtiText)}</pre>` : ""}
</body>
</html>`;
}

export function renderWardExportHtml(ward: RedactedWardExport): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>CivicPulse Ward Export · ${esc(ward.wardCode)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #1f2937; max-width: 960px; margin: 24px auto; padding: 0 16px; line-height: 1.5; }
    .meta { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 16px; background: #f9fafb; border: 1px solid #e5e7eb; padding: 12px 16px; border-radius: 8px; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
    th, td { border: 1px solid #e5e7eb; padding: 8px 10px; text-align: left; }
    th { background: #f3f4f6; }
    @media print { .actions { display: none; } }
  </style>
</head>
<body>
  <div class="actions">
    <button onclick="window.print()">Print / Save as PDF</button>
  </div>
  <h1>Ward Accountability Export · ${esc(ward.wardCode)} (${esc(ward.wardName)})</h1>
  <p>Exported At: ${esc(ward.exportedAt)}</p>
  <div class="meta">
    <div><strong>Total Confirmed Issues:</strong> ${ward.summary.totalIssues}</div>
    <div><strong>Claimed Fixes:</strong> ${ward.summary.claimedFixes}</div>
    <div><strong>Verified Fixes:</strong> ${ward.summary.verifiedFixes}</div>
    <div><strong>Disputed Fixes:</strong> ${ward.summary.disputedFixes}</div>
    <div><strong>Reopened in Warranty:</strong> ${ward.summary.reopenedInWarranty}</div>
    <div><strong>Open SLA Breaches:</strong> ${ward.summary.openSlaBreaches}</div>
  </div>
  <h2>Open SLA Breached Issues (${ward.breachedIssues.length})</h2>
  ${
    ward.breachedIssues.length === 0
      ? "<p>No open SLA breaches in this ward.</p>"
      : `<table>
          <thead><tr><th>Issue ID</th><th>Category</th><th>Status</th><th>Location</th><th>SLA Due</th><th>Contractor</th><th>Tender</th></tr></thead>
          <tbody>
            ${ward.breachedIssues
              .map(
                (i) =>
                  `<tr><td>${esc(i.issueId)}</td><td>${esc(i.category)}</td><td>${esc(i.status)}</td><td>${esc(i.location)}</td><td>${esc(i.slaDueAt)}</td><td>${esc(i.contractorName)}</td><td>${esc(i.tenderId)}</td></tr>`
              )
              .join("")}
          </tbody>
        </table>`
  }
</body>
</html>`;
}
