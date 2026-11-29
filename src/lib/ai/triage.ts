import "server-only";
import { loadImageForLlm } from "./images";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { runAi } from "./run";
import { formatAiEngineName } from "./engineName";
import { LlmAdapter } from "@/lib/external/llm/types";
import { recomputeIssuePriority } from "@/lib/jobs/priorityRecompute";

export const g1TriageSchema = z.object({
  category: z.enum([
    "POTHOLES",
    "DRAINAGE",
    "WATERLOGGING",
    "STREETLIGHTS",
    "SIDEWALKS",
    "FOOTPATH",
    "TRAFFIC_SIGNS",
    "ROAD_CUT",
    "TREE_FALL",
    "GRAFFITI",
    "TRASH",
    "OTHER",
    "unknown",
  ]),
  shows_reported_defect: z.enum(["yes", "no", "unclear"]).default("unclear"),
  scene: z.enum(["road", "indoor", "screen", "other"]).default("road"),
  size_class: z.enum(["small", "medium", "large", "unknown"]),
  lane_position: z.enum(["wheel_path", "edge", "footpath", "unknown"]),
  water_present: z.enum(["yes", "no", "unknown"]),
  recapture_suspected: z.enum(["yes", "no", "unknown"]),
  faces_or_plates: z.enum(["yes", "no", "unknown"]),
  confidence: z.number().min(0).max(1),
  is_fallback: z.boolean().optional().default(false),
});

export type G1TriageResult = z.infer<typeof g1TriageSchema>;

export const g1JsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: [
    "category",
    "shows_reported_defect",
    "scene",
    "size_class",
    "lane_position",
    "water_present",
    "recapture_suspected",
    "faces_or_plates",
    "confidence",
  ],
  properties: {
    category: {
      type: "string",
      enum: [
        "POTHOLES",
        "DRAINAGE",
        "WATERLOGGING",
        "STREETLIGHTS",
        "SIDEWALKS",
        "FOOTPATH",
        "TRAFFIC_SIGNS",
        "ROAD_CUT",
        "TREE_FALL",
        "GRAFFITI",
        "TRASH",
        "OTHER",
        "unknown",
      ],
    },
    shows_reported_defect: {
      type: "string",
      enum: ["yes", "no", "unclear"],
    },
    scene: {
      type: "string",
      enum: ["road", "indoor", "screen", "other"],
    },
    size_class: {
      type: "string",
      enum: ["small", "medium", "large", "unknown"],
    },
    lane_position: {
      type: "string",
      enum: ["wheel_path", "edge", "footpath", "unknown"],
    },
    water_present: {
      type: "string",
      enum: ["yes", "no", "unknown"],
    },
    recapture_suspected: {
      type: "string",
      enum: ["yes", "no", "unknown"],
    },
    faces_or_plates: {
      type: "string",
      enum: ["yes", "no", "unknown"],
    },
    confidence: {
      type: "number",
      minimum: 0,
      maximum: 1,
    },
  },
};

export interface ProcessG1TriageOptions {
  adapters?: LlmAdapter[];
}

/**
 * Executes G1 photo triage on a Report:
 * 1. Sends photo evidence and reporter's chosen category to LLM provider chain.
 * 2. Stores result in Report.aiTriage.
 * 3. Flags for desk review if category disagrees (never auto-changes category).
 * 4. Sets "needs one extra verifier" if recapture_suspected = yes.
 * 5. Feeds size_class to Issue.sizeClass if empty and recomputes priority.
 */
