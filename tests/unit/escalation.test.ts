import { describe, expect, it } from "vitest";
import { EscalationLevel, Status } from "@prisma/client";
import {
  evaluateNextEscalation,
  formatPublicEscalationLine,
} from "@/lib/escalation/policy";
import { buildIssueTimelineAndDetails } from "@/lib/issues/timeline";
import { DAY_MS, HOUR_MS } from "../../config/escalation";

describe("G06 escalation policy (simulated clock)", () => {
  const t0 = new Date("2026-11-01T00:00:00.000Z");

  it("triggers L1 at SLA breach, L2 after 48h without progress, and L3 after 7d without progress", () => {
    const issue = {
      status: Status.CONFIRMED,
      slaDueAt: t0,
      slaBreached: true,
    };

    // Before breach (slaBreached false and now < slaDueAt)
    expect(
      evaluateNextEscalation({
        issue: { status: Status.CONFIRMED, slaDueAt: new Date(t0.getTime() + HOUR_MS), slaBreached: false },
        escalations: [],
        actions: [],
        now: t0,
      })
    ).toBeNull();

    // At breach -> L1
    expect(
      evaluateNextEscalation({ issue, escalations: [], actions: [], now: t0 })
    ).toBe(EscalationLevel.L1);

    const escL1 = [{ level: EscalationLevel.L1, triggeredAt: t0, acknowledgedAt: null }];

    // 47h after L1 -> not due yet
    expect(
      evaluateNextEscalation({
        issue,
        escalations: escL1,
        actions: [],
        now: new Date(t0.getTime() + 47 * HOUR_MS),
      })
    ).toBeNull();

    // 48h after L1 with no progress -> L2
    const tL2 = new Date(t0.getTime() + 48 * HOUR_MS);
    expect(
      evaluateNextEscalation({ issue, escalations: escL1, actions: [], now: tL2 })
    ).toBe(EscalationLevel.L2);

    const escL2 = [
      ...escL1,
      { level: EscalationLevel.L2, triggeredAt: tL2, acknowledgedAt: null },
    ];

    // 6d after L2 -> not due yet
    expect(
      evaluateNextEscalation({
        issue,
        escalations: escL2,
        actions: [],
        now: new Date(tL2.getTime() + 6 * DAY_MS),
      })
    ).toBeNull();

    // 7d after L2 -> L3
    expect(
      evaluateNextEscalation({
        issue,
        escalations: escL2,
        actions: [],
        now: new Date(tL2.getTime() + 7 * DAY_MS),
      })
    ).toBe(EscalationLevel.L3);

    // No further level after L3
    expect(
      evaluateNextEscalation({
        issue,
        escalations: [
          ...escL2,
          {
            level: EscalationLevel.L3,
            triggeredAt: new Date(tL2.getTime() + 7 * DAY_MS),
            acknowledgedAt: null,
          },
        ],
        actions: [],
        now: new Date(tL2.getTime() + 20 * DAY_MS),
      })
    ).toBeNull();
  });

  it("resets the escalation chain when progress (status change or CREW_ARRIVED) occurs", () => {
    const issue = {
      status: Status.IN_PROGRESS,
      slaDueAt: t0,
      slaBreached: true,
    };
    const escL1 = [{ level: EscalationLevel.L1, triggeredAt: t0, acknowledgedAt: null }];
    const crewArrivedAt = new Date(t0.getTime() + 24 * HOUR_MS);
    const actions = [
      { action: "CREW_ARRIVED", fromStatus: Status.ASSIGNED, toStatus: Status.ASSIGNED, createdAt: crewArrivedAt },
    ];

    // At 48h after L1 (only 24h after crew arrival): L2 must NOT trigger because progress reset it
    expect(
      evaluateNextEscalation({
        issue,
        escalations: escL1,
        actions,
        now: new Date(t0.getTime() + 48 * HOUR_MS),
      })
    ).toBeNull();

    // At 48h after progress with no further progress: resets back to L1
    expect(
      evaluateNextEscalation({
        issue,
        escalations: escL1,
        actions,
        now: new Date(crewArrivedAt.getTime() + 48 * HOUR_MS),
      })
    ).toBe(EscalationLevel.L1);
  });

  it("pauses further levels for 72h after desk acknowledgement without progress", () => {
    const issue = {
      status: Status.CONFIRMED,
      slaDueAt: t0,
      slaBreached: true,
    };
    const ackAt = new Date(t0.getTime() + 10 * HOUR_MS);
    const escL1Acked = [
      { level: EscalationLevel.L1, triggeredAt: t0, acknowledgedAt: ackAt },
    ];

    // At 48h after L1 (38h after ack): still paused
    expect(
      evaluateNextEscalation({
        issue,
        escalations: escL1Acked,
        actions: [],
        now: new Date(t0.getTime() + 48 * HOUR_MS),
      })
    ).toBeNull();

    // At 71h after ack: still paused
    expect(
      evaluateNextEscalation({
        issue,
        escalations: escL1Acked,
        actions: [],
        now: new Date(ackAt.getTime() + 71 * HOUR_MS),
      })
    ).toBeNull();

    // At 72h after ack without progress: L2 resumes
    expect(
      evaluateNextEscalation({
        issue,
        escalations: escL1Acked,
        actions: [],
        now: new Date(ackAt.getTime() + 72 * HOUR_MS),
      })
    ).toBe(EscalationLevel.L2);
  });

  it("stops all escalations for terminal statuses (VERIFIED_FIXED, REJECTED)", () => {
    for (const status of [Status.VERIFIED_FIXED, Status.REJECTED]) {
      expect(
        evaluateNextEscalation({
          issue: { status, slaDueAt: t0, slaBreached: true },
          escalations: [],
          actions: [],
          now: new Date(t0.getTime() + 10 * DAY_MS),
        })
      ).toBeNull();
    }
  });

  it("formats public timeline lines with role title only (never names or contacts)", () => {
    const line = formatPublicEscalationLine({
      level: EscalationLevel.L2,
      title: "Zonal officer",
      triggeredAt: new Date("2026-11-29T10:00:00.000Z"),
    });
    expect(line).toMatch(/^Escalated to Zonal officer \(L2\) on /);

    const details = buildIssueTimelineAndDetails(
      {
        id: "issue-1",
        status: Status.CONFIRMED,
        createdAt: t0,
        escalations: [
          {
            id: "esc-1",
            level: EscalationLevel.L2,
            triggeredAt: new Date("2026-11-29T10:00:00.000Z"),
            acknowledgedAt: null,
            contact: { title: "Zonal officer" },
          },
        ],
      },
      "Citizen"
    );

    expect(details.timelineSteps.some((s) => s.title.startsWith("Escalated to Zonal officer (L2) on "))).toBe(true);
  });
});
