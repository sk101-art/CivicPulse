/**
 * Live conditions for hazards, loaded in one query so every hazard is assessed with its own
 * weather, traffic and road geometry before any route is scored.
 *
 *   - road:    the issue's road segment (or the nearest one within 25 m): direction at the hazard,
 *              and whether it is one carriageway of a divided road (an opposite-direction segment
 *              of a major road within 45 m, i.e. the carriageway running the other way);
 *   - traffic: the latest TomTom flow sample for the issue (≤ 3 h old), else the typical delay
 *              for this weekday/weekend hour;
 *   - weather: the ward's forecast rows: rain this hour, the last 3 hours, and next hour;
 *   - reports: how many people reported it.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import type { HazardConditions, TripWeather } from "./safeRoute";

interface Row {
  id: string;
  bearing: number | null;
  divided: boolean | null;
  roadClass: string | null;
  lanes: number | null;
  nearSchoolOrHospital: boolean | null;
  speed: number | null;
  freeFlow: number | null;
  delayRatio: number | null;
  rainNow: number | null;
  rainPast3h: number | null;
  rainNext: number | null;
  rainNextProb: number | null;
  reports: number | null;
}

/** IST weekday/weekend and hour, matching PlaceTrafficProfile. */
export function istHourInfo(now: Date): { dayType: "WEEKDAY" | "WEEKEND"; hour: number } {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
  const dow = ist.getUTCDay();
  return { dayType: dow === 0 || dow === 6 ? "WEEKEND" : "WEEKDAY", hour: ist.getUTCHours() };
}

const num = (v: unknown) => (v == null ? null : Number(v));

export async function loadHazardConditions(ids: string[], now = new Date()): Promise<Map<string, HazardConditions>> {
  const out = new Map<string, HazardConditions>();
  if (ids.length === 0) return out;
  const { dayType, hour } = istHourInfo(now);
  const hourUtc = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);

  const rows = await prisma.$queryRaw<Row[]>`
    SELECT i.id,
           seg.bearing, seg.divided, seg."roadClass", seg.lanes, seg."nearSchoolOrHospital",
           ts."currentSpeed" AS speed, ts."freeFlowSpeed" AS "freeFlow",
           pr."delayRatio",
           wx.now_mm AS "rainNow", wx.past3_mm AS "rainPast3h", wx.next_mm AS "rainNext", wx.next_prob AS "rainNextProb",
           (SELECT count(*) FROM "Report" r WHERE r."issueId" = i.id)::int AS reports
      FROM "Issue" i
      CROSS JOIN LATERAL (SELECT ST_SetSRID(ST_MakePoint(i.lng, i.lat), 4326) AS pt) p
      LEFT JOIN LATERAL (
        SELECT s.id, s."roadClass", s.lanes, s."nearSchoolOrHospital", s.geom,
               ST_LineLocatePoint(s.geom::geometry, p.pt) AS f
          FROM "RoadSegment" s
         WHERE s.geom IS NOT NULL
           AND (s.id = i."segmentId" OR ST_DWithin(s.geom, p.pt::geography, 25))
         ORDER BY (s.id = i."segmentId") DESC NULLS LAST, ST_Distance(s.geom, p.pt::geography)
         LIMIT 1
      ) s0 ON true
      LEFT JOIN LATERAL (
        SELECT s0."roadClass", s0.lanes, s0."nearSchoolOrHospital", b.bearing,
               (s0."roadClass" IN ('motorway','trunk','primary','secondary','motorway_link','trunk_link','primary_link')
                AND EXISTS (
                  SELECT 1 FROM "RoadSegment" o
                   CROSS JOIN LATERAL (SELECT ST_LineLocatePoint(o.geom::geometry, p.pt) AS fo) lo
                   WHERE o.id <> s0.id AND o.geom IS NOT NULL
                     AND o."roadClass" IN ('motorway','trunk','primary','secondary','motorway_link','trunk_link','primary_link')
                     AND ST_DWithin(o.geom, p.pt::geography, 45)
                     AND b.bearing IS NOT NULL
                     AND abs(((degrees(ST_Azimuth(
                           ST_LineInterpolatePoint(o.geom::geometry, greatest(lo.fo - 0.02, 0)),
                           ST_LineInterpolatePoint(o.geom::geometry, least(lo.fo + 0.02, 1))
                         )) - b.bearing + 540)::numeric % 360) - 180) > 150
                )) AS divided
          FROM LATERAL (SELECT degrees(ST_Azimuth(
                         ST_LineInterpolatePoint(s0.geom::geometry, greatest(s0.f - 0.02, 0)),
                         ST_LineInterpolatePoint(s0.geom::geometry, least(s0.f + 0.02, 1))
                       )) AS bearing) b
         WHERE s0.id IS NOT NULL
      ) seg ON true
      LEFT JOIN LATERAL (
        SELECT t."currentSpeed", t."freeFlowSpeed"
          FROM "TrafficSample" t
         WHERE t."issueId" = i.id AND t."sampledAt" >= ${new Date(now.getTime() - 3 * 3600 * 1000)}
         ORDER BY t."sampledAt" DESC
         LIMIT 1
      ) ts ON true
      LEFT JOIN LATERAL (
        SELECT q."delayRatio"
          FROM "PlaceTrafficProfile" q
         WHERE q."issueId" = i.id AND q."dayType"::text = ${dayType} AND q.hour = ${hour}
         ORDER BY q."fetchedAt" DESC
         LIMIT 1
      ) pr ON true
      LEFT JOIN LATERAL (
        SELECT max(CASE WHEN w.hour = ${hourUtc} THEN w."precipMm" END) AS now_mm,
               sum(CASE WHEN w.hour < ${hourUtc} THEN w."precipMm" END) AS past3_mm,
               max(CASE WHEN w.hour > ${hourUtc} THEN w."precipMm" END) AS next_mm,
               max(CASE WHEN w.hour > ${hourUtc} THEN w."precipProb" END) AS next_prob
          FROM "WeatherForecast" w
         WHERE w."pointKey" = i."wardId"
           AND w.hour >= ${new Date(hourUtc.getTime() - 3 * 3600 * 1000)}
           AND w.hour <= ${new Date(hourUtc.getTime() + 3600 * 1000)}
      ) wx ON true
     WHERE i.id IN (${Prisma.join(ids)})`;

  for (const r of rows) {
    out.set(r.id, {
      bearingDeg: num(r.bearing),
      divided: Boolean(r.divided),
      roadClass: r.roadClass,
      lanes: num(r.lanes),
      nearSchoolOrHospital: Boolean(r.nearSchoolOrHospital),
      speedKmh: num(r.speed),
      freeFlowKmh: num(r.freeFlow),
      typicalDelayRatio: num(r.delayRatio),
      rainNowMm: num(r.rainNow),
      rainPast3hMm: num(r.rainPast3h),
      rainNextMm: num(r.rainNext),
      rainNextProb: num(r.rainNextProb),
      reports: num(r.reports),
    });
  }
  return out;
}

