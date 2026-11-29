import { Status } from "@prisma/client";
import { resolveDbTarget, createPool, createPrisma, assertDbTarget, describeTarget } from "./lib/db-target";
import { planReviewGateRepair, REVERT_NOTE, type RepairPlan } from "../src/lib/issues/reviewGateRepair";

/**
 * One-time correction for issues changed before the review gate (desk confirmation) existed.
 *
 *   npx tsx scripts/repair-review-gate.ts            # dry run: prints the plan, writes nothing
 *   npx tsx scripts/repair-review-gate.ts --apply    # applies it, one transaction per issue
 *
 * - ASSIGNED / IN_PROGRESS issues with no desk confirmation go back to OPEN (with an audit entry).
 * - OPEN issues lose a repair-SLA breach and a deterioration estimate (neither applies before review).
 * - Claimed / verified / disputed issues without a confirmation are only listed, never changed.
 * - Seed (demo) issues are skipped.
 * Afterwards run the "priority-recompute" job so stored priorities follow the new rules.
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const target = resolveDbTarget(["DIRECT_DATABASE_URL", "APP_DATABASE_URL"]);
  const pool = createPool(target);
  const prisma = createPrisma(pool, target);
  try {
    await assertDbTarget(pool, target);
    console.log(`${apply ? "APPLYING" : "DRY RUN"} on ${describeTarget(target)}`);

    const issues = await prisma.issue.findMany({
      where: { isSeed: false },
      select: {
        id: true,
        status: true,
        isSeed: true,
        slaBreached: true,
        deteriorationScore: true,
        actions: { select: { action: true, actorId: true, toStatus: true } },
      },
    });
    const plans: RepairPlan[] = issues.map(planReviewGateRepair).filter((p) => p.steps.length > 0);

    if (plans.length === 0) {
      console.log("Nothing to correct.");
      return;
    }
    for (const p of plans) {
      console.log(`${p.id}  ${p.status}  ${p.steps.map((s) => ("from" in s ? `${s.kind}(${s.from})` : "reason" in s ? `${s.kind}: ${s.reason}` : s.kind)).join(", ")}`);
    }
    const counts = plans.flatMap((p) => p.steps).reduce<Record<string, number>>((acc, s) => {
      acc[s.kind] = (acc[s.kind] ?? 0) + 1;
      return acc;
    }, {});
    console.log("Summary:", counts);

    if (!apply) {
      console.log("Dry run only. Re-run with --apply to write these corrections.");
      return;
    }

    let changed = 0;
    for (const p of plans) {
      const revert = p.steps.find((s) => s.kind === "revert-to-open");
      const clearSla = p.steps.some((s) => s.kind === "clear-sla-breach");
      const clearDet = p.steps.some((s) => s.kind === "clear-deterioration");
      if (!revert && !clearSla && !clearDet) continue;
      await prisma.$transaction(async (tx) => {
        await tx.issue.update({
          where: { id: p.id },
          data: {
            ...(revert ? { status: Status.OPEN } : {}),
            ...(clearSla ? { slaBreached: false } : {}),
            ...(clearDet ? { deteriorationScore: null, deteriorationRisk: null, expectedDaysToWorsen: null } : {}),
          },
        });
        if (revert) {
          await tx.actionLog.create({
            data: {
              issueId: p.id,
              actorId: "system",
              action: "STATUS_CORRECTED",
              fromStatus: p.status,
              toStatus: Status.OPEN,
              note: REVERT_NOTE,
            },
          });
        }
      });
      changed++;
    }
    console.log(`Applied corrections to ${changed} issue(s). Now run the priority-recompute job.`);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Review-gate repair failed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
