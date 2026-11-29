import { describe, it, expect } from "vitest";
import { EvidenceRole, Status } from "@prisma/client";
import { buildIssueTimelineAndDetails, TIME_NOT_RECORDED } from "@/lib/issues/timeline";
import { formatDateTimeIST } from "@/lib/time/ist";

describe("Issue timeline uses only recorded event times", () => {
  const created = new Date("2026-10-31T04:52:00.000Z");
  // updatedAt is rewritten by background jobs; it must never appear as a stage time.
  const unrelatedRewrite = new Date("2026-11-29T06:15:00.000Z");

  it("shows 'Time not recorded' instead of the last record rewrite when a stage event is missing", () => {
    const details = buildIssueTimelineAndDetails(
      {
        id: "iss-1",
        status: Status.VERIFIED_FIXED,
        createdAt: created,
        updatedAt: unrelatedRewrite,
        reports: [{ id: "r1", userId: "citizen-1", role: EvidenceRole.REPORT, capturedAt: created, createdAt: created }],
        actions: [],
      },
      "Reporter"
    );
    const stamps = details.timelineSteps.map((s) => s.timestamp);
    expect(stamps).not.toContain(formatDateTimeIST(unrelatedRewrite));
    expect(details.timelineSteps[1].timestamp).toBe(TIME_NOT_RECORDED);
    expect(details.timelineSteps[3].timestamp).toBe(TIME_NOT_RECORDED);
  });

  it("uses the recorded action time when the event exists", () => {
    const verifiedAt = new Date("2026-11-20T10:00:00.000Z");
    const details = buildIssueTimelineAndDetails(
      {
        id: "iss-2",
        status: Status.VERIFIED_FIXED,
        createdAt: created,
        updatedAt: unrelatedRewrite,
        reports: [],
        actions: [{ id: "a1", action: "VERIFY_FIX", actorId: "system", createdAt: verifiedAt }],
      },
      "Reporter"
    );
    expect(details.timelineSteps[3].timestamp).toBe(formatDateTimeIST(verifiedAt));
  });

  it("attributes citizen-submitted entries to the citizen, not the municipal desk", () => {
    const details = buildIssueTimelineAndDetails(
      {
        id: "iss-3",
        status: Status.OPEN,
        createdAt: created,
        reports: [
          { id: "r1", userId: "citizen-1", role: EvidenceRole.REPORT, createdAt: created },
          { id: "r2", userId: "citizen-2", role: EvidenceRole.CONFIRM, createdAt: created },
        ],
        actions: [
          { id: "a1", action: "CREATED", actorId: "citizen-1", createdAt: created },
          { id: "a2", action: "DUPLICATE_MERGED", actorId: "citizen-2", createdAt: created },
          { id: "a3", action: "CONFIRM", actorId: "desk-a", createdAt: created },
          { id: "a4", action: "SYSTEM_SLA", actorId: "system", createdAt: created },
        ],
      },
      "Reporter"
    );
    expect(details.auditLogs.map((l) => l.actorName)).toEqual(["Citizen", "Citizen", "Municipal Desk", "System"]);
  });

  it("shows the citizen the latest crew dispatch and its planned visit, not the desk confirmation", () => {
    const confirmedAt = new Date("2026-11-29T04:00:00.000Z");
    const firstDispatch = new Date("2026-11-29T05:00:00.000Z");
    const redispatch = new Date("2026-11-29T07:30:00.000Z");
    const details = buildIssueTimelineAndDetails(
      {
        id: "iss-4",
        status: Status.ASSIGNED,
        createdAt: created,
        reports: [{ id: "r1", userId: "citizen-1", role: EvidenceRole.REPORT, createdAt: created }],
        actions: [
          { id: "a1", action: "CONFIRM", actorId: "desk-a", toStatus: "CONFIRMED", createdAt: confirmedAt },
          { id: "a2", action: "ASSIGN_PERSONNEL", actorId: "desk-a", toStatus: "ASSIGNED", createdAt: firstDispatch,
            note: "Assigned to Ravi (Drainage Technician) on a planned field route." },
          { id: "a3", action: "ASSIGN_PERSONNEL", actorId: "desk-a", toStatus: "ASSIGNED", createdAt: redispatch,
            note: "Assigned to Arjun Patel (Drainage Technician) on a planned field route. Planned visit: around 02:40 pm, 29 Nov 2026 (estimate; can shift with traffic and earlier jobs)." },
        ],
      },
      "Reporter"
    );
    expect(details.timelineSteps[1].timestamp).toBe(formatDateTimeIST(redispatch));
    expect(details.timelineSteps[1].subtitle).toContain("Planned visit: around 02:40 pm, 29 Nov 2026 (estimate)");
  });
});
