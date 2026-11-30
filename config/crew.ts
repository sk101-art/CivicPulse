export const CREW_ARRIVAL_MAX_DISTANCE_M = 75;
export const CREW_ARRIVAL_MAX_ACCURACY_M = 50;

export const CREW_BLOCKED_REASONS = [
  { code: "NEEDS_OTHER_TRADE", label: "Needs other trade" },
  { code: "NEEDS_MATERIALS", label: "Needs materials" },
  { code: "BLOCKED_ACCESS", label: "Blocked access" },
  { code: "NOT_FOUND", label: "Issue not found at site" },
  { code: "OTHER", label: "Other" },
] as const;

export type CrewBlockedReasonCode = (typeof CREW_BLOCKED_REASONS)[number]["code"];