export async function processG1Triage(
  reportId: string,
  options?: ProcessG1TriageOptions
): Promise<G1TriageResult | null> {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    include: { issue: true },
  });

  if (!report || !report.issue) {
    return null;
  }

  const reportedCategory = String(report.issue.category || "unknown");

  // Load the evidence photo (data URI or our own Supabase storage URL)
  const image = await loadImageForLlm(report.photoUrl);
  const images = image ? [image] : undefined;

  const runResult = await runAi<G1TriageResult>({
    feature: "G1",
    promptVer: "g1-v1",
    jsonSchema: g1JsonSchema,
    schema: g1TriageSchema,
    systemPrompt: `You are an expert civic infrastructure vision analyst triaging citizen-submitted road defect photos.
Analyze the photo carefully and answer structured questions:
1. scene: Is the photo taken outdoors on a road or roadside ("road"), indoors ("indoor"), displaying a screen or printed picture ("screen"), or another non-road environment ("other")?
2. shows_reported_defect: Does the photo actually show the reported issue (${reportedCategory})? Answer "yes" if the defect is visible, "no" if absent or clearly not shown, or "unclear" if blurry/dark/ambiguous.
3. category: Which specific defect is visible? If no road defect is shown or the reported defect is absent/unclear, choose "unknown".
4. size_class: "small", "medium", "large", or "unknown".
5. lane_position: "wheel_path", "edge", "footpath", or "unknown".
6. water_present: "yes", "no", or "unknown".
7. recapture_suspected: "yes" if the image appears to be a photo of a screen, monitor, or printed photograph, otherwise "no".
8. faces_or_plates: "yes" if human faces or vehicle license plates are visible, otherwise "no".
9. confidence: Float between 0.0 and 1.0 indicating confidence in your assessment.`,
    userPrompt: `Reporter's selected category: "${reportedCategory}".
Examine the attached photo:
- Determine if the photo shows a road/roadside scene or an indoor/screen scene (scene: road|indoor|screen|other).
- Explicitly determine whether the photo shows the reported defect ("${reportedCategory}") (shows_reported_defect: yes|no|unclear).
- If the defect is not visible or the scene is not a road, set category to "unknown" and shows_reported_defect to "no".`,
    images,
    inputPayload: {
      reportId: report.id,
      category: reportedCategory,
      photoSha256: report.photoSha256,
    },
    adapters: options?.adapters,
  });

  const triageData = runResult.data;
  const isFallback = Boolean(
    runResult.provider === "rules" ||
    runResult.model.startsWith("rules") ||
    triageData.is_fallback
  );

  // 1. Store in Report.aiTriage with engine, execution time, and fallback marker
  const triagedAt = new Date().toISOString();
  await prisma.report.update({
    where: { id: report.id },
    data: {
      aiTriage: {
        ...triageData,
        is_fallback: isFallback,
        _engine: formatAiEngineName(runResult.provider, runResult.model),
        _triagedAt: triagedAt,
        _isFallback: isFallback,
      } as unknown as Prisma.InputJsonValue,
    },
  });

  // When result came from rules fallback, do NOT raise category-mismatch, indoor, or recapture flags,
  // and do NOT write AI_FLAGGED_* ActionLog entries.
  if (!isFallback) {
    // 2. Category disagreement / unknown check (flag for desk review, NEVER auto-change category)
    const categoryDiffers =
      triageData.category !== "unknown" &&
      triageData.category.toUpperCase() !== reportedCategory.toUpperCase();

    const isUnknownMismatch =
      triageData.category === "unknown" ||
      triageData.shows_reported_defect === "no";

    const isIndoor = triageData.scene === "indoor";
    const recaptureSuspected =
      triageData.recapture_suspected === "yes" ||
      triageData.scene === "screen";

    const issueUpdates: Record<string, unknown> = {};

    if (categoryDiffers) {
      issueUpdates.needsDuplicateReview = true;
      await prisma.actionLog.create({
        data: {
          issueId: report.issue.id,
          actorId: "system",
          action: "AI_FLAGGED_CATEGORY_MISMATCH",
          reportId: report.id,
          note: `AI photo triage suggested "${triageData.category}" (differs from reported "${reportedCategory}") with confidence ${triageData.confidence.toFixed(2)} — flagged for desk review.`,
        },
      }).catch(() => {});
    } else if (isUnknownMismatch) {
      issueUpdates.needsDuplicateReview = true;
      await prisma.actionLog.create({
        data: {
          issueId: report.issue.id,
          actorId: "system",
          action: "AI_FLAGGED_CATEGORY_MISMATCH",
          reportId: report.id,
          note: `Photo does not show a ${reportedCategory} — desk review`,
        },
      }).catch(() => {});
    }

    // Flag indoor scenes
    if (isIndoor) {
      issueUpdates.needsDuplicateReview = true;
      const currentHazard = (issueUpdates.hazardFlag as string | undefined) ?? report.issue.hazardFlag ?? "";
      if (!currentHazard.includes("INDOOR_SCENE")) {
        issueUpdates.hazardFlag = currentHazard ? `${currentHazard},INDOOR_SCENE` : "INDOOR_SCENE";
      }
      await prisma.actionLog.create({
        data: {
          issueId: report.issue.id,
          actorId: "system",
          action: "AI_FLAGGED_INDOOR_SCENE",
          reportId: report.id,
          note: "Photo shows an indoor scene, not outdoor road infrastructure — flagged for desk review.",
        },
      }).catch(() => {});
    }

    // 3. Recapture suspected check (or screen scene) -> sets "needs one extra verifier"
    if (recaptureSuspected) {
      const currentHazard = (issueUpdates.hazardFlag as string | undefined) ?? report.issue.hazardFlag ?? "";
      if (!currentHazard.includes("NEEDS_EXTRA_VERIFIER")) {
        issueUpdates.hazardFlag = currentHazard ? `${currentHazard},NEEDS_EXTRA_VERIFIER` : "NEEDS_EXTRA_VERIFIER";
      }
      await prisma.actionLog.create({
        data: {
          issueId: report.issue.id,
          actorId: "system",
          action: "AI_RECAPTURE_FLAGGED",
          reportId: report.id,
          note: triageData.scene === "screen"
            ? "AI detected screen photo — requirement set: needs one extra verifier."
            : "AI detected suspected recapture/screen-photo — requirement set: needs one extra verifier.",
        },
      }).catch(() => {});
    }

    // 4. Size class feeds S only when the reporter left it empty
    // Photo flags change evidence confidence, so the index must be recomputed.
    let shouldRecomputePriority = isUnknownMismatch || isIndoor || recaptureSuspected;
    if (!report.issue.sizeClass && triageData.size_class !== "unknown") {
      issueUpdates.sizeClass = triageData.size_class;
      shouldRecomputePriority = true;
    }

    if (!report.issue.lanePosition && triageData.lane_position !== "unknown") {
      issueUpdates.lanePosition = triageData.lane_position;
      shouldRecomputePriority = true;
    }

    if (Object.keys(issueUpdates).length > 0) {
      await prisma.issue.update({
        where: { id: report.issue.id },
        data: issueUpdates,
      });
    }

    if (shouldRecomputePriority) {
      await recomputeIssuePriority(report.issue.id).catch(() => {});
    }
  }

  return { ...triageData, is_fallback: isFallback };
}

