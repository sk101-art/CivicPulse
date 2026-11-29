import { describe, it, expect } from "vitest";
import { EvidenceRole, Status } from "@prisma/client";
import { planReviewGateRepair, wasDeskConfirmed } from "@/lib/issues/reviewGateRepair";
import { canViewIssue, visibleIssueWhere, isDeskConfirmed } from "@/lib/issues/visibility";
import { computePriority } from "@/lib/priority";
import { PRIORITY_CONFIG } from "@/config/priority";

const base = { isSeed: false, slaBreached: false, deteriorationScore: null as number | null };

describe("Review gate: repair of records changed before desk confirmation existed", () => {
  it("returns an in-progress issue that was never confirmed (CP-1086 pattern) to OPEN and clears SLA/deterioration", () => {
    const plan = planReviewGateRepair({
      ...base,
      id: "cp-1086",
      status: Status.IN_PROGRESS,
      slaBreached: true,
      deteriorationScore: 40,
      actions: [
        { action: "CREATED", actorId: "citizen", toStatus: Status.OPEN },
        { action: "AI_RECAPTURE_FLAGGED", actorId: "system", toStatus: null },
        { action: "SYSTEM_SLA", actorId: "system", toStatus: Status.OPEN },
        { action: "ASSIGN_PERSONNEL", actorId: "desk-b", toStatus: Status.ASSIGNED },
        { action: "START_WORK", actorId: "desk-a", toStatus: Status.IN_PROGRESS },
      ],
    });
    expect(plan.steps.map((s) => s.kind)).toEqual(["revert-to-open", "clear-sla-breach", "clear-deterioration"]);
  });

  it("leaves a properly confirmed issue untouched", () => {
    const plan = planReviewGateRepair({
      ...base,
      id: "ok",
      status: Status.IN_PROGRESS,
      slaBreached: true,
      actions: [
        { action: "CONFIRM", actorId: "desk-a", toStatus: Status.CONFIRMED },
        { action: "ASSIGN_PERSONNEL", actorId: "desk-a", toStatus: Status.ASSIGNED },
      ],
    });
    expect(plan.steps).toEqual([]);
  });

  it("only lists claimed/verified issues without a confirmation, never rewrites them", () => {
    const plan = planReviewGateRepair({ ...base, id: "claimed", status: Status.CLAIMED_FIXED, actions: [] });
    expect(plan.steps.map((s) => s.kind)).toEqual(["report-only"]);
  });

  it("skips demo seed issues and counts desk-filed issues as confirmed", () => {
    expect(planReviewGateRepair({ ...base, isSeed: true, id: "seed", status: Status.IN_PROGRESS, actions: [] }).steps).toEqual([]);
    expect(wasDeskConfirmed([{ action: "AUTHORITY_FILED", actorId: "desk-a", toStatus: Status.CONFIRMED }])).toBe(true);
    expect(wasDeskConfirmed([{ action: "SYSTEM_SLA", actorId: "system", toStatus: Status.CONFIRMED }])).toBe(false);
  });
});

describe("Review gate: visibility", () => {
  const openIssue = { status: Status.OPEN, reports: [{ userId: "reporter", role: EvidenceRole.REPORT }] };

  it("hides unconfirmed and rejected reports from the public and other citizens", () => {
    expect(canViewIssue(null, openIssue)).toBe(false);
    expect(canViewIssue({ id: "someone-else", role: "CITIZEN" }, openIssue)).toBe(false);
    expect(canViewIssue(null, { status: Status.REJECTED, reports: [] })).toBe(false);
  });

  it("shows them to their own reporter and to desk staff", () => {
    expect(canViewIssue({ id: "reporter", role: "CITIZEN" }, openIssue)).toBe(true);
    expect(canViewIssue({ id: "desk-a", role: "AUTHORITY" }, openIssue)).toBe(true);
  });

  it("shows confirmed issues and everything after confirmation to everyone", () => {
    for (const status of [Status.CONFIRMED, Status.ASSIGNED, Status.IN_PROGRESS, Status.CLAIMED_FIXED, Status.VERIFIED_FIXED]) {
      expect(canViewIssue(null, { status, reports: [] })).toBe(true);
      expect(isDeskConfirmed(status)).toBe(true);
    }
  });

  it("builds matching database filters", () => {
    expect(visibleIssueWhere({ role: "AUTHORITY" })).toEqual({});
    const pub = visibleIssueWhere(null) as { status: { in: Status[] } };
    expect(pub.status.in).not.toContain(Status.OPEN);
    expect(pub.status.in).not.toContain(Status.REJECTED);
    expect(JSON.stringify(visibleIssueWhere({ id: "u1", role: "CITIZEN" }))).toContain('"userId":"u1"');
  });
});

describe("Review gate: priority", () => {
  it("does not apply the overdue minimum to a report awaiting confirmation", () => {
    const inputs = { category: "DRAINAGE", ageHours: 24 * 29, slaHours: 72, evidenceCount: 1 } as const;
    const awaiting = computePriority({ ...inputs, deskConfirmed: false }, PRIORITY_CONFIG);
    const confirmed = computePriority({ ...inputs, deskConfirmed: true }, PRIORITY_CONFIG);
    expect(awaiting.breakdown.awaitingConfirmation).toBe(true);
    expect(awaiting.breakdown.isFloorApplied).toBe(false);
    expect(confirmed.pi).toBeGreaterThanOrEqual(PRIORITY_CONFIG.ageFloorMinPi);
    expect(awaiting.pi).toBeLessThanOrEqual(confirmed.pi);
  });
});
