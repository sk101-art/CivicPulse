/**
 * Demo scenario for presentations: confirmed issues on real highway road segments of one ward.
 *
 * What it sets up (all rows are isSeed and every address ends in "(Demo)"):
 *   - Two CRITICAL full road closures on the ward's biggest roads. The safe-route API turns these
 *     into hard avoid-areas, so routes visibly bend around them.
 *   - Six partial / non-blocking hazards (HIGH and MEDIUM) across categories that map to different
 *     crew skills (drainage, road works, electrical, traffic), so multi-crew planning
 *     splits the work by skill and geography.
 *   - Staggered report times and SLA deadlines, one close to breach, so SLA badges show.
 *
 * Severity is set the way a desk officer would: a band override with a note (OVERRIDE_BAND), so the
 * hourly priority recompute does not erase it. Each issue gets a CONFIRM action, so it is a real
 * work order everywhere (public map, Route Optimizer, safe routing).
 *
 * Reports and confirmations are attributed to two inactive demo accounts that cannot sign in, never
 * to a real citizen or officer.
 *
 * Usage (from the repo root):
 *   npx tsx scripts/seed-demo-highway.ts                         dry run: target DB, ward, picks
 *   npx tsx scripts/seed-demo-highway.ts --apply                 create the scenario (idempotent)
 *   npx tsx scripts/seed-demo-highway.ts --reset --apply         restore it before a presentation
 *   npx tsx scripts/seed-demo-highway.ts --retire --apply        hide it again (status REJECTED, logged)
 *   --ward=Mahadevapura | --ward=22 | --ward-id=<id>             pick the ward (default: Mahadevapura)
 */
import { Role, Status } from "@prisma/client";
import { upsertSeedReport } from "../prisma/seed-evidence";
import { resolveDbTarget, createPool, createPrisma, assertDbTarget, describeTarget } from "./lib/db-target";
import {
  SCENARIOS,
  ANCHORED_SCENARIOS,
  type Scenario,
  PRIORITY_FOR_BAND,
  AGENCY_FOR_CATEGORY,
  ROAD_RANK,
  pickSegments,
  haversineM,
  type CandidateSegment,
} from "./lib/highway-demo";

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return undefined;
  const eq = hit.indexOf("=");
  return eq === -1 ? "" : hit.slice(eq + 1);
}

const issueId = (n: number) => `seed-hwy-${n}`;
const DEMO_REPORTER_EMAIL = "demo-reporter@civicpulse.local";
const DEMO_DESK_EMAIL = "demo-desk@civicpulse.local";
// Not a bcrypt hash, so no password can ever match; the accounts are also inactive.
const DISABLED_PASSWORD = "!demo-account-cannot-sign-in";

