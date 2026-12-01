import { PriorityConfig } from "@/config/priority";

export interface EvidenceItem {
  userId: string;
  role: string; // "REPORT" | "CONFIRM"
  offline?: boolean;
  recaptureSuspected?: boolean;
  /** false when AI photo triage (not the rules fallback) found the photo does not show the reported defect. */
  showsReportedIssue?: boolean | null;
}

export interface ConfidenceInputs {
  evidenceCount?: number | null; // direct numeric override if passed
  evidenceList?: EvidenceItem[];
}

export function computeConfidence(
  inputs: ConfidenceInputs,
  config: PriorityConfig
): { c: number; n: number; missing: string[] } {
  const missing: string[] = [];

  let n = 1.0;
  if (inputs.evidenceCount !== undefined && inputs.evidenceCount !== null) {
    n = inputs.evidenceCount;
  } else if (inputs.evidenceList && inputs.evidenceList.length > 0) {
    const userWeights = new Map<string, number>();

    for (const ev of inputs.evidenceList) {
      if (!["REPORT", "CONFIRM", "INITIAL_REPORT"].includes(ev.role)) {
        continue;
      }
      // A photo that does not show the reported defect is not evidence for it.
      if (ev.showsReportedIssue === false) {
        continue;
      }
      // Offline reports are signed on the device at capture and count like any other report;
      // only a suspected re-photograph of a screen is discounted.
      const weight = ev.recaptureSuspected
        ? config.confidence.discountedWeight
        : 1.0;

      const existing = userWeights.get(ev.userId) ?? 0;
      if (weight > existing) {
        userWeights.set(ev.userId, weight);
      }
    }

    n = Array.from(userWeights.values()).reduce((sum, w) => sum + w, 0);
  } else {
    missing.push("evidenceData");
  }

  // C = 0.5 + 0.5 × min(1, n / 3)
  const ratio = Math.min(1.0, n / config.confidence.divisor);
  const c = config.confidence.base + config.confidence.maxAdditional * ratio;

  return {
    c: Math.round(c * 1000) / 1000,
    n: Math.round(n * 100) / 100,
    missing,
  };
}
