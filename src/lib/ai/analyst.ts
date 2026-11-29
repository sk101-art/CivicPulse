import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { runAi } from "@/lib/ai/run";
import { getRulesFallback } from "@/lib/ai/providers/rules";
import { getFlowSegment } from "@/lib/external/tomtom";
import { Status } from "@prisma/client";
import { computeInputHash } from "@/lib/ai/run";
import { formatDateTimeIST } from "@/lib/time/ist";
import { formatAiEngineName, engineFromAiRunModel, RULES_ENGINE, UNKNOWN_ENGINE } from "@/lib/ai/engineName";
import { loadClaimGapData } from "@/lib/issues/claimGapData";
import { triageEvidenceSignals } from "@/lib/ai/triageSignals";
import { PROFILE_LOGIC_VERSION } from "@/lib/traffic/profile";

export const NOT_ASSESSED_ENGINE = "Not assessed";

export { formatAiEngineName };

interface AssessEnrichmentIssue {
  category: string;
  reports?: Array<{
    role: string;
    aiTriage: unknown;
    photoUrl: string | null;
    createdAt: Date;
  }>;
  auditTasks?: Array<{
    status: string;
    createdAt: Date;
    votes: Array<{ observed: string }>;
  }>;
}

// Quota constants (Free tier budget protection)
export const MAX_ANALYST_DAILY_CALLS = 250;
export const MAX_ANALYST_MONTHLY_CALLS = 7500;
const ANALYST_PROVIDER = "ai_analyst";
const ANALYST_DAILY_PROVIDER = "ai_analyst_daily";

export async function tryIncrementAnalystQuota(): Promise<boolean> {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const currentDay = new Date().toISOString().slice(0, 10);

  try {
    // Check daily cap
    const daily = await prisma.apiUsage.findUnique({
      where: {
        provider_month: {
          provider: ANALYST_DAILY_PROVIDER,
          month: currentDay,
        },
      },
      select: { count: true },
    });
    if (daily && daily.count >= MAX_ANALYST_DAILY_CALLS) {
      return false;
    }

    // Check monthly cap
    const monthly = await prisma.apiUsage.findUnique({
      where: {
        provider_month: {
          provider: ANALYST_PROVIDER,
          month: currentMonth,
        },
      },
      select: { count: true },
    });
    if (monthly && monthly.count >= MAX_ANALYST_MONTHLY_CALLS) {
      return false;
    }

    // Increment both
    await prisma.$transaction([
      prisma.apiUsage.upsert({
        where: { provider_month: { provider: ANALYST_DAILY_PROVIDER, month: currentDay } },
        create: { provider: ANALYST_DAILY_PROVIDER, month: currentDay, count: 1 },
        update: { count: { increment: 1 } },
      }),
      prisma.apiUsage.upsert({
        where: { provider_month: { provider: ANALYST_PROVIDER, month: currentMonth } },
        create: { provider: ANALYST_PROVIDER, month: currentMonth, count: 1 },
        update: { count: { increment: 1 } },
      }),
    ]);

    return true;
  } catch {
    // Fallback gracefully on DB failure
    return true;
  }
}

// 1. G-ASSESS Schemas & Method
export const AssessOutputSchema = z.object({
  dataContext: z.record(z.string(), z.unknown()).optional(),
  summary: z.string(),
  priorityAdjustmentRecommended: z.number().min(-10).max(10),
  reasoning: z.string(),
  keyRisks: z.array(z.string()),
  suggestedAction: z.string(),
  engine: z.string().optional(),
  time: z.string().optional(),
  flags: z.array(z.string()).optional(),
  status: z.string().optional(),
  triage: z
    .object({
      result: z.string(),
      engine: z.string(),
      time: z.string(),
      flags: z.array(z.string()),
      status: z.string(),
    })
    .optional(),
  fixCheck: z
    .object({
      result: z.string(),
      engine: z.string(),
      time: z.string(),
      flags: z.array(z.string()),
      status: z.string(),
    })
    .optional(),
  auditAssist: z
    .object({
      result: z.string(),
      engine: z.string(),
      time: z.string(),
      flags: z.array(z.string()),
      status: z.string(),
    })
    .optional(),
});
export type AssessOutput = z.infer<typeof AssessOutputSchema>;

export const assessJsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "priorityAdjustmentRecommended", "reasoning", "keyRisks", "suggestedAction"],
  properties: {
    summary: { type: "string" },
    priorityAdjustmentRecommended: { type: "number", minimum: -10, maximum: 10 },
    reasoning: { type: "string" },
    keyRisks: {
      type: "array",
      items: { type: "string" },
    },
    suggestedAction: { type: "string" },
  },
};

export interface AssessIssueResult {
  output: AssessOutput;
  cached: boolean;
}

interface StageEngines {
  triage: string;
  triageRunAt?: Date;
  fixCheck: string;
  fixCheckRunAt?: Date;
}

/**
 * Engine and run timestamp that produced a stored G1/G2 aiTriage payload:
 * the `_engine` and `_triagedAt` tag written alongside it,
 * else the AiRun recorded for the same input hash, else "Unknown engine". Never assumed.
 */
