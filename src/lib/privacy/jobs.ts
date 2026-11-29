import "server-only";
import { Status } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { env } from "@/lib/env";
import {
  RETENTION_DRAFT_DAYS,
  RETENTION_REJECTED_DAYS,
  SUPABASE_STORAGE_LIMIT_BYTES,
} from "../../../config/privacy";
import {
  deleteStorageObject,
  downloadStorageObject,
  uploadDerivativeObject,
} from "@/lib/external/storage";
import { createPublicDerivative, type BlurRegion } from "./image";

const TIME_BUDGET_MS = 40_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function runBlurJob(startedAt: number): Promise<{
  processed: number;
  skipped: number;
  failed: number;
  remaining: number;
  partial: boolean;
}> {
  const candidates = await prisma.report.findMany({
    where: {
      originalDeletedAt: null,
      originalPath: { not: null },
      OR: [{ exifStripped: false }, { blurredAt: null }],
    },
    select: {
      id: true,
      issueId: true,
      originalPath: true,
      derivativePath: true,
      blurRegions: true,
      photoSha256: true,
    },
    take: 50,
  });

  let processed = 0;
  let skipped = 0;
  let failed = 0;
  let partial = false;
  let evaluated = 0;

  for (const r of candidates) {
    if (Date.now() - startedAt >= TIME_BUDGET_MS) {
      partial = true;
      break;
    }
    evaluated++;

    if (!r.originalPath) {
      skipped++;
      continue;
    }

    const originalBuf = await downloadStorageObject(r.originalPath);
    if (!originalBuf) {
      skipped++;
      continue;
    }

    try {
      const regions = Array.isArray(r.blurRegions)
        ? (r.blurRegions as unknown as BlurRegion[])
        : [];
      const derived = await createPublicDerivative(originalBuf, {
        blurRegions: regions,
      });
      const derivPath = r.derivativePath || `public/issues/${r.issueId}/${r.id}.jpg`;
      const derivUrl = await uploadDerivativeObject(derivPath, derived.buffer);

      await prisma.report.update({
        where: { id: r.id },
        data: {
          derivativePath: derivPath,
          derivativeUrl: derivUrl,
          photoUrl: derivUrl,
          sourcePhotoSha256: derived.sourceSha256,
          exifStripped: derived.exifStripped,
          blurredAt: new Date(),
        },
      });
      processed++;
    } catch {
      failed++;
    }
  }

  return {
    processed,
    skipped,
    failed,
    remaining: Math.max(0, candidates.length - evaluated),
    partial,
  };
}

/**
 * G09 Retention job: genuinely deletes original files of REJECTED issues after 90 days
 * and non-public (OPEN) drafts after 30 days, while keeping hashes and metadata.
 */
export async function runRetentionJob(
  startedAt: number,
  options: { now?: Date } = {}
): Promise<{
  processed: number;
  skipped: number;
  failed: number;
  remaining: number;
  partial: boolean;
}> {
  const now = options.now ?? new Date();
  const rejectedCutoff = new Date(now.getTime() - RETENTION_REJECTED_DAYS * DAY_MS);
  const draftCutoff = new Date(now.getTime() - RETENTION_DRAFT_DAYS * DAY_MS);

  const candidates = await prisma.report.findMany({
    where: {
      originalDeletedAt: null,
      originalPath: { not: null },
      OR: [
        {
          issue: {
            status: Status.REJECTED,
            updatedAt: { lt: rejectedCutoff },
          },
        },
        {
          createdAt: { lt: draftCutoff },
          issue: {
            status: Status.OPEN,
          },
        },
      ],
    },
    select: {
      id: true,
      originalPath: true,
    },
    take: 100,
  });

  let processed = 0;
  let skipped = 0;
  let failed = 0;
  let partial = false;
  let evaluated = 0;

  for (const r of candidates) {
    if (Date.now() - startedAt >= TIME_BUDGET_MS) {
      partial = true;
      break;
    }
    evaluated++;

    if (!r.originalPath) {
      skipped++;
      continue;
    }

    const res = await deleteStorageObject(r.originalPath);
    if (!res.ok) {
      failed++;
      continue;
    }

    await prisma.report.update({
      where: { id: r.id },
      data: {
        originalDeletedAt: now,
      },
    });
    processed++;
  }

  return {
    processed,
    skipped,
    failed,
    remaining: Math.max(0, candidates.length - evaluated),
    partial,
  };
}

/**
 * G09 Storage job (1 GB Supabase amendment): records total bytes used per bucket
 * so /api/health can surface how close we are to the 1 GB ceiling.
 */
export async function runStorageJob(): Promise<{
  processed: number;
  totalBytes: number;
  fileCount: number;
}> {
  const bucket = env.SUPABASE_EVIDENCE_BUCKET || "evidence";
  const agg = await prisma.report.aggregate({
    _sum: { sizeBytes: true },
    _count: { id: true },
    where: { originalDeletedAt: null },
  });

  const totalBytes = Number(agg._sum.sizeBytes ?? 0);
  const fileCount = agg._count.id ?? 0;

  await prisma.storageUsageSnapshot.create({
    data: {
      bucket,
      totalBytes: BigInt(totalBytes),
      fileCount,
      limitBytes: BigInt(SUPABASE_STORAGE_LIMIT_BYTES),
    },
  });

  return {
    processed: 1,
    totalBytes,
    fileCount,
  };
}
