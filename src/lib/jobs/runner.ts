import "server-only";
import { Status } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { emitIssueEvent } from "@/lib/notifications/emit";
import { isConfigured } from "@/lib/env";
import { processG1Job } from "@/lib/ai/triage";
import { processG2Job } from "@/lib/ai/fixCheck";
import { recomputeIssuePriority } from "@/lib/jobs/priorityRecompute";
import { syncWeatherForecast } from "@/lib/jobs/weather";
import { runTrafficSample } from "@/lib/jobs/trafficSample";
import { runDurability } from "@/lib/jobs/durability";
import { runTrafficProfileJob } from "@/lib/jobs/trafficProfile";
import { runDailyInsightsJob } from "@/lib/insights/deterioration";
import { runAiAssessJob } from "@/lib/ai/analyst";
import { runRepairWindowsJob } from "@/lib/jobs/repairWindows";
import { runGeocodeBackfillJob } from "@/lib/jobs/geocodeBackfill";
import { runNotificationsJob } from "@/lib/jobs/notifications";
import { runEscalationsJob } from "@/lib/escalation/service";
import { runBlurJob, runRetentionJob, runStorageJob } from "@/lib/privacy/jobs";
import { sanitizeErrorMessage } from "@/lib/api/errors";
import { ACTIVE_CONFIRMED_STATUSES } from "@/lib/issues/visibility";

/** Each run must finish well inside a serverless function's time limit. */
const TIME_BUDGET_MS = 40_000;
/** Hard job timeout to prevent serverless function killing with HTTP 504 (Vercel 60s limit). */
export const JOB_HARD_TIMEOUT_MS = 50_000;

/** Pilot corridor centre (ORR, Marathahalli–Kadubeesanahalli); used as the default weather point. */
const PILOT_WEATHER_POINT = { key: "pilot", lat: 12.9575, lng: 77.7011 };

/** Statuses where the desk still owes action, so the SLA clock is running. */
// The repair SLA runs only for desk-confirmed work; an unreviewed report has no repair deadline.
const SLA_ACTIVE_STATUSES: Status[] = ACTIVE_CONFIRMED_STATUSES;

export const JOB_NAMES = [
  "sla-check",
  "ai-queue",
  "weather",
  "priority-recompute",
  "traffic-sample",
  "durability",
  "traffic-profile",
  "insights",
  "ai-assess",
  "repair-windows",
  "geocode-backfill",
  "notifications",
  "escalations",
  "blur",
  "retention",
  "storage",
] as const;
export type JobName = (typeof JOB_NAMES)[number];

export interface JobResult {
  job: JobName;
  processed: number;
  skipped?: string | number;
  remaining?: number;
  failed?: number;
  partial?: boolean;
  firstError?: string;
  durationMs: number;
  queued?: number;
  picked?: number;
}

function budgetLeft(startedAt: number): boolean {
  return Date.now() - startedAt < TIME_BUDGET_MS;
}

/** F5: marks issues whose SLA deadline has passed and logs it once per issue. */
async function runSlaCheck(startedAt: number): Promise<Omit<JobResult, "job" | "durationMs">> {
  const overdue = await prisma.issue.findMany({
    where: {
      slaBreached: false,
      slaDueAt: { lt: new Date() },
      status: { in: SLA_ACTIVE_STATUSES },
    },
    select: { id: true, status: true, category: true },
    take: 200,
  });

  let processed = 0;
  for (const issue of overdue) {
    if (!budgetLeft(startedAt)) break;
    await prisma.$transaction(async (tx) => {
      await tx.issue.update({ where: { id: issue.id }, data: { slaBreached: true } });
      await tx.actionLog.create({
        data: {
          issueId: issue.id,
          actorId: "system",
          action: "SYSTEM_SLA",
          note: "SLA deadline passed without the issue being fixed",
          fromStatus: issue.status,
          toStatus: issue.status,
        },
      });
      await emitIssueEvent(tx, {
        issueId: issue.id,
        kind: "SLA_BREACHED",
        category: issue.category,
      });
    });
    processed++;
  }
  return { processed };
}

/**
 * Processes queued AI jobs (G1 photo triage, G2 fix-check).
 * Without any LLM key the jobs stay queued, so they run with real AI once keys are added
 * instead of being "completed" with rules-only answers.
 */
