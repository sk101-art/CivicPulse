/**
 * Commuter impact: what an unrepaired hazard costs the people routing past it.
 *
 * Each planned trip adds to per-issue daily counters:
 *   - tripsRerouted / secondsAdded: the trip was sent around this hazard, and how much longer
 *     the recommended route was than the fastest one;
 *   - tripsPassed: the recommended route still goes past it (no reasonable way round).
 *
 * Privacy by design: only aggregate counts per issue per day are stored. No user id, no hash of
 * one, no start, destination or route geometry. Repeat requests from one user are de-duplicated
 * per server instance (best effort), so figures are "planned trips", not unique people.
 */
import { prisma } from "@/lib/db/prisma";
import type { PlanResult } from "./safeRoute";

const seen = new Map<string, number>();
const SEEN_MAX = 50_000;

/** IST calendar day as a UTC-midnight Date, the shape a @db.Date column stores. */
export function istDay(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
}

interface Delta {
  tripsRerouted: number;
  secondsAdded: number;
  tripsPassed: number;
}

/** Works out the per-issue increments for one planned trip. Pure, for tests. */
export function impactDeltas(plan: PlanResult, closureIdsAvoided: string[]): Map<string, Delta> {
  const out = new Map<string, Delta>();
  const rec = plan.routes[plan.recommendedIndex];
  const fastest = plan.routes[plan.fastestIndex];
  if (!rec || !fastest) return out;
  const bump = (id: string, d: Partial<Delta>) => {
    const cur = out.get(id) ?? { tripsRerouted: 0, secondsAdded: 0, tripsPassed: 0 };
    cur.tripsRerouted += d.tripsRerouted ?? 0;
    cur.secondsAdded += d.secondsAdded ?? 0;
    cur.tripsPassed += d.tripsPassed ?? 0;
    out.set(id, cur);
  };
  const extra = Math.max(0, rec.travelTimeSeconds - fastest.travelTimeSeconds);
  const share = rec.avoidedIds.length ? Math.round(extra / rec.avoidedIds.length) : 0;
  for (const id of rec.avoidedIds) bump(id, { tripsRerouted: 1, secondsAdded: share });
  for (const id of closureIdsAvoided) if (!out.has(id)) bump(id, { tripsRerouted: 1 });
  for (const i of rec.issues) bump(i.id, { tripsPassed: 1 });
  return out;
}

export async function recordCommuterImpact(
  plan: PlanResult,
  closureIdsAvoided: string[],
  dedupeKey: string,
  now: Date = new Date()
): Promise<void> {
  const day = istDay(now);
  const deltas = impactDeltas(plan, closureIdsAvoided);
  if (seen.size > SEEN_MAX) seen.clear();
  for (const [issueId, d] of deltas) {
    const key = `${dedupeKey}|${issueId}|${day.toISOString().slice(0, 10)}`;
    if (seen.has(key)) continue;
    seen.set(key, 1);
    await prisma.hazardImpactDaily.upsert({
      where: { issueId_day: { issueId, day } },
      create: { issueId, day, ...d },
      update: {
        tripsRerouted: { increment: d.tripsRerouted },
        secondsAdded: { increment: d.secondsAdded },
        tripsPassed: { increment: d.tripsPassed },
      },
    });
  }
}

export interface CommuterImpact {
  tripsRerouted: number;
  minutesAdded: number;
  tripsPassed: number;
}

/** Totals over the last `days` IST days for the given issues. */
export async function getCommuterImpact(issueIds: string[], days = 7): Promise<Map<string, CommuterImpact>> {
  const out = new Map<string, CommuterImpact>();
  if (issueIds.length === 0) return out;
  const since = new Date(istDay().getTime() - (days - 1) * 86_400_000);
  const rows = await prisma.hazardImpactDaily.groupBy({
    by: ["issueId"],
    where: { issueId: { in: issueIds }, day: { gte: since } },
    _sum: { tripsRerouted: true, secondsAdded: true, tripsPassed: true },
  });
  for (const r of rows) {
    out.set(r.issueId, {
      tripsRerouted: r._sum.tripsRerouted ?? 0,
      minutesAdded: Math.round((r._sum.secondsAdded ?? 0) / 60),
      tripsPassed: r._sum.tripsPassed ?? 0,
    });
  }
  return out;
}
