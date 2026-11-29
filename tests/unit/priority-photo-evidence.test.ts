import { describe, it, expect } from "vitest";
import { computePriority, PriorityInputs } from "@/lib/priority";
import { PRIORITY_CONFIG } from "@/config/priority";
import { triageEvidenceSignals } from "@/lib/ai/triageSignals";

// A large wheel-path pothole on a busy primary road, open far beyond its SLA.
const base: Omit<PriorityInputs, "evidenceList"> = {
  category: "POTHOLES",
  sizeClass: "large",
  lanePosition: "wheel_path",
  roadClass: "primary",
  lanes: 3,
  congestionR: 0.5,
  busesPerHour: 30,
  blockedShare: "part_lane",
  ageHours: 24 * 28,
  slaHours: 72,
  forecastRainMm72h: 35,
};
const july = new Date("2026-07-15T12:00:00+05:30");

describe("Priority uses AI photo triage evidence", () => {
  it("escalates a verified photo normally, including the SLA age floor", () => {
    const res = computePriority(
      { ...base, evidenceList: [{ userId: "u1", role: "REPORT", showsReportedIssue: true }] },
      PRIORITY_CONFIG,
      july
    );
    expect(res.breakdown.photoEvidenceUnverified).toBe(false);
    expect(res.breakdown.isUnverifiedCapApplied).toBe(false);
    expect(res.pi).toBeGreaterThanOrEqual(PRIORITY_CONFIG.bands.high);
  });

  it("holds a report whose only photo does not show the defect below HIGH and skips the age floor", () => {
    const res = computePriority(
      { ...base, evidenceList: [{ userId: "u1", role: "REPORT", showsReportedIssue: false }] },
      PRIORITY_CONFIG,
      july
    );
    expect(res.breakdown.photoEvidenceUnverified).toBe(true);
    expect(res.breakdown.isFloorApplied).toBe(false);
    expect(res.pi).toBeLessThanOrEqual(PRIORITY_CONFIG.unverifiedPhotoMaxPi);
    expect(res.band).toBe("MEDIUM");
    expect(res.breakdown.c).toBe(PRIORITY_CONFIG.confidence.base);
    expect(res.sentenceFacts.details.join(" ")).toMatch(/Photo evidence unverified/);
  });

  it("is not held when another reporter's photo does show the defect", () => {
    const res = computePriority(
      {
        ...base,
        evidenceList: [
          { userId: "u1", role: "REPORT", showsReportedIssue: false },
          { userId: "u2", role: "CONFIRM", showsReportedIssue: true },
        ],
      },
      PRIORITY_CONFIG,
      july
    );
    expect(res.breakdown.photoEvidenceUnverified).toBe(false);
    expect(res.pi).toBeGreaterThanOrEqual(PRIORITY_CONFIG.bands.high);
  });

  it("discounts a suspected screen recapture instead of counting it fully", () => {
    const full = computePriority({ ...base, ageHours: 10, evidenceList: [{ userId: "u1", role: "REPORT" }] }, PRIORITY_CONFIG, july);
    const recap = computePriority(
      { ...base, ageHours: 10, evidenceList: [{ userId: "u1", role: "REPORT", recaptureSuspected: true }] },
      PRIORITY_CONFIG,
      july
    );
    expect(recap.breakdown.c).toBeLessThan(full.breakdown.c);
  });

  it("derives signals only from AI triage, never from the rules fallback", () => {
    expect(triageEvidenceSignals({ shows_reported_defect: "no", scene: "screen", _engine: "Gemini 3.1 Flash Lite" }))
      .toEqual({ showsReportedIssue: false, recaptureSuspected: true });
    expect(triageEvidenceSignals({ category: "unknown", _engine: "Gemini 3.1 Flash Lite" }).showsReportedIssue).toBe(false);
    expect(triageEvidenceSignals({ shows_reported_defect: "yes", scene: "road", _engine: "Gemini 3.1 Flash Lite" }))
      .toEqual({ showsReportedIssue: true, recaptureSuspected: false });
    expect(triageEvidenceSignals({ shows_reported_defect: "no", _engine: "Rules estimate", _isFallback: true }))
      .toEqual({ showsReportedIssue: null, recaptureSuspected: false });
    expect(triageEvidenceSignals(null)).toEqual({ showsReportedIssue: null, recaptureSuspected: false });
  });
});