async function runAiQueue(startedAt: number): Promise<Omit<JobResult, "job" | "durationMs">> {
  if (!isConfigured("GEMINI_API_KEY") && !isConfigured("GROQ_API_KEY")) {
    return {
      processed: 0,
      skipped: "No LLM key set (GEMINI_API_KEY / GROQ_API_KEY); jobs left queued",
      queued: 0,
      picked: 0,
    };
  }

  // Recover jobs left "processing" by a run that was cut off.
  await prisma.aiJob.updateMany({
    where: { status: "processing", createdAt: { lt: new Date(Date.now() - 15 * 60_000) }, attempts: { lt: 3 } },
    data: { status: "queued" },
  });

  const queued = await prisma.aiJob.count({
    where: { status: "queued", feature: { in: ["G1", "G2"] }, attempts: { lt: 3 } },
  });

  const jobs = await prisma.aiJob.findMany({
    where: { status: "queued", feature: { in: ["G1", "G2"] }, attempts: { lt: 3 } },
    orderBy: { createdAt: "asc" },
    take: 20,
  });

  console.log(`[ai-queue] Queued G1/G2 in DB: ${queued}, picked: ${jobs.length}`);

  let processed = 0;
  let failed = 0;
  let skipped = 0;
  let firstError: string | undefined;
  for (const job of jobs) {
    if (!budgetLeft(startedAt)) break;
    const res = job.feature === "G1" ? await processG1Job(job.id) : await processG2Job(job.id);
    if (res.ok) {
      if (res.skipped) {
        skipped++;
      } else {
        processed++;
      }
    } else {
      failed++;
      if (!firstError && res.error) {
        firstError = sanitizeErrorMessage(res.error);
      }
    }
  }
  return {
    processed,
    failed,
    skipped: skipped > 0 ? skipped : undefined,
    queued,
    picked: jobs.length,
    ...(firstError ? { firstError } : {}),
  };
}

/** I1/M5: refreshes the 72-hour forecast for the pilot point and every imported ward. */
async function runWeather(startedAt: number): Promise<Omit<JobResult, "job" | "durationMs">> {
  const points: Array<{ key: string; lat: number; lng: number }> = [PILOT_WEATHER_POINT];

  const wards = await prisma
    .$queryRaw<Array<{ id: string; lat: number; lng: number }>>`
      SELECT id,
             ST_Y(ST_Centroid(geom::geometry)) AS lat,
             ST_X(ST_Centroid(geom::geometry)) AS lng
      FROM "Ward"
      WHERE geom IS NOT NULL
      ORDER BY COALESCE((SELECT MAX("fetchedAt") FROM "WeatherForecast" f WHERE f."pointKey" = "Ward".id), 'epoch'::timestamp) ASC
    `
    .catch(() => []);

  for (const w of wards) {
    if (Number.isFinite(w.lat) && Number.isFinite(w.lng)) {
      points.push({ key: w.id, lat: Number(w.lat), lng: Number(w.lng) });
    }
  }

  let processed = 0;
  let failed = 0;
  for (const p of points) {
    if (!budgetLeft(startedAt)) break;
    try {
      const result = await syncWeatherForecast(p.key, p.lat, p.lng);
      if (result.count > 0) processed++;
      else failed++;
    } catch {
      failed++;
    }
  }
  const remaining = Math.max(0, points.length - processed - failed);
  return { processed, failed, remaining, partial: remaining > 0 };
}

/** M4: recomputes the Priority Index for open issues, least recently updated first. */
async function runPriorityRecompute(startedAt: number): Promise<Omit<JobResult, "job" | "durationMs">> {
  const issues = await prisma.issue.findMany({
    where: { status: { notIn: [Status.VERIFIED_FIXED, Status.REJECTED] } },
    orderBy: { updatedAt: "asc" },
    select: { id: true },
    take: 300,
  });

  let processed = 0;
  let failed = 0;
  for (const issue of issues) {
    if (!budgetLeft(startedAt)) break;
    try {
      await recomputeIssuePriority(issue.id);
      processed++;
    } catch {
      failed++;
    }
  }
  return { processed, failed };
}

