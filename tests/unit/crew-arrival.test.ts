import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";
import { checkCrewArrival } from "@/lib/crew/arrival";

vi.mock("next-auth/next", () => ({
  getServerSession: vi.fn(),
}));

import { POST as arrivePost } from "@/app/api/crew/jobs/[id]/arrive/route";

const mockedGetSession = vi.mocked(getServerSession);

describe("G03: Crew arrival GPS validation & idempotency", () => {
  const issueLat = 12.9575;
  const issueLng = 77.7011;

  it("accepts GPS within 75m and accuracy <= 50m", () => {
    // ~20m north
    const res = checkCrewArrival({
      issueLat,
      issueLng,
      crewLat: 12.95768,
      crewLng: 77.7011,
      accuracyM: 12,
    });
    expect(res.ok).toBe(true);
    expect(res.distanceM).toBeLessThanOrEqual(75);
    expect(res.accuracyM).toBe(12);
  });

  it("rejects GPS outside 75m radius", () => {
    // ~150m north
    const res = checkCrewArrival({
      issueLat,
      issueLng,
      crewLat: 12.95885,
      crewLng: 77.7011,
      accuracyM: 10,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain("within 75 m");
      expect(res.distanceM).toBeGreaterThan(75);
    }
  });

  it("rejects GPS with accuracy > 50m even when within 75m", () => {
    const res = checkCrewArrival({
      issueLat,
      issueLng,
      crewLat: issueLat,
      crewLng: issueLng,
      accuracyM: 65,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain("exceeds the 50 m limit");
    }
  });

  describe("POST /api/crew/jobs/[id]/arrive idempotency", () => {
    let userId = "";
    let personnelId = "";
    let issueId = "";

    beforeAll(async () => {
      const user = await prisma.user.create({
        data: {
          email: `g03-arrive-${Date.now()}@crew.civicpulse.local`,
          name: "G03 Arrive Crew",
          role: "FIELD",
          passwordHash: "$2b$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha",
        },
      });
      userId = user.id;

      const personnel = await prisma.personnel.create({
        data: {
          name: "G03 Arrive Crew",
          role: "Field Officer",
          contact: `+91 90000 ${Date.now().toString().slice(-5)}`,
          active: true,
          userId,
        },
      });
      personnelId = personnel.id;

      const issue = await prisma.issue.create({
        data: {
          category: "POTHOLES",
          status: "ASSIGNED",
          lat: issueLat,
          lng: issueLng,
          slaDueAt: new Date(Date.now() + 86400000),
          isSeed: false,
        },
      });
      issueId = issue.id;

      await prisma.assignment.create({
        data: {
          issueId,
          personnelId,
          status: "PENDING",
        },
      });
    });

    afterAll(async () => {
      // ActionLog is append-only by DB trigger, so keep the test issue/log in test schema
      // and only clean up assignment/personnel if no FK blocks.
      if (issueId) {
        await prisma.assignment.deleteMany({ where: { issueId } }).catch(() => {});
      }
      if (personnelId) await prisma.personnel.deleteMany({ where: { id: personnelId } }).catch(() => {});
      if (userId) await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
    });

    it("records CREW_ARRIVED once and returns idempotent: true on second call", async () => {
      mockedGetSession.mockResolvedValue({
        user: { id: userId, email: "g03@crew.civicpulse.local", role: "FIELD" },
      } as never);

      const req1 = new Request(`http://localhost/api/crew/jobs/${issueId}/arrive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lat: issueLat, lng: issueLng, accuracy: 10 }),
      });
      const res1 = await arrivePost(req1, { params: Promise.resolve({ id: issueId }) });
      expect(res1.status).toBe(200);
      const data1 = await res1.json();
      expect(data1.ok).toBe(true);
      expect(data1.idempotent).toBe(false);

      const req2 = new Request(`http://localhost/api/crew/jobs/${issueId}/arrive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lat: issueLat, lng: issueLng, accuracy: 10 }),
      });
      const res2 = await arrivePost(req2, { params: Promise.resolve({ id: issueId }) });
      expect(res2.status).toBe(200);
      const data2 = await res2.json();
      expect(data2.ok).toBe(true);
      expect(data2.idempotent).toBe(true);

      const count = await prisma.actionLog.count({
        where: { issueId, action: "CREW_ARRIVED" },
      });
      expect(count).toBe(1);
    });
  });
});