async function resolveStageEngine(
  aiTriage: unknown,
  feature: "G1" | "G2",
  promptVer: string,
  inputPayload: Record<string, unknown>
): Promise<{ engine: string; runAt?: Date }> {
  if (!aiTriage || typeof aiTriage !== "object") return { engine: UNKNOWN_ENGINE };
  const t = aiTriage as Record<string, unknown>;
  const tagged = t._engine;
  const triagedAtStr = typeof t._triagedAt === "string" ? t._triagedAt : undefined;
  let runAt = triagedAtStr ? new Date(triagedAtStr) : undefined;
  let engine = typeof tagged === "string" && tagged.trim() ? tagged : undefined;

  if (!engine || !runAt) {
    try {
      const run = await prisma.aiRun.findFirst({
        where: { feature, inputHash: computeInputHash(feature, promptVer, inputPayload) },
        orderBy: { createdAt: "desc" },
        select: { model: true, createdAt: true },
      });
      if (!engine && run?.model) {
        engine = engineFromAiRunModel(run.model);
      }
      if (!runAt && run?.createdAt) {
        runAt = run.createdAt;
      }
    } catch {
      // ignore
    }
  }

  return {
    engine: engine || UNKNOWN_ENGINE,
    runAt,
  };
}

interface StageEngineReport {
  id: string;
  role: string;
  photoSha256: string;
  aiTriage: unknown;
}

async function resolveStageEngines(issue: {
  id: string;
  category: unknown;
  reports?: StageEngineReport[];
}): Promise<StageEngines> {
  const reports = issue.reports ?? [];
  const category = String(issue.category);
  const originalReport = reports.find((r) => r.role === "REPORT") || reports[0];
  const claimReport = reports.find((r) => r.role === "CLAIM_FIX");

  // Payload shapes must match processG1Triage / processG2FixCheck exactly for the hash lookup.
  const emptyStage: { engine: string; runAt?: Date } = { engine: UNKNOWN_ENGINE };
  const [triageRes, fixCheckRes] = await Promise.all([
    originalReport
      ? resolveStageEngine(originalReport.aiTriage, "G1", "g1-v1", {
          reportId: originalReport.id,
          category,
          photoSha256: originalReport.photoSha256,
        })
      : Promise.resolve(emptyStage),
    claimReport
      ? resolveStageEngine(claimReport.aiTriage, "G2", "g2-v1", {
          claimReportId: claimReport.id,
          originalReportId: originalReport?.id,
          issueId: issue.id,
          category,
          claimPhotoSha256: claimReport.photoSha256,
          originalPhotoSha256: originalReport?.photoSha256,
        })
      : Promise.resolve(emptyStage),
  ]);
  return {
    triage: triageRes.engine,
    triageRunAt: triageRes.runAt,
    fixCheck: fixCheckRes.engine,
    fixCheckRunAt: fixCheckRes.runAt,
  };
}

function roadClassLabel(rc: string | null | undefined): string {
  if (!rc) return "local road";
  const n = rc.trim().toUpperCase();
  if (n === "FRC0" || n === "TRUNK" || n === "MOTORWAY") return "motorway/trunk road";
  if (n === "FRC1" || n === "PRIMARY") return "primary arterial road";
  if (n === "FRC2" || n === "SECONDARY") return "secondary road";
  if (n === "FRC3" || n === "TERTIARY") return "tertiary road";
  if (n === "FRC4" || n === "FRC5" || n === "RESIDENTIAL") return "residential road";
  if (n === "FRC6" || n === "FRC7" || n === "SERVICE" || n === "UNCLASSIFIED") return "service/unclassified road";
  return rc.toLowerCase().replace(/_/g, " ");
}

