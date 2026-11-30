import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth/next";
import { EvidenceRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { emitIssueEvent } from "@/lib/notifications/emit";

vi.mock("next-auth/next", () => ({
  getServerSession: vi.fn(),
}));

import { GET as notificationsGet, PATCH as notificationsPatch } from "@/app/api/notifications/route";

const mockedGetSession = vi.mocked(getServerSession);

describe("G04: Notification core (emitIssueEvent + stored /api/notifications)", () => {
  let citizenReporterId = "";
  let citizenConfirmerId = "";
  let deskUserId = "";
  let crewUserId = "";
  let personnelId = "";
  let issueId = "";

  beforeAll(async () => {
    const ts = Date.now();
    const reporter = await prisma.user.create({
      data: {
        email: `g04-rep-${ts}@example.com`,
        name: "G04 Reporter",
        role: "CITIZEN",
        passwordHash: "$2b$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha",
      },
    });
    citizenReporterId = reporter.id;

    const confirmer = await prisma.user.create({
      data: {
        email: `g04-conf-${ts}@example.com`,
        name: "G04 Confirmer",
        role: "CITIZEN",
        passwordHash: "$2b$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha",
      },
    });
    citizenConfirmerId = confirmer.id;

    const desk = await prisma.user.create({
      data: {
        email: `g04-desk-${ts}@civicpulse.local`,
        name: "G04 Desk",
        role: "AUTHORITY",
        isActive: true,
        passwordHash: "$2b$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha",
      },
    });
    deskUserId = desk.id;

    const crew = await prisma.user.create({
      data: {
        email: `g04-crew-${ts}@crew.civicpulse.local`,
        name: "G04 Crew",
        role: "FIELD",
        isActive: true,
        passwordHash: "$2b$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha",
      },
    });
    crewUserId = crew.id;

    const personnel = await prisma.personnel.create({
      data: {
        name: "G04 Crew",
        role: "Field Officer",
        contact: `+91 90001 ${ts.toString().slice(-5)}`,
        active: true,
        userId: crewUserId,
      },
    });
    personnelId = personnel.id;

    const issue = await prisma.issue.create({
      data: {
        category: "POTHOLES",
        status: "OPEN",
        lat: 12.9575,
        lng: 77.7011,
        slaDueAt: new Date(Date.now() + 86400000),
        isSeed: false,
      },
    });
    issueId = issue.id;

    await prisma.report.createMany({
      data: [
        {
          issueId,
          userId: citizenReporterId,
          role: EvidenceRole.REPORT,
          photoUrl: "https://example.com/r1.jpg",
          photoSha256: "h1",
          signature: "s1",
          lat: 12.9575,
          lng: 77.7011,
          gpsAccuracyM: 10,
          capturedAt: new Date(),
        },
        {
          issueId,
          userId: citizenConfirmerId,
          role: EvidenceRole.CONFIRM,
          photoUrl: "https://example.com/r2.jpg",
          photoSha256: "h2",
          signature: "s2",
          lat: 12.9575,
          lng: 77.7011,
          gpsAccuracyM: 10,
          capturedAt: new Date(),
        },
      ],
    });
  });

  afterAll(async () => {
    const userIds = [citizenReporterId, citizenConfirmerId, deskUserId, crewUserId].filter(Boolean);
    if (userIds.length) {
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    }
    if (issueId) {
      await prisma.report.deleteMany({ where: { issueId } });
      await prisma.issue.deleteMany({ where: { id: issueId } });
    }
    if (personnelId) await prisma.personnel.deleteMany({ where: { id: personnelId } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("notifies reporter + confirmers on CLAIMED_FIXED with verification prompt, and notifies crew on ASSIGNED", async () => {
    await prisma.$transaction(async (tx) => {
      await emitIssueEvent(tx, {
        issueId,
        kind: "ASSIGNED",
        category: "POTHOLES",
        plannedVisit: "Planned visit: around 10:00 AM",
        personnelId,
      });
      await emitIssueEvent(tx, {
        issueId,
        kind: "CLAIMED_FIXED",
        category: "POTHOLES",
      });
      await emitIssueEvent(tx, {
        issueId,
        kind: "CREW_BLOCKED",
        category: "POTHOLES",
        reason: "Blocked access",
      });
    });

    const repNotifs = await prisma.notification.findMany({
      where: { userId: citizenReporterId, issueId },
    });
    expect(repNotifs.map((n) => n.kind).sort()).toEqual(["ASSIGNED", "CLAIMED_FIXED"]);
    const claimed = repNotifs.find((n) => n.kind === "CLAIMED_FIXED")!;
    expect(claimed.title).toContain("check and verify");
    expect(claimed.link).toBe("/citizen/audit");

    const confNotifs = await prisma.notification.findMany({
      where: { userId: citizenConfirmerId, issueId },
    });
    expect(confNotifs.map((n) => n.kind).sort()).toEqual(["ASSIGNED", "CLAIMED_FIXED"]);

    const crewNotifs = await prisma.notification.findMany({
      where: { userId: crewUserId, issueId },
    });
    expect(crewNotifs.map((n) => n.kind)).toEqual(["CREW_ASSIGNED"]);

    const deskNotifs = await prisma.notification.findMany({
      where: { userId: deskUserId, issueId },
    });
    expect(deskNotifs.map((n) => n.kind)).toEqual(["CREW_BLOCKED"]);
  });

  it("deduplicates same (user, issue, kind) within 10 minutes", async () => {
    const count = await prisma.$transaction((tx) =>
      emitIssueEvent(tx, { issueId, kind: "CLAIMED_FIXED", category: "POTHOLES" })
    );
    expect(count).toBe(0);
  });

  it("writes zero notifications when the transaction rolls back", async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await emitIssueEvent(tx, { issueId, kind: "CONFIRMED", category: "POTHOLES" });
        throw new Error("FORCE_ROLLBACK");
      })
    ).rejects.toThrow("FORCE_ROLLBACK");

    const confirmed = await prisma.notification.findMany({
      where: { issueId, kind: "CONFIRMED" },
    });
    expect(confirmed).toHaveLength(0);
  });

  it("serves stored notifications and supports mark-read and mark-all-read", async () => {
    mockedGetSession.mockResolvedValue({
      user: { id: citizenReporterId, email: "rep@example.com", role: "CITIZEN" },
    } as never);

    const res1 = await notificationsGet();
    expect(res1.status).toBe(200);
    const data1 = await res1.json();
    expect(data1.notifications.length).toBeGreaterThanOrEqual(2);
    expect(data1.unreadCount).toBe(data1.notifications.length);

    const firstId = data1.notifications[0].id;
    const patchOne = await notificationsPatch(
      new Request("http://localhost/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: firstId }),
      })
    );
    expect(patchOne.status).toBe(200);

    const patchAll = await notificationsPatch(
      new Request("http://localhost/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAllRead: true }),
      })
    );
    expect(patchAll.status).toBe(200);

    const res2 = await notificationsGet();
    const data2 = await res2.json();
    expect(data2.unreadCount).toBe(0);
  });
});
