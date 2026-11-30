import { describe, expect, it } from "vitest";
import { Status } from "@prisma/client";
import {
  computeScorecardRows,
  scorecardToCsv,
  type ScorecardIssueInput,
} from "@/lib/accountability/scorecard";
import { assessWarrantyLiability } from "@/lib/accountability/warranty";
import AccountabilityPage from "@/app/(public)/accountability/page";

describe("G07: Public accountability scorecard & warranty liability", () => {
  const baseDate = new Date("2026-10-01T00:00:00Z");

  it("computes agency and contractor metrics, hides rates when n < 5, and excludes seed by default", () => {
    const issues: ScorecardIssueInput[] = [
      // 5 non-seed issues for BBMP + Contractor Alpha (4 verified, 1 reopened)
      ...Array.from({ length: 4 }, (_, idx) => ({
        id: `iss-${idx}`,
        status: Status.VERIFIED_FIXED,
        isSeed: false,
        slaBreached: false,
        createdAt: baseDate,
        repairClaimedAt: new Date(baseDate.getTime() + 2 * 86400000),
        verifiedAt: new Date(baseDate.getTime() + (idx + 3) * 86400000), // 3,4,5,6 days
        contractorName: "Alpha Infra",
        agency: { id: "a1", code: "BBMP", name: "BBMP" },
      })),
      {
        id: "iss-4",
        status: Status.REOPENED_IN_WARRANTY,
        isSeed: false,
        slaBreached: true,
        createdAt: baseDate,
        repairClaimedAt: new Date(baseDate.getTime() + 2 * 86400000),
        verifiedAt: null,
        contractorName: "Alpha Infra",
        agency: { id: "a1", code: "BBMP", name: "BBMP" },
      },
      // 2 non-seed issues for Beta Builders (n < 5 -> rates must be null)
      {
        id: "iss-5",
        status: Status.DISPUTED,
        isSeed: false,
        slaBreached: true,
        createdAt: baseDate,
        repairClaimedAt: new Date(baseDate.getTime() + 86400000),
        verifiedAt: null,
        contractorName: "Beta Builders",
        agency: { id: "a2", code: "BWSSB", name: "BWSSB" },
      },
      {
        id: "iss-6",
        status: Status.VERIFIED_FIXED,
        isSeed: false,
        slaBreached: false,
        createdAt: baseDate,
        repairClaimedAt: new Date(baseDate.getTime() + 86400000),
        verifiedAt: new Date(baseDate.getTime() + 4 * 86400000),
        contractorName: "Beta Builders",
        agency: { id: "a2", code: "BWSSB", name: "BWSSB" },
      },
      // 1 seed issue
      {
        id: "seed-1",
        status: Status.VERIFIED_FIXED,
        isSeed: true,
        slaBreached: false,
        createdAt: baseDate,
        repairClaimedAt: new Date(baseDate.getTime() + 86400000),
        verifiedAt: new Date(baseDate.getTime() + 2 * 86400000),
        contractorName: "Seed Contractor",
        agency: { id: "a1", code: "BBMP", name: "BBMP" },
      },
    ];

    const withoutSeed = computeScorecardRows(issues, {
      groupType: "CONTRACTOR",
      includeSeed: false,
    });
    expect(withoutSeed.find((r) => r.name === "Seed Contractor")).toBeUndefined();

    const alpha = withoutSeed.find((r) => r.name === "Alpha Infra")!;
    expect(alpha.claimedFixes).toBe(5);
    expect(alpha.reopenedCount).toBe(1);
    expect(alpha.disputedSharePct).toBe(20);
    expect(alpha.warrantyReopenRatePct).toBe(20);
    expect(alpha.openSlaBreaches).toBe(1);
    expect(alpha.medianDaysToVerified).toBeNull(); // only 4 verified (< 5)

    const beta = withoutSeed.find((r) => r.name === "Beta Builders")!;
    expect(beta.claimedFixes).toBe(2);
    expect(beta.disputedSharePct).toBeNull();
    expect(beta.warrantyReopenRatePct).toBeNull();

    const withSeed = computeScorecardRows(issues, {
      groupType: "CONTRACTOR",
      includeSeed: true,
    });
    expect(withSeed.find((r) => r.name === "Seed Contractor")).toBeDefined();

    const csv = scorecardToCsv(withoutSeed);
    expect(csv).toContain("Alpha Infra");
    expect(csv).toContain("not enough data");
  });

  it("attributes contractor liability on REOPENED_IN_WARRANTY and within 25m of active warranty repair", () => {
    const futureWarranty = new Date(Date.now() + 90 * 86400000);
    const reopened = assessWarrantyLiability(
      {
        id: "iss-reopen",
        status: Status.REOPENED_IN_WARRANTY,
        lat: 12.9575,
        lng: 77.7011,
        contractorName: "Alpha Infra",
        tenderId: "WO-101",
        liabilityClauseRef: "Tender §14.2",
        warrantyUntil: futureWarranty,
      },
      []
    );
    expect(reopened.liable).toBe(true);
    expect(reopened.label).toBe("Contractor liable");
    expect(reopened.contractorName).toBe("Alpha Infra");
    expect(reopened.workOrder).toBe("WO-101");
    expect(reopened.liabilityClauseRef).toBe("Tender §14.2");

    // Confirmed issue 15m away from repaired issue under warranty
    const nearby = assessWarrantyLiability(
      {
        id: "iss-new",
        status: Status.CONFIRMED,
        lat: 12.95762,
        lng: 77.7011,
      },
      [
        {
          id: "iss-repaired",
          lat: 12.9575,
          lng: 77.7011,
          contractorName: "Beta Builders",
          tenderId: "WO-202",
          liabilityClauseRef: "DLP 12m",
          warrantyUntil: futureWarranty,
        },
      ]
    );
    expect(nearby.liable).toBe(true);
    expect(nearby.contractorName).toBe("Beta Builders");
    expect(nearby.distanceM).toBeLessThanOrEqual(25);
  });

  it("renders AccountabilityPage cleanly with seed off and seed on", async () => {
    const elOff = await AccountabilityPage({ searchParams: Promise.resolve({ period: "90", seed: "0" }) });
    expect(elOff).toBeTruthy();
    const elOn = await AccountabilityPage({ searchParams: Promise.resolve({ period: "30", seed: "1" }) });
    expect(elOn).toBeTruthy();
  });
});