function enrichAssessOutput(
  issue: AssessEnrichmentIssue,
  rawOutput: AssessOutput,
  engine: string,
  assessedAt: Date,
  stageEngines: StageEngines
): AssessOutput {
  // 1. G1 Photo Triage
  const reportReport = issue.reports?.find((r) => r.role === "REPORT") || issue.reports?.[0];
  let triageMeta: {
    result: string;
    engine: string;
    time: string;
    flags: string[];
    status: string;
  };

  if (reportReport?.aiTriage && typeof reportReport.aiTriage === "object") {
    const t = reportReport.aiTriage as Record<string, unknown>;
    const isFallback = Boolean(
      t.is_fallback ||
      t._isFallback ||
      t._engine === RULES_ENGINE ||
      stageEngines.triage === RULES_ENGINE
    );

    const flags: string[] = [];
    if (!isFallback) {
      if (typeof t.category === "string" && t.category !== "unknown" && t.category.toUpperCase() !== issue.category.toUpperCase()) {
        flags.push(`Category mismatch: suggested "${t.category}" vs reported "${issue.category}"`);
      }
      if (t.category === "unknown" || t.shows_reported_defect === "no") {
        flags.push("Photo doesn't show the reported issue");
      }
      if (t.scene === "indoor") {
        flags.push("Indoor scene (not road/roadside)");
      }
      if (t.scene === "screen" || t.recapture_suspected === "yes") {
        flags.push("Recapture/screen photo suspected (extra verifier required)");
      }
      if (t.scene === "other") {
        flags.push("Non-road scene detected");
      }
      if (typeof t.confidence === "number" && t.confidence < 0.7) {
        flags.push(`Low confidence (${Math.round(t.confidence * 100)}%)`);
      }
    }

    const runAt = (typeof t._triagedAt === "string" ? new Date(t._triagedAt) : undefined) || stageEngines.triageRunAt;

    triageMeta = {
      result: isFallback
        ? "AI unavailable — photo not checked yet"
        : `Category: ${t.category || issue.category}, Size: ${t.size_class || "medium"}, Lane: ${t.lane_position || "curb"}`,
      engine: isFallback ? RULES_ENGINE : stageEngines.triage,
      time: runAt ? formatDateTimeIST(runAt) : formatDateTimeIST(reportReport.createdAt),
      flags,
      status: isFallback ? "unavailable" : "completed",
    };
  } else if (!reportReport?.photoUrl) {
    triageMeta = {
      result: "No photo to check",
      engine: "N/A",
      time: "N/A",
      flags: [],
      status: "no-photo",
    };
  } else {
    triageMeta = {
      result: "AI check pending",
      engine: "AI Pipeline",
      time: "Pending",
      flags: [],
      status: "pending",
    };
  }

  // 2. G2 Fix Check
  const claimReport = issue.reports?.find((r) => r.role === "CLAIM_FIX");
  let fixCheckMeta: {
    result: string;
    engine: string;
    time: string;
    flags: string[];
    status: string;
  } | undefined;

  if (claimReport) {
    if (claimReport.aiTriage && typeof claimReport.aiTriage === "object") {
      const fc = claimReport.aiTriage as Record<string, unknown>;
      const flags: string[] = [];
      if (fc.defect_still_visible === "yes") {
        flags.push("Defect still visible in claim photo");
      }
      if (fc.same_location === "no") {
        flags.push("Location mismatch in repair photo");
      }
      if (typeof fc.confidence === "number" && fc.confidence < 0.7) {
        flags.push(`Low confidence (${Math.round(fc.confidence * 100)}%)`);
      }
      fixCheckMeta = {
        result: `Same location: ${fc.same_location}, Defect visible: ${fc.defect_still_visible}`,
        engine: stageEngines.fixCheck,
        time: ((typeof fc._triagedAt === "string" ? new Date(fc._triagedAt) : undefined) || stageEngines.fixCheckRunAt) ? formatDateTimeIST(((typeof fc._triagedAt === "string" ? new Date(fc._triagedAt) : undefined) || stageEngines.fixCheckRunAt)!) : formatDateTimeIST(claimReport.createdAt),
        flags,
        status: stageEngines.fixCheck === RULES_ENGINE ? "unavailable" : "completed",
      };
    } else {
      fixCheckMeta = {
        result: "AI check pending",
        engine: "AI Pipeline",
        time: "Pending",
        flags: [],
        status: "pending",
      };
    }
  }

  // 3. G-AUDIT-ASSIST
  const auditTask = issue.auditTasks?.[0];
  let auditAssistMeta: {
    result: string;
    engine: string;
    time: string;
    flags: string[];
    status: string;
  } | undefined;

  if (auditTask) {
    const votes = auditTask.votes || [];
    const damaged = votes.filter((v) => v.observed === "DAMAGED").length;
    const intact = votes.filter((v) => v.observed === "INTACT").length;
    const flags: string[] = [];
    if (damaged > 0 && intact > 0) {
      flags.push("Mixed citizen audit votes; inspector review advised");
    }
    auditAssistMeta = {
      result: `Audit votes: ${intact} intact, ${damaged} damaged (${auditTask.status})`,
      engine,
      time: formatDateTimeIST(auditTask.createdAt),
      flags,
      status: "completed",
    };
  }

  const assessFlags: string[] = [];
  if (rawOutput.priorityAdjustmentRecommended !== 0) {
    assessFlags.push(
      `Priority adjustment ${rawOutput.priorityAdjustmentRecommended > 0 ? "+" : ""}${rawOutput.priorityAdjustmentRecommended} recommended`
    );
  }

  return {
    ...rawOutput,
    engine,
    time: formatDateTimeIST(assessedAt),
    flags: assessFlags,
    status: engine === RULES_ENGINE ? "unavailable" : "completed",
    triage: triageMeta,
    fixCheck: fixCheckMeta,
    auditAssist: auditAssistMeta,
  };
}

export async function assessIssue(
  issueId: string,
  options?: { skipCache?: boolean }
): Promise<AssessOutput> {
  const res = await assessIssueWithMeta(issueId, options);
  return res.output;
}

