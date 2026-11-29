import { describe, expect, it } from "vitest";
import {
  buildRedactedIssueExport,
  buildRedactedWardExport,
  type ExportableIssueInput,
} from "@/lib/export/redaction";
import { renderIssueExportHtml, renderWardExportHtml } from "@/lib/export/html";
import { renderRtiDraftText } from "@/lib/export/rti";

describe("G08 RTI & evidence export redaction", () => {
  it("strips all citizen PII, userIds, deviceKeyIds, and escalation contact personal data", () => {
    const issueWithPii: ExportableIssueInput = {
      id: "issue-pii-1",
      category: "POTHOLES",
      status: "CLAIMED_FIXED",
      lat: 12.9575,
      lng: 77.7011,
      address: "Near 100ft Rd, contact rahul.sharma@example.com or +91 98765 43210",
      createdAt: new Date("2026-11-01T08:00:00.000Z"),
      slaDueAt: new Date("2026-11-03T08:00:00.000Z"),
      slaBreached: true,
      contractorName: "Apex Infra Pvt Ltd",
      tenderId: "BBMP/2026/T-402",
      liabilityClauseRef: "DLP-SEC-14",
      warrantyUntil: new Date("2027-11-01T00:00:00.000Z"),
      agency: { name: "BBMP Road Maintenance" },
      segment: { name: "Outer Ring Road", roadClass: "arterial" },
      reports: [
        {
          id: "rep-1",
          userId: "usr_secret_citizen_123",
          role: "REPORT",
          photoUrl: "https://cdn.example.com/public/photo1.jpg",
          photoSha256: "abc123sha256",
          signature: "sig_ecdsa_p256_xyz",
          deviceKeyId: "devkey_secret_999",
          gpsAccuracyM: 8,
          capturedAt: new Date("2026-11-01T08:01:00.000Z"),
          note: "My email is citizen.private@gmail.com and phone 9876543210",
          createdAt: new Date("2026-11-01T08:01:00.000Z"),
        },
      ],
      actions: [
        {
          id: "act-1",
          action: "CONFIRMED",
          actorId: "usr_secret_citizen_123",
          toStatus: "CONFIRMED",
          note: "Confirmed",
          createdAt: new Date("2026-11-01T09:00:00.000Z"),
        },
      ],
      auditTasks: [
        {
          id: "task-1",
          status: "CLOSED",
          votes: [
            {
              id: "vote-1",
              observed: "STILL_BROKEN",
              userId: "usr_auditor_secret_456",
              createdAt: new Date("2026-11-05T10:00:00.000Z"),
            },
          ],
        },
      ],
      escalations: [
        {
          id: "esc-1",
          level: "L2",
          triggeredAt: new Date("2026-11-05T08:00:00.000Z"),
          acknowledgedAt: null,
          contact: { title: "Zonal officer" },
        },
      ],
    };

    const exported = buildRedactedIssueExport(issueWithPii);
    const rti = renderRtiDraftText(exported);
    const html = renderIssueExportHtml(exported, { includeRti: true });
    const serialized = JSON.stringify(exported) + "\n" + rti + "\n" + html;

    // Must not contain any personal identifiers
    expect(serialized).not.toContain("usr_secret_citizen_123");
    expect(serialized).not.toContain("usr_auditor_secret_456");
    expect(serialized).not.toContain("devkey_secret_999");
    expect(serialized).not.toContain("rahul.sharma@example.com");
    expect(serialized).not.toContain("citizen.private@gmail.com");
    expect(serialized).not.toContain("9876543210");
    expect(serialized).not.toContain("98765 43210");

    // Must include required accountability & RTI elements
    expect(exported.evidence[0]?.photoSha256).toBe("abc123sha256");
    expect(exported.evidence[0]?.signatureVerified).toBe(true);
    expect(exported.verificationCounts.stillBrokenCount).toBe(1);
    expect(exported.escalations[0]?.title).toBe("Zonal officer");
    expect(rti).toContain("SECTION 6(1) OF THE RIGHT TO INFORMATION ACT, 2005");
    expect(rti).toContain("BBMP/2026/T-402");
    expect(rti).toContain("Apex Infra Pvt Ltd");
    expect(rti).toContain("DLP-SEC-14");
  });

  it("exports cleanly for an issue with zero evidence, zero votes, and zero escalations", () => {
    const emptyIssue: ExportableIssueInput = {
      id: "issue-empty-1",
      category: "WATERLOGGING",
      status: "OPEN",
      lat: 12.91,
      lng: 77.64,
      createdAt: new Date("2026-11-10T06:00:00.000Z"),
      reports: [],
      actions: [],
      auditTasks: [],
      escalations: [],
    };

    const exported = buildRedactedIssueExport(emptyIssue);
    const html = renderIssueExportHtml(exported);
    const rti = renderRtiDraftText(exported);

    expect(exported.evidence).toEqual([]);
    expect(exported.verificationCounts.totalVotes).toBe(0);
    expect(exported.escalations).toEqual([]);
    expect(html).toContain("No photo evidence items recorded.");
    expect(rti).toContain("issue-empty-1");
  });

  it("builds redacted ward scorecard and breached-issues export", () => {
    const wardExport = buildRedactedWardExport(
      { id: "ward-1", code: "WARD-85", name: "Mahadevapura" },
      [
        {
          id: "iss-1",
          category: "POTHOLES",
          status: "CONFIRMED",
          lat: 12.95,
          lng: 77.7,
          address: "ORR Marathahalli, report by test@example.com",
          slaDueAt: new Date("2026-11-02T00:00:00.000Z"),
          slaBreached: true,
          contractorName: "RoadWorks Ltd",
          tenderId: "T-100",
        },
        {
          id: "iss-2",
          category: "POTHOLES",
          status: "VERIFIED_FIXED",
          lat: 12.96,
          lng: 77.71,
          slaBreached: true,
        },
      ]
    );

    const html = renderWardExportHtml(wardExport);
    expect(wardExport.summary.openSlaBreaches).toBe(1);
    expect(wardExport.breachedIssues).toHaveLength(1);
    expect(html).not.toContain("test@example.com");
    expect(html).toContain("WARD-85");
  });
});
