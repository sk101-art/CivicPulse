import { beforeEach } from "vitest";
import { setMockCallCountForTesting } from "@/lib/ai/quota";

/**
 * The AI daily quota counts AiRun rows created today in the shared test database. That counter
 * accumulates across runs and is never cleared by the seed, so once it passes the cap every test
 * that reaches runAi silently gets a rules fallback instead of a real adapter call.
 *
 * Starting each test at zero used calls keeps the suite independent of accumulated rows. Tests
 * that exercise the quota itself (tests/unit/ai-quota.test.ts) call resetDailyQuotaForTesting()
 * in their own beforeEach, which runs after this one and clears the override.
 */
beforeEach(() => {
  setMockCallCountForTesting(0);
});