export async function assessIssueWithMeta(
  issueId: string,
  options?: { skipCache?: boolean }
): Promise<AssessIssueResult> {
  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    select: {
      id: true,
      category: true,
      priority: true,
      lat: true,
      lng: true,
      address: true,
      sizeClass: true,
      lanePosition: true,
      deteriorationRisk: true,
      deteriorationScore: true,
      expectedDaysToWorsen: true,
      contractorName: true,
      segment: {
        select: {
          roadClass: true,
          busesPerHour: true,
          name: true,
        },
      },
      trafficProfiles: {
        where: { logicVersion: { gte: PROFILE_LOGIC_VERSION } },
        select: { delayRatio: true, hour: true, dayType: true, source: true, fetchedAt: true },
      },
      reports: {
        select: { id: true, photoUrl: true, photoSha256: true, note: true, role: true, aiTriage: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      },
      auditTasks: {
        select: { id: true, kind: true, status: true, votes: true, createdAt: true },
      },
    },
  });

  if (!issue) {
    throw new Error(`Issue not found: ${issueId}`);
  }

  // A report whose photos the AI found do not show the reported defect is not a basis for any
  // condition, traffic or deterioration assessment: say so instead of modelling a non-issue.
  const evidence = (issue.reports ?? []).filter((r) => r.role === "REPORT" || r.role === "CONFIRM");
  if (
    evidence.length > 0 &&
    evidence.every((r) => triageEvidenceSignals(r.aiTriage).showsReportedIssue === false)
  ) {
    const category = String(issue.category).replace(/_/g, " ").toLowerCase();
    const notAssessed: AssessOutput = {
      summary: `Not assessed: AI photo triage found that the submitted photo does not show a ${category} problem.`,
      priorityAdjustmentRecommended: 0,
      reasoning:
        "No traffic, weather or deterioration analysis is produced for a report whose photo does not show the reported defect.",
      keyRisks: [],
      suggestedAction: "Review the photo: reject the report, or ask the reporter for a clear on-site photo before confirming.",
    };
    const enriched = enrichAssessOutput(issue, notAssessed, NOT_ASSESSED_ENGINE, new Date(), await resolveStageEngines(issue));
    return {
      output: {
        ...enriched,
        status: "unavailable",
        dataContext: {
          traffic: "not used: photo does not show the reported issue",
          deterioration: "not assessed",
          profileSources: [],
          profileFetchedAt: null,
        },
      },
      cached: false,
    };
  }

  // Missing telemetry is unknown, never a measured zero or a default score.
  const profiles = issue.trafficProfiles ?? [];
  const peakDelayPct = profiles.length
    ? Math.round(Math.max(...profiles.map((p) => p.delayRatio)) * 100)
    : null;
  const flow = await getFlowSegment(issue.lat, issue.lng).catch(() => null);
  const liveCongestionPct = flow && flow.freeFlowSpeed > 0
    ? Math.max(0, Math.round(((flow.freeFlowSpeed - flow.currentSpeed) / flow.freeFlowSpeed) * 100))
    : null;
  const busesPerHour = issue.segment?.busesPerHour ?? null;
  const detScore = issue.deteriorationScore ?? null;
  const priority = issue.priority ?? null;
  const known = (value: number | null, suffix = "") => value === null ? "Not available" : `${value}${suffix}`;

  const inputPayload = {
    issueId: issue.id,
    category: issue.category,
    priority: priority === null ? null : Math.round(priority),
    sizeClass: issue.sizeClass ?? null,
    lanePosition: issue.lanePosition ?? null,
    deteriorationScore: detScore,
    expectedDaysToWorsen: issue.expectedDaysToWorsen,
    busesPerHour,
    liveCongestionPct,
    peakDelayPct,
    provenance: {
      priority: "CivicPulse recorded priority score",
      deterioration: detScore === null ? "unavailable" : "CivicPulse model estimate, not a field measurement",
      traffic: flow ? "TomTom flow response (may be cached up to 15 minutes)" : "unavailable",
      profileSources: [...new Set(profiles.map((p) => p.source))],
      profileFetchedAt: profiles.map((p) => p.fetchedAt?.toISOString()).filter(Boolean).sort().at(-1) ?? null,
    },
    roadName: issue.address || issue.segment?.name || "Corridor Segment",
    roadClass: issue.segment?.roadClass || "",
    contractorName: issue.contractorName,
  };

  const factsForGrounding = [
    inputPayload,
    // Output schema constants: signed adjustment range and score denominator.
    // All observations must come from the actual snapshot above.
    "0", "100", "-10", "-9", "-8", "-7", "-6", "-5", "-4", "-3", "-2", "-1",
  ];

  // Check cache hit before consuming quota or calling LLM
  const inputHash = computeInputHash("G-ASSESS", "v1.3", inputPayload);
  if (!options?.skipCache) {
    const cachedRun = await prisma.aiRun.findFirst({
      where: {
        feature: "G-ASSESS",
        inputHash,
        valid: true,
        NOT: { model: { startsWith: "rules" } },
      },
      orderBy: { createdAt: "desc" },
    });

    if (cachedRun && cachedRun.output) {
      const parsed = AssessOutputSchema.safeParse(cachedRun.output);
      if (parsed.success) {
        const engine = engineFromAiRunModel(cachedRun.model);

        // Update aiAssessedAt and aiInputHash on Issue for fast, persistent selection
        await prisma.issue
          .update({
            where: { id: issue.id },
            data: {
              aiAssessedAt: cachedRun.createdAt,
              aiInputHash: inputHash,
            },
          })
          .catch(() => {});

        return {
          output: { ...enrichAssessOutput(issue, parsed.data, engine, cachedRun.createdAt, await resolveStageEngines(issue)), dataContext: inputPayload.provenance },
          cached: true,
        };
      }
    }
  }

  const quotaOk = await tryIncrementAnalystQuota();
  if (!quotaOk) {
    const fallback = getRulesFallback("G-ASSESS", inputPayload) as AssessOutput;
    return {
      output: { ...enrichAssessOutput(issue, fallback, RULES_ENGINE, new Date(), await resolveStageEngines(issue)), dataContext: inputPayload.provenance },
      cached: false,
    };
  }

  const prompt = `Assess civic issue ${issue.id} (${issue.category}):
- Location: ${inputPayload.roadName}
- Pavement Deterioration Score: ${known(detScore, "/100")}
- Priority Index: ${known(priority)}
- Road Class: ${roadClassLabel(issue.segment?.roadClass)} — ${issue.segment?.name || issue.address || "segment"} (${known(busesPerHour, " buses/h")})
- Live Congestion: ${known(liveCongestionPct, "% slower than free-flow")}
- Historical Peak Delay: ${known(peakDelayPct, "%")} (profile sources: ${inputPayload.provenance.profileSources.join(", ") || "unavailable"})
Treat null/missing readings as unavailable. Estimates and historical profiles are not live observations. Never infer rain, traffic, contractor or deterioration facts that are absent.
Recommend a priority adjustment (-10 to +10), summarize risks, and suggest actionable desk next steps.`;

  const aiResult = await runAi<AssessOutput>({
    feature: "G-ASSESS",
    promptVer: "v1.3",
    userPrompt: prompt,
    schema: AssessOutputSchema,
    jsonSchema: assessJsonSchema,
    inputPayload,
    factsForGrounding,
    skipCache: options?.skipCache,
  });

  // Persist aiAssessedAt and aiInputHash on Issue when assessment is performed
  await prisma.issue
    .update({
      where: { id: issue.id },
      data: {
        aiAssessedAt: new Date(),
        aiInputHash: inputHash,
      },
    })
    .catch(() => {});

  const engine = formatAiEngineName(aiResult.provider, aiResult.model);
  return {
    output: { ...enrichAssessOutput(issue, aiResult.data, engine, new Date(), await resolveStageEngines(issue)), dataContext: inputPayload.provenance },
    cached: aiResult.cached,
  };
}

