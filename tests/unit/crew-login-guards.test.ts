import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

vi.mock("next-auth/next", () => ({
  getServerSession: vi.fn(),
}));

import { withAuth } from "@/lib/api/auth";
import { GET as deskQueueGet } from "@/app/api/desk/queue/route";
import { POST as routePlanPost } from "@/app/api/desk/route-plan/route";
import { GET as analystBriefGet } from "@/app/api/desk/analyst/brief/route";
import { GET as citizenReportsGet } from "@/app/api/citizen/reports/route";
import { POST as createCrewLogin, DELETE as disableCrewLogin } from "@/app/api/personnels/[id]/crew-login/route";

const mockedGetSession = vi.mocked(getServerSession);

describe("G02: Field crew logins and role guards", () => {
  let personnelId = "";
  let createdUserId: string | null = null;
  let deskUserId = "";

  beforeAll(async () => {
    const desk = await prisma.user.upsert({
      where: { email: "g02-desk-test@civicpulse.local" },
      update: { role: "AUTHORITY", isActive: true },
      create: {
        email: "g02-desk-test@civicpulse.local",
        name: "G02 Desk Test",
        role: "AUTHORITY",
        passwordHash: "$2b$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha",
      },
    });
    deskUserId = desk.id;

    const p = await prisma.personnel.create({
      data: {
        name: "G02 Test Crew",
        role: "Road Works Supervisor",
        contact: "+91 90000 00202",
        active: true,
      },
    });
    personnelId = p.id;
  });

  afterAll(async () => {
    if (personnelId) {
      await prisma.personnel.deleteMany({ where: { id: personnelId } });
    }
    if (createdUserId) {
      await prisma.user.deleteMany({ where: { id: createdUserId } });
    }
    if (deskUserId) {
      await prisma.user.deleteMany({ where: { id: deskUserId } });
    }
  });

  it("blocks FIELD from 3 desk routes and citizen-only routes, allows FIELD on crew routes", async () => {
    mockedGetSession.mockResolvedValue({
      user: { id: "field-u1", email: "crew@crew.civicpulse.local", role: "FIELD" },
    } as never);

    const resQueue = await deskQueueGet(new Request("http://localhost/api/desk/queue"));
    expect(resQueue.status).toBe(403);

    const resRoutePlan = await routePlanPost(
      new Request("http://localhost/api/desk/route-plan", { method: "POST", body: "{}" })
    );
    expect(resRoutePlan.status).toBe(403);

    const resBrief = await analystBriefGet(new Request("http://localhost/api/desk/analyst/brief"));
    expect(resBrief.status).toBe(403);

    const resCitizen = await citizenReportsGet(new Request("http://localhost/api/citizen/reports"));
    expect(resCitizen.status).toBe(403);

    const crewOnly = await withAuth("FIELD");
    expect(crewOnly.error).toBeNull();
    expect(crewOnly.user?.role).toBe("FIELD");

    const crewOrDesk = await withAuth(["FIELD", "AUTHORITY"]);
    expect(crewOrDesk.error).toBeNull();

    // CITIZEN is blocked from FIELD routes
    mockedGetSession.mockResolvedValue({
      user: { id: "cit-u1", email: "c@example.com", role: "CITIZEN" },
    } as never);
    const citizenOnCrew = await withAuth("FIELD");
    expect(citizenOnCrew.error).toBeInstanceOf(NextResponse);
    expect(citizenOnCrew.error?.status).toBe(403);
  });

  it("creates a FIELD login with 12-char temp password and disables it cleanly", async () => {
    mockedGetSession.mockResolvedValue({
      user: { id: deskUserId, email: "g02-desk-test@civicpulse.local", role: "AUTHORITY" },
    } as never);

    const createRes = await createCrewLogin(
      new Request(`http://localhost/api/personnels/${personnelId}/crew-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: personnelId }) }
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    createdUserId = created.userId;

    expect(created.temporaryPassword).toHaveLength(12);
    expect(created.email).toContain("@crew.civicpulse.local");

    const user = await prisma.user.findUnique({ where: { id: created.userId } });
    expect(user?.role).toBe("FIELD");
    expect(user?.mustChangePassword).toBe(true);
    expect(user?.isActive).toBe(true);

    const personnel = await prisma.personnel.findUnique({ where: { id: personnelId } });
    expect(personnel?.userId).toBe(created.userId);

    const auditCreated = await prisma.adminAudit.findFirst({
      where: { action: "CREW_LOGIN_CREATED", details: { path: ["personnelId"], equals: personnelId } },
    });
    expect(auditCreated).not.toBeNull();

    // Disable crew login sets Personnel.active = false and User.isActive = false
    const disableRes = await disableCrewLogin(
      new Request(`http://localhost/api/personnels/${personnelId}/crew-login`, { method: "DELETE" }),
      { params: Promise.resolve({ id: personnelId }) }
    );
    expect(disableRes.status).toBe(200);

    const updatedPersonnel = await prisma.personnel.findUnique({ where: { id: personnelId } });
    const updatedUser = await prisma.user.findUnique({ where: { id: created.userId } });
    expect(updatedPersonnel?.active).toBe(false);
    expect(updatedUser?.isActive).toBe(false);
  });
});