export async function runJob(
  name: JobName,
  hardTimeoutMs: number = JOB_HARD_TIMEOUT_MS
): Promise<JobResult> {
  const startedAt = Date.now();
  let timer: NodeJS.Timeout | undefined;
  const tracker = { processed: 0, remaining: 0 };

  const timeoutPromise = new Promise<JobResult>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[jobs] Job '${name}' reached ${hardTimeoutMs}ms hard timeout guard`);
      resolve({
        job: name,
        processed: tracker.processed,
        remaining: tracker.remaining,
        partial: true,
        skipped: `Job '${name}' exceeded ${hardTimeoutMs / 1000}s hard timeout guard`,
        durationMs: Date.now() - startedAt,
      });
    }, hardTimeoutMs);
  });

  const jobPromise = (async (): Promise<JobResult> => {
    let result: Omit<JobResult, "job" | "durationMs">;

    switch (name) {
      case "sla-check":
        result = await runSlaCheck(startedAt);
        break;
      case "ai-queue":
        result = await runAiQueue(startedAt);
        break;
      case "weather":
        result = await runWeather(startedAt);
        break;
      case "priority-recompute":
        result = await runPriorityRecompute(startedAt);
        break;
      case "traffic-sample":
        result = await runTrafficSample(startedAt, TIME_BUDGET_MS);
        break;
      case "durability":
        result = await runDurability(startedAt, TIME_BUDGET_MS);
        break;
      case "traffic-profile":
        result = await runTrafficProfileJob(startedAt, TIME_BUDGET_MS);
        break;
      case "insights": {
        const insightsResult = await runDailyInsightsJob(startedAt, TIME_BUDGET_MS, tracker);
        result = {
          processed: insightsResult.assessedIssuesCount,
          remaining: insightsResult.remaining,
          partial: insightsResult.partial,
          failed: 0,
        };
        break;
      }
      case "repair-windows": {
        const rwResult = await runRepairWindowsJob(startedAt, TIME_BUDGET_MS, tracker);
        result = {
          processed: rwResult.processed,
          remaining: rwResult.remaining,
          partial: rwResult.partial,
          failed: rwResult.failed,
          firstError: rwResult.firstError,
          skipped: rwResult.skipped,
        };
        break;
      }
      case "geocode-backfill": {
        const geoResult = await runGeocodeBackfillJob(startedAt, TIME_BUDGET_MS, tracker);
        result = {
          processed: geoResult.processed,
          remaining: geoResult.remaining,
          partial: geoResult.partial,
          failed: 0,
        };
        break;
      }
      case "ai-assess": {
        const assessResult = await runAiAssessJob(startedAt, TIME_BUDGET_MS);
        result = {
          processed: assessResult.processed,
          skipped: assessResult.skipped,
          remaining: assessResult.remaining,
          failed: assessResult.failed,
          firstError: assessResult.firstError,
        };
        break;
      }
      case "notifications": {
        const notifResult = await runNotificationsJob(startedAt);
        result = {
          processed: notifResult.processed,
          skipped: notifResult.skipped,
          failed: notifResult.failed,
          remaining: notifResult.remaining,
          partial: notifResult.partial,
        };
        break;
      }
      case "escalations": {
        const escResult = await runEscalationsJob(startedAt);
        result = {
          processed: escResult.processed,
          skipped: escResult.skipped,
          failed: escResult.failed,
          remaining: escResult.remaining,
          partial: escResult.partial,
        };
        break;
      }
      case "blur": {
        const blurResult = await runBlurJob(startedAt);
        result = {
          processed: blurResult.processed,
          skipped: blurResult.skipped,
          failed: blurResult.failed,
          remaining: blurResult.remaining,
          partial: blurResult.partial,
        };
        break;
      }
      case "retention": {
        const retResult = await runRetentionJob(startedAt);
        result = {
          processed: retResult.processed,
          skipped: retResult.skipped,
          failed: retResult.failed,
          remaining: retResult.remaining,
          partial: retResult.partial,
        };
        break;
      }
      case "storage": {
        const storeResult = await runStorageJob();
        result = {
          processed: storeResult.processed,
          skipped: 0,
          failed: 0,
          remaining: 0,
          partial: false,
        };
        break;
      }
      default:
        throw new Error(`Unknown job: ${String(name)}`);
    }

    return { job: name, ...result, durationMs: Date.now() - startedAt };
  })();

  try {
    const finalResult = await Promise.race([jobPromise, timeoutPromise]);
    console.log(
      `[jobs] Job '${name}' completed in ${finalResult.durationMs}ms (processed: ${finalResult.processed}, remaining: ${finalResult.remaining ?? 0}, partial: ${finalResult.partial ?? false})`
    );
    return finalResult;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