// 2. G-BRIEF Schemas & Method
export const WardBriefSchema = z.object({
  wardCode: z.string(),
  wardName: z.string(),
  headline: z.string(),
  brief: z.string(),
  recommendedActions: z.array(z.string()),
  engine: z.string().optional(),
});
export type WardBriefOutput = z.infer<typeof WardBriefSchema>;

export const briefJsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["wardCode", "wardName", "headline", "brief", "recommendedActions"],
  properties: {
    wardCode: { type: "string" },
    wardName: { type: "string" },
    headline: { type: "string" },
    brief: { type: "string" },
    recommendedActions: {
      type: "array",
      items: { type: "string" },
    },
  },
};

export async function generateWardBrief(
  wardCode: string = "ALL",
  telemetry?: import("@/lib/desk/areaBriefing").AreaBriefingTelemetry
): Promise<WardBriefOutput> {
  const { loadAreaBriefingTelemetry } = await import("@/lib/desk/areaBriefing");
  const data = telemetry ?? (await loadAreaBriefingTelemetry({ wardCode, period: "30d" }));

  const { kpis, scope, overview, hotspots } = data;
  const deterministicSummary =
    kpis.totalActiveIssues === 0
      ? `No active defects are currently recorded in ${scope.wardName} for the selected ${scope.period} period (${kpis.recentlyResolved} verified fixed).`
      : `${scope.wardName} currently has ${kpis.totalActiveIssues} active issue(s), including ${kpis.highCriticalPriority} high/critical priority and ${kpis.slaBreached} SLA-breached ticket(s). ${kpis.awaitingAssignment} issue(s) await assignment.`;

  const deterministicActions =
    data.dispatchSuggestions.length > 0
      ? data.dispatchSuggestions.slice(0, 3).map(
          (s) => `${s.wardLabel} (${s.category}): ${s.eligibleCount} active — ${s.reason}`
        )
      : ["Continue routine corridor patrols and monitor incoming citizen reports."];

  if (kpis.totalActiveIssues === 0) {
    return {
      wardCode: scope.wardCode,
      wardName: scope.wardName,
      headline: `${scope.wardName}: Zero Active Issues`,
      brief: deterministicSummary,
      recommendedActions: deterministicActions,
      engine: RULES_ENGINE,
    };
  }

  const inputPayload = {
    wardCode: scope.wardCode,
    wardName: scope.wardName,
    period: scope.period,
    totalActiveIssues: kpis.totalActiveIssues,
    highCriticalPriority: kpis.highCriticalPriority,
    awaitingAssignment: kpis.awaitingAssignment,
    slaAtRisk: kpis.slaAtRisk,
    slaBreached: kpis.slaBreached,
    recentlyResolved: kpis.recentlyResolved,
    topCategories: overview.categoryDistribution.slice(0, 4),
    topHotspots: hotspots.slice(0, 4).map((h) => ({
      locality: h.locality,
      wardLabel: h.wardLabel,
      issueCount: h.issueCount,
      dominantCategory: h.dominantCategory,
    })),
  };

  const quotaOk = await tryIncrementAnalystQuota();
  if (!quotaOk) {
    return {
      wardCode: scope.wardCode,
      wardName: scope.wardName,
      headline: `${scope.wardName}: ${kpis.totalActiveIssues} Active Issues`,
      brief: deterministicSummary,
      recommendedActions: deterministicActions,
      engine: RULES_ENGINE,
    };
  }

  const prompt = `Synthesize an executive municipal operations briefing for ${scope.wardName} (${scope.wardCode}, period: ${scope.period}).

Authoritative Database Telemetry:
- Total Active Issues: ${kpis.totalActiveIssues}
- High / Critical Priority: ${kpis.highCriticalPriority}
- Awaiting Assignment: ${kpis.awaitingAssignment}
- SLA At Risk: ${kpis.slaAtRisk}
- SLA Breached: ${kpis.slaBreached}
- Recently Resolved: ${kpis.recentlyResolved}
- Category Breakdown: ${overview.categoryDistribution.map((c) => `${c.label}: ${c.count}`).join(", ") || "None"}
- Top Hotspots: ${hotspots.slice(0, 3).map((h) => `${h.locality} (${h.wardLabel}, ${h.issueCount} issues)`).join("; ") || "None"}

Strict Grounding Rules:
Use only the supplied operational records. Do not invent totals, locations, rainfall readings, SLA figures, personnel or agency performance. If the provided dataset contains zero records or missing values, state that limitation explicitly. Do not contradict the supplied metrics.

Provide JSON with:
- wardCode: "${scope.wardCode}"
- wardName: "${scope.wardName}"
- headline: concise operational headline
- brief: 2-3 sentence summary strictly matching the supplied numbers
- recommendedActions: 2-3 actionable recommendations grounded in the supplied categories/hotspots.`;

  try {
    const aiResult = await runAi<WardBriefOutput>({
      feature: "G-BRIEF",
      promptVer: "v2.0",
      userPrompt: prompt,
      schema: WardBriefSchema,
      jsonSchema: briefJsonSchema,
      inputPayload,
    });

    const engine = formatAiEngineName(aiResult.provider, aiResult.model);
    if (engine === RULES_ENGINE || !aiResult.data?.brief) {
      return {
        wardCode: scope.wardCode,
        wardName: scope.wardName,
        headline: `${scope.wardName}: ${kpis.totalActiveIssues} Active Issues`,
        brief: deterministicSummary,
        recommendedActions: deterministicActions,
        engine: RULES_ENGINE,
      };
    }

    return {
      ...aiResult.data,
      wardCode: scope.wardCode,
      wardName: scope.wardName,
      engine,
    };
  } catch {
    return {
      wardCode: scope.wardCode,
      wardName: scope.wardName,
      headline: `${scope.wardName}: ${kpis.totalActiveIssues} Active Issues`,
      brief: deterministicSummary,
      recommendedActions: deterministicActions,
      engine: RULES_ENGINE,
    };
  }
}