/** Weather for the trip from the wards at either end (used for hazards without a ward forecast). */
export async function loadTripWeather(
  points: Array<{ latitude: number; longitude: number }>,
  now = new Date()
): Promise<TripWeather | null> {
  const hourUtc = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  const pts = points.map((p) => Prisma.sql`ST_SetSRID(ST_MakePoint(${p.longitude}, ${p.latitude}), 4326)::geography`);
  const rows = await prisma.$queryRaw<Array<{ now_mm: number | null; past3_mm: number | null; next_mm: number | null; next_prob: number | null }>>`
    SELECT max(CASE WHEN w.hour = ${hourUtc} THEN w."precipMm" END) AS now_mm,
           max(past.s) AS past3_mm,
           max(CASE WHEN w.hour > ${hourUtc} THEN w."precipMm" END) AS next_mm,
           max(CASE WHEN w.hour > ${hourUtc} THEN w."precipProb" END) AS next_prob
      FROM "Ward" wd
      JOIN "WeatherForecast" w ON w."pointKey" = wd.id
      LEFT JOIN LATERAL (
        SELECT sum(x."precipMm") AS s FROM "WeatherForecast" x
         WHERE x."pointKey" = wd.id AND x.hour < ${hourUtc}
           AND x.hour >= ${new Date(hourUtc.getTime() - 3 * 3600 * 1000)}
      ) past ON true
     WHERE wd.geom IS NOT NULL
       AND (${Prisma.join(pts.map((g) => Prisma.sql`ST_Covers(wd.geom, ${g})`), " OR ")})
       AND w.hour >= ${hourUtc} AND w.hour <= ${new Date(hourUtc.getTime() + 3600 * 1000)}`;
  const r = rows[0];
  if (!r || (r.now_mm == null && r.past3_mm == null && r.next_mm == null)) return null;
  return {
    nowMm: Number(r.now_mm ?? 0),
    past3hMm: Number(r.past3_mm ?? 0),
    nextMm: Number(r.next_mm ?? 0),
    nextProb: Number(r.next_prob ?? 0),
  };
}