async function main() {
  const apply = arg("apply") !== undefined;
  const reset = arg("reset") !== undefined;
  const retire = arg("retire") !== undefined;
  if (reset && retire) throw new Error("Use either --reset or --retire, not both.");

  const target = resolveDbTarget(["DIRECT_DATABASE_URL", "APP_DATABASE_URL", "DATABASE_URL"]);
  const pool = createPool(target);
  const prisma = createPrisma(pool, target);

  try {
    await assertDbTarget(pool, target);
    console.log(`Target: ${describeTarget(target)}`);
    const [issueCount, confirmedCount] = await Promise.all([
      prisma.issue.count(),
      prisma.issue.count({ where: { status: { in: [Status.CONFIRMED, Status.ASSIGNED, Status.IN_PROGRESS] } } }),
    ]);
    console.log(`Fingerprint: ${issueCount} issues, ${confirmedCount} confirmed & open. Compare with your live desk.\n`);

    // ---- Retire --------------------------------------------------------------------------------
    if (retire) {
      const ids = [...SCENARIOS, ...ANCHORED_SCENARIOS].map((s) => issueId(s.n));
      const live = await prisma.issue.findMany({
        where: { id: { in: ids }, isSeed: true, status: { not: Status.REJECTED } },
        select: { id: true, status: true },
      });
      console.log(`${live.length} demo issue(s) to retire.`);
      if (!apply) return console.log("Dry run. Add --apply to retire them.");
      const desk = await prisma.user.findUnique({ where: { email: DEMO_DESK_EMAIL } });
      for (const i of live) {
        await prisma.issue.update({ where: { id: i.id }, data: { status: Status.REJECTED } });
        await prisma.actionLog.create({
          data: {
            issueId: i.id,
            actorId: desk?.id ?? "demo-desk",
            action: "REJECT",
            fromStatus: i.status,
            toStatus: Status.REJECTED,
            note: "Demo scenario retired after presentation.",
          },
        });
      }
      return console.log("Retired. They no longer appear on maps or affect routing.");
    }

    // ---- Ward ----------------------------------------------------------------------------------
    const wardIdArg = arg("ward-id");
    const wardArg = arg("ward") ?? "Mahadevapura";
    const wardNumber = /^\d+$/.test(wardArg) ? Number(wardArg) : null;
    const wards = wardIdArg
      ? await prisma.ward.findMany({ where: { id: wardIdArg } })
      : await prisma.ward.findMany({
          where: wardNumber != null
            ? { wardNumber, isLegacy: false }
            : { name: { contains: wardArg, mode: "insensitive" }, isLegacy: false },
          orderBy: [{ isOperationalArea: "desc" }, { wardNumber: "asc" }],
          take: 10,
        });
    if (wards.length === 0) throw new Error(`No ward matches "${wardIdArg ?? wardArg}". Try --ward=<number> or --ward-id=<id>.`);
    if (wards.length > 1 && !wardIdArg) {
      console.log("Several wards match; using the first. Pass --ward-id to choose another:");
      for (const w of wards) console.log(`  ${w.id}  #${w.wardNumber ?? "?"}  ${w.name}${w.isOperationalArea ? "  (operational)" : ""}`);
    }
    const ward = wards[0];
    console.log(`Ward: #${ward.wardNumber ?? "?"} ${ward.name} (${ward.id})`);

    // ---- Candidate road segments ----------------------------------------------------------------
    // Segments tagged to the ward, or crossing its boundary when tagging is missing. Each candidate
    // is placed at the middle of its line, so it sits on the road the router follows.
    const rankSql = ROAD_RANK.map((c, i) => `WHEN s."roadClass" = '${c}' THEN ${i}`).join(" ");
    const { rows } = await pool.query<CandidateSegment & { rank: number }>(
      `SELECT s.id, s.name, s."roadClass",
              ST_Y(ST_LineInterpolatePoint(s.geom::geometry, 0.5)) AS lat,
              ST_X(ST_LineInterpolatePoint(s.geom::geometry, 0.5)) AS lng,
              CASE ${rankSql} ELSE 9 END AS rank
         FROM "RoadSegment" s
        WHERE s.geom IS NOT NULL
          AND (s."wardId" = $1
               OR EXISTS (SELECT 1 FROM "Ward" w WHERE w.id = $1 AND w.geom IS NOT NULL
                          AND ST_Intersects(s.geom, w.geom)))
          AND s."roadClass" = ANY($2)
        ORDER BY rank, ST_Length(s.geom) DESC
        LIMIT 200`,
      [ward.id, [...ROAD_RANK]]
    );
    if (rows.length === 0) {
      throw new Error(
        `No motorway/trunk/primary/secondary/tertiary road segments with geometry in ${ward.name}. ` +
          `Import them first: npm run roads:import-ward -- --apply (same --ward / --ward-id as here).`
      );
    }
    const picks = pickSegments(rows, SCENARIOS.length);
    type Placement = { s: Scenario; seg: CandidateSegment; wardId: string; wardName: string };
    const plan: Placement[] = SCENARIOS.slice(0, picks.length).map((s, i) => ({
      s,
      seg: picks[i],
      wardId: ward.id,
      wardName: ward.name,
    }));

    // Landmark issues: snapped to the nearest major road to their anchor, exactly on the line.
    const skipped: string[] = [];
    for (const a of ANCHORED_SCENARIOS) {
      const taken = plan.map((p) => p.seg);
      const { rows: near } = await pool.query<CandidateSegment & { dist: number }>(
        `WITH p AS (SELECT ST_SetSRID(ST_MakePoint($2, $1), 4326) AS g)
         SELECT s.id, s.name, s."roadClass",
                ST_Y(ST_ClosestPoint(s.geom::geometry, p.g)) AS lat,
                ST_X(ST_ClosestPoint(s.geom::geometry, p.g)) AS lng,
                ST_Distance(s.geom, p.g::geography) AS dist
           FROM "RoadSegment" s, p
          WHERE s.geom IS NOT NULL
            AND s."roadClass" = ANY($3)
            AND ST_DWithin(s.geom, p.g::geography, $4)
          ORDER BY array_position($3::text[], s."roadClass"), dist
          LIMIT 30`,
        [a.anchor.lat, a.anchor.lng, [...a.roadClasses], a.radiusM]
      );
      const gap = a.minGapM ?? 0;
      const seg = near.find(
        (c) => !taken.some((t) => t.id === c.id) && taken.every((t) => haversineM(t.lat, t.lng, c.lat, c.lng) >= gap)
      );
      const { rows: wardRows } = await pool.query<{ id: string; name: string }>(
        `SELECT w.id, w.name FROM "Ward" w
          WHERE w.geom IS NOT NULL AND w."isLegacy" = false
            AND ST_Covers(w.geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography)
          ORDER BY w."isOperationalArea" DESC LIMIT 1`,
        [a.anchor.lat, a.anchor.lng]
      );
      const anchorWard = wardRows[0] ?? { id: ward.id, name: ward.name };
      if (!seg) {
        skipped.push(
          `  CP-${a.n} skipped: no ${a.roadClasses.join("/")} road within ${a.radiusM} m of ${a.anchor.label}. ` +
            `Import that ward's roads first: npm run roads:import-ward -- --ward-id=${anchorWard.id} --apply`
        );
        continue;
      }
      plan.push({ s: a, seg, wardId: anchorWard.id, wardName: anchorWard.name });
    }
    console.log(`\n${rows.length} candidate road segments; placing ${plan.length} demo issues:`);
    for (const { s, seg, wardName } of plan) {
      console.log(
        `  CP-${s.n}  ${s.band.padEnd(8)} ${s.blocked.padEnd(7)} ${s.category.padEnd(13)} ` +
          `${seg.roadClass.padEnd(9)} ${seg.name ?? "(unnamed road)"}, ${wardName}  @ ${seg.lat.toFixed(5)},${seg.lng.toFixed(5)}`
      );
    }
    for (const line of skipped) console.log(line);
    if (picks.length < SCENARIOS.length) {
      console.log(`  (only ${picks.length} well-spaced segments found; the rest of the scenario is skipped)`);
    }

    if (!apply) {
      console.log("\nDry run. Nothing written. Check the target and ward above, then add --apply.");
      return;
    }

    // ---- Demo actors (inactive, cannot sign in) ------------------------------------------------
    const reporter = await prisma.user.upsert({
      where: { email: DEMO_REPORTER_EMAIL },
      update: {},
      create: {
        email: DEMO_REPORTER_EMAIL,
        name: "Demo reporter",
        role: Role.CITIZEN,
        isActive: false,
        passwordHash: DISABLED_PASSWORD,
      },
    });
    const desk = await prisma.user.upsert({
      where: { email: DEMO_DESK_EMAIL },
      update: {},
      create: {
        email: DEMO_DESK_EMAIL,
        name: "Desk (demo scenario)",
        role: Role.AUTHORITY,
        isActive: false,
        passwordHash: DISABLED_PASSWORD,
      },
    });

    const agencies = await prisma.agency.findMany({ select: { id: true, code: true, slaHours: true } });
    const agencyByCode = new Map(agencies.map((a) => [a.code, a]));
    const now = Date.now();
    const hour = 3600 * 1000;

    for (const { s, seg, wardId, wardName } of plan) {
      const id = issueId(s.n);
      const createdAt = new Date(now - s.hoursAgo * hour);
      const agency = agencyByCode.get(AGENCY_FOR_CATEGORY[s.category] ?? "");
      const slaDueAt =
        s.slaHoursLeft != null
          ? new Date(now + s.slaHoursLeft * hour)
          : new Date(createdAt.getTime() + (agency?.slaHours ?? 72) * hour);
      const road = seg.name ?? "unnamed road";
      const landmark = "anchor" in s ? ` near ${(s as (typeof ANCHORED_SCENARIOS)[number]).anchor.label.split(",")[0]}` : "";
      const address = `${road}${landmark}, ${wardName} (Demo)`;

      const existing = await prisma.issue.findUnique({ where: { id }, select: { status: true } });
      const common = {
        category: s.category,
        lat: seg.lat,
        lng: seg.lng,
        address,
        wardId,
        segmentId: seg.id,
        agencyId: agency?.id ?? null,
        blockedShare: s.blocked,
        priority: PRIORITY_FOR_BAND[s.band],
        band: s.band,
        bandOverride: s.band,
        bandOverrideNote: "Demo scenario severity, set by desk.",
        piText: `Demo scenario: ${s.title.toLowerCase()} on ${road}.`,
        slaDueAt,
        slaBreached: false,
        isSeed: true,
      };

      if (!existing) {
        await prisma.issue.create({ data: { id, ...common, status: Status.CONFIRMED, createdAt } });
      } else if (reset) {
        await prisma.assignment.deleteMany({ where: { issueId: id } });
        await prisma.issue.update({
          where: { id },
          data: { ...common, status: Status.CONFIRMED, repairClaimedAt: null },
        });
      } else {
        // Re-run without --reset: refresh placement and severity, leave workflow state alone.
        await prisma.issue.update({ where: { id }, data: common });
      }

      await upsertSeedReport(prisma, {
        id: `${id}-report`,
        issueId: id,
        userId: reporter.id,
        category: s.category,
        lat: seg.lat,
        lng: seg.lng,
        capturedAt: createdAt,
        note: `${s.title}. ${s.note}`,
      });

      const logs: Array<{ action: string; from?: Status; to?: Status; note: string; at: Date }> = [];
      if (!existing) {
        logs.push({
          action: "CONFIRM",
          from: Status.OPEN,
          to: Status.CONFIRMED,
          note: "Confirmed as a real issue (demo scenario).",
          at: new Date(createdAt.getTime() + 20 * 60 * 1000),
        });
        logs.push({
          action: "OVERRIDE_BAND",
          note: `Severity set to ${s.band} (demo scenario).`,
          at: new Date(createdAt.getTime() + 21 * 60 * 1000),
        });
      } else if (reset && existing.status !== Status.CONFIRMED) {
        logs.push({
          action: "CONFIRM",
          from: existing.status,
          to: Status.CONFIRMED,
          note: "Demo scenario reset for a presentation.",
          at: new Date(),
        });
      }
      for (const l of logs) {
        await prisma.actionLog.create({
          data: {
            issueId: id,
            actorId: desk.id,
            action: l.action,
            fromStatus: l.from ?? null,
            toStatus: l.to ?? null,
            note: l.note,
            createdAt: l.at,
          },
        });
      }
      console.log(`  ${existing ? (reset ? "reset  " : "updated") : "created"} CP-${s.n}`);
    }

    console.log(
      `\nDone. Open Safe Route and route across ${ward.name}: CP-${SCENARIOS[0].n} and CP-${SCENARIOS[1].n} are full closures ` +
        `the router must avoid. Then open Route Optimizer → Plan Multi-Crew to split the rest by skill.`
    );
    if (plan.some((p) => p.s.n === ANCHORED_SCENARIOS[0].n)) {
      console.log(
        `Landmark test: route along the Outer Ring Road past New Horizon College (e.g. Marathahalli bridge → ` +
          `Bellandur). At "Fastest" the route goes through CP-${ANCHORED_SCENARIOS[0].n}; at "Balanced" or safer it detours.`
      );
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