// 3. G-AUDIT-ASSIST Schemas & Method
export const AuditAssistSchema = z.object({
  recommendation: z.enum(["ACCEPT_FIX", "REJECT_FIX", "DISPATCH_INSPECTOR"]),
  confidence: z.number().min(0).max(1),
  reasoning: z.string(),
  voteBreakdown: z.object({
    intact: z.number(),
    damaged: z.number(),
    cannotSee: z.number(),
  }),
  engine: z.string().optional(),
});
export type AuditAssistOutput = z.infer<typeof AuditAssistSchema>;

export const auditAssistJsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["recommendation", "confidence", "reasoning", "voteBreakdown"],
  properties: {
    recommendation: {
      type: "string",
      enum: ["ACCEPT_FIX", "REJECT_FIX", "DISPATCH_INSPECTOR"],
    },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    reasoning: { type: "string" },
    voteBreakdown: {
      type: "object",
      additionalProperties: false,
      required: ["intact", "damaged", "cannotSee"],
      properties: {
        intact: { type: "number" },
        damaged: { type: "number" },
        cannotSee: { type: "number" },
      },
    },
  },
};

export async function assistAudit(taskId: string): Promise<AuditAssistOutput> {
  const task = await prisma.auditTask.findUnique({
    where: { id: taskId },
    include: {
      votes: true,
      issue: {
        select: { id: true, contractorName: true, liabilityClauseRef: true },
      },
    },
  });

  const votes = task?.votes || [];
  const inputPayload = {
    taskId,
    votes: votes.map((v) => ({ observed: v.observed, weight: v.weight })),
    contractorName: task?.issue?.contractorName,
  };

  const quotaOk = await tryIncrementAnalystQuota();
  if (!quotaOk) {
    const fallback = getRulesFallback("G-AUDIT-ASSIST", inputPayload) as AuditAssistOutput;
    return { ...fallback, engine: RULES_ENGINE };
  }

  const prompt = `Evaluate citizen blind repair audit for task ${taskId}:
Votes: ${JSON.stringify(inputPayload.votes)}
Recommend ACCEPT_FIX, REJECT_FIX, or DISPATCH_INSPECTOR with confidence and reasoning.`;

  const aiResult = await runAi<AuditAssistOutput>({
    feature: "G-AUDIT-ASSIST",
    promptVer: "v1.2",
    userPrompt: prompt,
    schema: AuditAssistSchema,
    jsonSchema: auditAssistJsonSchema,
    inputPayload,
  });

  const engine = formatAiEngineName(aiResult.provider, aiResult.model);
  return {
    ...aiResult.data,
    engine,
  };
}

// 4. Desk Analyst Chat Schemas & Method
export const ChatOutputSchema = z.object({
  answer: z.string(),
  citedIssueIds: z.array(z.string()),
  suggestedFollowups: z.array(z.string()),
  engine: z.string().optional(),
});
export type ChatOutput = z.infer<typeof ChatOutputSchema>;

export const chatJsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "citedIssueIds", "suggestedFollowups"],
  properties: {
    answer: { type: "string" },
    citedIssueIds: {
      type: "array",
      items: { type: "string" },
    },
    suggestedFollowups: {
      type: "array",
      items: { type: "string" },
    },
  },
};

function calculateMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
}

function formatBestWindow(bw: unknown): string {
  if (!bw) return "Repair window not calculated";
  if (typeof bw === "string") return bw;
  if (typeof bw === "object" && "display" in (bw as Record<string, unknown>)) {
    return String((bw as Record<string, unknown>).display);
  }
  return "Repair window not calculated";
}