/**
 * Processes an enqueued G1 AiJob by targetId (Issue or Report).
 */
export interface ProcessJobOutcome {
  ok: boolean;
  error?: string;
  skipped?: string;
}

/**
 * Processes an enqueued G1 AiJob by targetId (Issue or Report).
 */
export async function processG1Job(jobId: string, options?: ProcessG1TriageOptions): Promise<ProcessJobOutcome> {
  const job = await prisma.aiJob.findUnique({
    where: { id: jobId },
  });

  if (!job) return { ok: false, error: `Job ${jobId} not found` };

  await prisma.aiJob.update({
    where: { id: jobId },
    data: { status: "processing", attempts: { increment: 1 } },
  });

  try {
    // targetId could be reportId or issueId
    let reportId = job.targetId;
    const report = await prisma.report.findUnique({ where: { id: reportId } });
    if (!report) {
      // Look for latest report on issue
      const issueReport = await prisma.report.findFirst({
        where: { issueId: job.targetId },
        orderBy: { createdAt: "desc" },
      });
      if (issueReport) {
        reportId = issueReport.id;
      } else {
        // Target report/issue no longer exists: mark skipped with no retry and move on (not an error)
        await prisma.aiJob.update({
          where: { id: jobId },
          data: { status: "skipped", attempts: 3 },
        });
        return { ok: true, skipped: "target_deleted" };
      }
    }

    const result = await processG1Triage(reportId, options);
    if (result) {
      if (result.is_fallback) {
        // Leave the AiJob retryable (status queued, attempts incremented)
        // so the photo is checked by real AI on a later run, up to 3 attempts.
        if (job.attempts + 1 >= 3) {
          await prisma.aiJob.update({
            where: { id: jobId },
            data: { status: "failed", attempts: 3 },
          });
        } else {
          await prisma.aiJob.update({
            where: { id: jobId },
            data: { status: "queued" },
          });
        }
        return { ok: true, skipped: "fallback_left_queued" };
      }

      await prisma.aiJob.update({
        where: { id: jobId },
        data: { status: "completed" },
      });
      return { ok: true };
    } else {
      await prisma.aiJob.update({
        where: { id: jobId },
        data: { status: "skipped", attempts: 3 },
      });
      return { ok: true, skipped: "target_deleted" };
    }
  } catch (err) {
    console.error("[ai-queue] job failed", jobId, err);
    await prisma.aiJob.update({
      where: { id: jobId },
      data: { status: "failed" },
    });
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
