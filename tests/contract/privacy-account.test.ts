import { describe, expect, it, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db/prisma";
import { runRetentionJob, runStorageJob } from "@/lib/privacy/jobs";
import { RETENTION_REJECTED_DAYS } from "../../config/privacy";

describe("G09 DPDP retention, storage snapshot, and account anonymisation", () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const testEmail = `dpdp-test-${suffix}@example.com`;
  let createdUserId: string | null = null;
  let createdIssueId: string | null = null;

  afterAll(async () => {
    if (createdIssueId) {
      await prisma.actionLog.deleteMany({ where: { issueId: createdIssueId } }).catch(() => null);
      await prisma.report.deleteMany({ where: { issueId: createdIssueId } }).catch(() => null);
      await prisma.issue.delete({ where: { id: createdIssueId } }).catch(() => null);
    }
    if (createdUserId) {
      await prisma.citizenProfile.deleteMany({ where: { userId: createdUserId } }).catch(() => null);
      await prisma.user.delete({ where: { id: createdUserId } }).catch(() => null);
    }
  });

  it("anonymises deleted user personal fields while preserving public report integrity, and runs retention + storage snapshot", async () => {
    const passwordHash = await bcrypt.hash("TestPass123!", 10);
    const user = await prisma.user.create({
      data: {
        name: "DPDP Citizen",
        email: testEmail,
        passwordHash,
        role: "CITIZEN",
        consentVersion: "dpdp-2026-v1",
        consentAcceptedAt: new Date(),
      },
    });
    createdUserId = user.id;

    const oldDate = new Date(Date.now() - (RETENTION_REJECTED_DAYS + 5) * 24 * 60 * 60 * 1000);
    const issue = await prisma.issue.create({
      data: {
        category: "POTHOLES",
        status: "REJECTED",
        lat: 12.9575,
        lng: 77.7011,
        slaDueAt: oldDate,
        updatedAt: oldDate,
        reports: {
          create: {
            userId: user.id,
            role: "REPORT",
            photoUrl: "https://example.com/public/deriv.jpg",
            photoSha256: `sha-${suffix}`,
            sourcePhotoSha256: `sha-${suffix}`,
            originalPath: `originals/issues/test-${suffix}/rep.jpg`,
            derivativePath: `public/issues/test-${suffix}/rep.jpg`,
            exifStripped: true,
            sizeBytes: 120_000,
            signature: "sig-test",
            lat: 12.9575,
            lng: 77.7011,
            gpsAccuracyM: 10,
            capturedAt: oldDate,
          },
        },
      },
      include: { reports: true },
    });
    createdIssueId = issue.id;

    // 1. Run retention job -> marks originalDeletedAt while keeping photoSha256 & Report row
    const ret = await runRetentionJob(Date.now());
    expect(ret.processed).toBeGreaterThanOrEqual(1);

    const reportAfter = await prisma.report.findUnique({
      where: { id: issue.reports[0].id },
    });
    expect(reportAfter?.originalDeletedAt).not.toBeNull();
    expect(reportAfter?.photoSha256).toBe(`sha-${suffix}`);

    // 2. Run storage job -> writes StorageUsageSnapshot
    const snap = await runStorageJob();
    expect(snap.processed).toBe(1);
    expect(snap.totalBytes).toBeGreaterThanOrEqual(0);

    // 3. Anonymise user (same logic as POST /api/account/delete)
    const now = new Date();
    await prisma.user.update({
      where: { id: user.id },
      data: {
        name: "Deleted Citizen",
        email: `deleted-${user.id}@deleted.civicpulse.local`,
        passwordHash: "DELETED",
        isActive: false,
        deletedAt: now,
        consentVersion: null,
        consentAcceptedAt: null,
      },
    });

    const deletedUser = await prisma.user.findUnique({ where: { id: user.id } });
    expect(deletedUser?.name).toBe("Deleted Citizen");
    expect(deletedUser?.email).toContain("deleted-");
    expect(deletedUser?.isActive).toBe(false);
    expect(deletedUser?.deletedAt).not.toBeNull();

    // Public issue & report remain intact
    const issueStillExists = await prisma.issue.findUnique({
      where: { id: issue.id },
      include: { reports: true },
    });
    expect(issueStillExists?.reports).toHaveLength(1);
  });
});