export async function askDeskAnalyst(
  query: string,
  contextFilter?: { wardId?: string }
): Promise<ChatOutput> {
  const [
    issues,
    wards,
    issuesWithLifespan,
    contractorReopened,
    contractorTotals,
    statusCounts,
    bandCounts,
    slaBreachedCount,
    claimGap30,
    claimGap90,
    unresolvedCriticalGroups,
  ] = await Promise.all([
    // 1. Top 20 open issues by priority
    prisma.issue.findMany({
      where: {
        status: { in: [Status.OPEN, Status.IN_PROGRESS, Status.CONFIRMED, Status.ASSIGNED, Status.REOPENED_IN_WARRANTY] },
        ...(contextFilter?.wardId ? { wardId: contextFilter.wardId } : {}),
      },
      orderBy: { priority: "desc" },
      take: 20,
      select: {
        id: true,
        category: true,
        priority: true,
        band: true,
        bandOverride: true,
        address: true,
        wardId: true,
        deteriorationScore: true,
        deteriorationRisk: true,
        bestRepairWindow: true,
        contractorName: true,
        segment: { select: { name: true, roadClass: true } },
      },
    }),
    // 2. All wards
    prisma.ward.findMany({
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
    }),
    // 3. Issues with lifespan for repair lifespans
    prisma.issue.findMany({
      where: { lifespanDays: { not: null } },
      select: { lifespanDays: true, wardId: true, contractorName: true },
    }),
    // 4. Contractor reopened in warranty count
    prisma.issue.groupBy({
      by: ["contractorName"],
      where: { status: Status.REOPENED_IN_WARRANTY },
      _count: { id: true },
    }),
    // 5. Contractor total issues count
    prisma.issue.groupBy({
      by: ["contractorName"],
      _count: { id: true },
    }),
    // 6. Counts by status
    prisma.issue.groupBy({
      by: ["status"],
      _count: { id: true },
    }),
    // 7. Counts by band
    prisma.issue.groupBy({
      by: ["band"],
      _count: { id: true },
    }),
    // 8. SLA-breached count
    prisma.issue.count({
      where: { slaBreached: true },
    }),
    // 9. Claim gap data 30 days
    loadClaimGapData(30),
    // 10. Claim gap data 90 days
    loadClaimGapData(90),
    // 11. Unresolved critical issues by ward
    prisma.issue.groupBy({
      by: ["wardId"],
      where: {
        status: { in: [Status.OPEN, Status.IN_PROGRESS, Status.CONFIRMED, Status.ASSIGNED, Status.REOPENED_IN_WARRANTY] },
        band: "CRITICAL",
      },
      _count: { id: true },
    }),
  ]);

  const wardMap = new Map(wards.map((w) => [w.id, w]));

  // 1. Median repair lifespan (city-wide and per-ward)
  const allLifespans = issuesWithLifespan
    .map((i) => i.lifespanDays)
    .filter((d): d is number => d !== null && d !== undefined);
  const cityWideMedianDays = calculateMedian(allLifespans);

  const wardLifespanGroups = new Map<string, number[]>();
  for (const item of issuesWithLifespan) {
    if (item.wardId && item.lifespanDays !== null) {
      const wardName = wardMap.get(item.wardId)?.name || item.wardId;
      if (!wardLifespanGroups.has(wardName)) wardLifespanGroups.set(wardName, []);
      wardLifespanGroups.get(wardName)!.push(item.lifespanDays);
    }
  }
  const perWardLifespan = Array.from(wardLifespanGroups.entries())
    .map(([ward, days]) => ({ ward, medianLifespanDays: calculateMedian(days) ?? 0 }))
    .sort((a, b) => a.medianLifespanDays - b.medianLifespanDays);

  // 2. Contractor lifespan, reopen-in-warranty counts, and defect liability rate
  const contractorLifespanGroups = new Map<string, number[]>();
  for (const item of issuesWithLifespan) {
    if (item.contractorName && item.lifespanDays !== null) {
      if (!contractorLifespanGroups.has(item.contractorName)) contractorLifespanGroups.set(item.contractorName, []);
      contractorLifespanGroups.get(item.contractorName)!.push(item.lifespanDays);
    }
  }
  const reopenedMap = new Map(contractorReopened.map((r) => [r.contractorName || "unassigned", r._count.id]));
  const totalMap = new Map(contractorTotals.map((t) => [t.contractorName || "unassigned", t._count.id]));
  const allContractors = new Set([...contractorLifespanGroups.keys(), ...reopenedMap.keys(), ...totalMap.keys()]);
  const contractorStats = Array.from(allContractors)
    .filter((c) => c && c !== "unassigned")
    .map((contractor) => {
      const days = contractorLifespanGroups.get(contractor) || [];
      const medianLifespanDays = calculateMedian(days);
      const reopenedInWarranty = reopenedMap.get(contractor) || 0;
      const totalIssues = totalMap.get(contractor) || 0;
      const defectLiabilityRatePercent = totalIssues > 0 ? Math.round((reopenedInWarranty / totalIssues) * 1000) / 10 : 0;
      return {
        contractor,
        medianLifespanDays,
        reopenedInWarranty,
        totalIssues,
        defectLiabilityRatePercent,
      };
    })
    .sort((a, b) => b.defectLiabilityRatePercent - a.defectLiabilityRatePercent || b.reopenedInWarranty - a.reopenedInWarranty);

  // 3. Claim gap per ward and per desk (30 / 90 days)
  const formatClaimGap = (data: Awaited<ReturnType<typeof loadClaimGapData>>) => ({
    totalClaims: data.totalClaims,
    byWard: data.byWard.map((w) => ({
      ward: w.name,
      claimed: w.claimed,
      verified: w.verified,
      disputed: w.disputed,
      pending: w.pending,
      claimGapPercent: w.disputedPercentage,
    })),
    byDesk: data.byDesk.map((d) => ({
      desk: d.name,
      claimed: d.claimed,
      verified: d.verified,
      disputed: d.disputed,
      claimGapPercent: d.disputedPercentage,
    })),
  });

  // 4. Unresolved critical issues by ward
  const criticalMap = new Map(unresolvedCriticalGroups.map((g) => [g.wardId || "unknown", g._count.id]));
  const unresolvedCriticalByWard = wards
    .map((w) => ({ ward: w.name, criticalCount: criticalMap.get(w.id) || 0 }))
    .sort((a, b) => b.criticalCount - a.criticalCount);

  // 5. Top 20 open issues by priority
  const topIssues = issues.map((i) => {
    const w = i.wardId ? wardMap.get(i.wardId) : null;
    return {
      id: i.id,
      title: `${i.category} on ${i.address || i.segment?.name || "Location not recorded"}`,
      address: i.address || i.segment?.name || "Location not recorded",
      category: i.category,
      band: i.bandOverride || i.band,
      priority: Math.round(i.priority),
      deterioration: i.deteriorationScore ?? null,
      risk: i.deteriorationRisk ?? null,
      bestWindow: formatBestWindow(i.bestRepairWindow),
      contractor: i.contractorName ?? null,
      ward: w ? `${w.name} (${w.code})` : null,
    };
  });

  const inputPayload = {
    query,
    metrics: {
      repairLifespan: {
        cityWideMedianDays,
        perWard: perWardLifespan,
      },
      contractors: contractorStats,
      claimGap30d: formatClaimGap(claimGap30),
      claimGap90d: formatClaimGap(claimGap90),
      countsByStatus: Object.fromEntries(statusCounts.map((s) => [s.status, s._count.id])),
      countsByBand: Object.fromEntries(bandCounts.map((b) => [b.band, b._count.id])),
      slaBreachedCount,
      unresolvedCriticalByWard,
    },
    issues: topIssues,
  };

  const quotaOk = await tryIncrementAnalystQuota();
  if (!quotaOk) {
    const fallback = getRulesFallback("G-CHAT", inputPayload) as ChatOutput;
    return { ...fallback, engine: RULES_ENGINE };
  }

  const prompt = `Desk Officer Query: "${query}"

Grounded Snapshot Data:
${JSON.stringify(inputPayload, null, 2)}

Instructions:
1. Strict Grounding: You are an operations desk analyst for civic road and pavement infrastructure. Answer the query strictly based on the Grounded Snapshot Data above.
2. Refusal on Out-of-Domain/Unanswerable: If the question is outside civic infrastructure operations, road defect management, contractor performance, or repair records (e.g., weather forecast, personal questions, or general knowledge), or if the requested fact is completely absent, answer with a clear refusal (e.g., "I cannot answer this question as I only have access to civic infrastructure operations and road defect data.").
3. For normal operations questions:
   - Answer directly and factually using the relevant metric(s) in the snapshot (repair lifespan in days, contractor defect liability rates, claim gap figures, counts by status/band, SLA breaches, or ward rankings).
   - In your answer, ALWAYS explicitly cite relevant issue IDs in brackets like [#issue-id] along with their category/address/title from the top issues list that correspond to that ward, contractor, or query. If answering a metric question, cite an example open issue from that ward or contractor.
   - Do NOT output "unknown" or refuse when the data exists in the snapshot.
   - Do NOT include any numbers not found in the snapshot.`;

  const aiResult = await runAi<ChatOutput>({
    feature: "G-CHAT",
    promptVer: "v1.3",
    userPrompt: prompt,
    schema: ChatOutputSchema,
    jsonSchema: chatJsonSchema,
    inputPayload,
  });

  const engine = formatAiEngineName(aiResult.provider, aiResult.model);
  return {
    ...aiResult.data,
    engine,
  };
}

