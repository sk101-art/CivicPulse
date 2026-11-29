import { describe, it, expect, vi, afterEach } from "vitest";
import { Role } from "@prisma/client";
import * as authModule from "@/lib/api/auth";
import { prisma } from "@/lib/db/prisma";
import { GET as getConditions } from "@/app/api/issues/[id]/conditions/route";

const call = (id: string) =>
  getConditions(new Request(`http://localhost:3000/api/issues/${id}/conditions`), { params: Promise.resolve({ id }) });

describe("GET /api/issues/[id]/conditions", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is restricted to desk staff", async () => {
    vi.spyOn(authModule, "withAuth").mockImplementation(async (role) => {
      expect(role).toBe(Role.AUTHORITY);
      return { user: null, error: new Response(null, { status: 403 }) as never };
    });
    const res = await call("iss-1");
    expect(res.status).toBe(403);
  });

  it("returns the recorded breakdown, stored traffic samples and the ward forecast without filling gaps", async () => {
    vi.spyOn(authModule, "withAuth").mockResolvedValue({
      user: { id: "desk-1", email: "desk@local", role: Role.AUTHORITY },
      error: null,
    } as never);
    const breakdown = { s: 0.5, e: 0.4, v: 0.3, u: 0.2, p: 0.9, c: 0.5, seasonMultiplier: 1.2, rawPi: 40, finalPi: 40, band: "MEDIUM", missing: ["lanes"] };
    vi.spyOn(prisma.issue, "findUnique").mockResolvedValue({
      id: "iss-1", priority: 40, band: "MEDIUM", bandOverride: null, bandOverrideNote: null,
      piBreakdown: breakdown, piText: "MEDIUM priority", wardId: "ward-7", updatedAt: new Date(),
    } as never);
    vi.spyOn(prisma.ward, "findUnique").mockResolvedValue({ name: "Mahadevapura" } as never);
    const fetched = new Date("2026-11-29T05:15:00.000Z");
    const wf = vi.spyOn(prisma.weatherForecast, "findMany").mockResolvedValue([
      { hour: new Date("2026-11-29T07:00:00.000Z"), precipMm: 1.2, precipProb: 60, tempC: 24, fetchedAt: fetched },
      { hour: new Date("2026-11-29T08:00:00.000Z"), precipMm: 0.4, precipProb: 35, tempC: 23, fetchedAt: fetched },
    ] as never);
    vi.spyOn(prisma.trafficSample, "findMany").mockResolvedValue([] as never);

    const res = await call("iss-1");
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.priority.breakdown).toEqual(breakdown);
    // Same point key the priority job reads rain from.
    expect(wf.mock.calls[0][0]?.where?.pointKey).toBe("ward-7");
    expect(json.weather).toMatchObject({ source: "ward", wardName: "Mahadevapura", totalRainMm: 1.6, fetchedAt: fetched.toISOString() });
    expect(json.weather.hours).toHaveLength(2);
    expect(json.traffic.samples).toEqual([]);
  });

  it("returns 404 for an unknown issue", async () => {
    vi.spyOn(authModule, "withAuth").mockResolvedValue({
      user: { id: "desk-1", email: "desk@local", role: Role.AUTHORITY },
      error: null,
    } as never);
    vi.spyOn(prisma.issue, "findUnique").mockResolvedValue(null);
    const res = await call("missing");
    expect(res.status).toBe(404);
  });
});
