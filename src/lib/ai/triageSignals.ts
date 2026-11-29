/**
 * Evidence signals derived from stored AI photo triage (Report.aiTriage).
 * Rules-fallback triage is not an AI judgement of the photo, so it yields no signal.
 * The conditions match the flags shown in the desk AI panel (src/lib/ai/analyst.ts).
 */
export interface TriageEvidenceSignals {
  /** false = AI found the photo does not show the reported defect; null = no AI judgement. */
  showsReportedIssue: boolean | null;
  recaptureSuspected: boolean;
}

const NO_SIGNAL: TriageEvidenceSignals = { showsReportedIssue: null, recaptureSuspected: false };

export function triageEvidenceSignals(aiTriage: unknown): TriageEvidenceSignals {
  if (!aiTriage || typeof aiTriage !== "object" || Array.isArray(aiTriage)) return NO_SIGNAL;
  const t = aiTriage as Record<string, unknown>;
  const engine = typeof t._engine === "string" ? t._engine.toLowerCase() : "";
  if (t.is_fallback || t._isFallback || engine.startsWith("rules")) return NO_SIGNAL;

  const notShown = t.shows_reported_defect === "no" || t.category === "unknown" || t.scene === "indoor";
  const shown = t.shows_reported_defect === "yes";
  return {
    showsReportedIssue: notShown ? false : shown ? true : null,
    recaptureSuspected: t.recapture_suspected === "yes" || t.scene === "screen",
  };
}