// 5. Scheduled Job: "ai-assess" (Top Issues with rate-limit and time budget protection)
export interface AiAssessJobResult {
  processed: number;
  skipped: number;
  remaining: number;
  failed?: number;
  firstError?: string;
}

export const MAX_AI_ASSESS_PER_RUN = 8;
export const MIN_BUDGET_REMAINING_MS = 22_000;
export const JOB_TIME_BUDGET_MS = 40_000;

export async function runAiAssessJob(
  startedAt: number = Date.now(),
  timeBudgetMs: number = JOB_TIME_BUDGET_MS,
  throttleMs: number = 1000
): Promise<AiAssessJobResult> {
  // Candidate issues that desk officers need assessment for
  // Order: issues with no assessment first (aiAssessedAt is null), then oldest aiAssessedAt, tie-break by priority desc
  const openIssues = await prisma.issue.findMany({
    where: {
      status: {
        in: [
          Status.OPEN,
          Status.CONFIRMED,
          Status.IN_PROGRESS,
          Status.ASSIGNED,
          Status.REOPENED_IN_WARRANTY,
        ],
      },
    },
    select: {
      id: true,
      priority: true,
      aiAssessedAt: true,
      aiInputHash: true,
    },
    orderBy: [
      { aiAssessedAt: { sort: "asc", nulls: "first" } },
      { priority: "desc" },
    ],
    take: 100,
  });

  if (openIssues.length === 0) {
    return { processed: 0, skipped: 0, remaining: 0 };
  }

  let processed = 0;
  let skipped = 0;
  let failed = 0;
  let firstError: string | undefined;

  let issueIdx = 0;
  while (issueIdx < openIssues.length && processed < MAX_AI_ASSESS_PER_RUN) {
    const elapsedMs = Date.now() - startedAt;
    const remainingBudgetMs = timeBudgetMs - elapsedMs;

    // Before starting each issue, require at least 22 s of the 40 s job budget left
    if (remainingBudgetMs < MIN_BUDGET_REMAINING_MS) {
      break;
    }

    const issue = openIssues[issueIdx];
    issueIdx++;

    try {
      const result = await assessIssueWithMeta(issue.id);
      if (result.cached) {
        skipped++;
        // Don't count cache hits against the 8-issue batch (keep going until 8 real LLM calls or budget used)
      } else {
        processed++;
        // Throttle slightly between live LLM calls if budget permits
        const budgetAfter = timeBudgetMs - (Date.now() - startedAt);
        if (throttleMs > 0 && budgetAfter >= MIN_BUDGET_REMAINING_MS + throttleMs) {
          await new Promise((resolve) => setTimeout(resolve, throttleMs));
        }
      }
    } catch (err: unknown) {
      failed++;
      if (!firstError) {
        firstError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  const remaining = Math.max(0, openIssues.length - issueIdx);

  return {
    processed,
    skipped,
    remaining,
    failed: failed > 0 ? failed : undefined,
    firstError,
  };
}
