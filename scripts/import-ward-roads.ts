/**
 * Imports one ward's major roads from OpenStreetMap into RoadSegment.
 *
 * The committed data/osm/pilot.json only covers the Bellandur / Kadubeesanahalli stretch of ORR.
 * Any other ward has no road segments, so safe-route hazard scoring and the highway demo scenario
 * have nothing to work with there. This reads the ward's boundary from the database, asks the public
 * Overpass API for its motorway…tertiary roads (plus schools and hospitals, which raise road
 * sensitivity), saves the response to data/osm/, and loads it with the existing importer
 * (scripts/import-osm-segments.ts, idempotent on the OSM way id).
 *
 * Costs nothing: Overpass is free, and the traffic job samples by open issue, not by road, so
 * more roads do not spend TomTom quota.
 *
 * Usage (from the repo root):
 *   npx tsx scripts/import-ward-roads.ts                    fetch + save, show what would be imported
 *   npx tsx scripts/import-ward-roads.ts --apply            also write the roads to the database
 *   --ward=Mahadevapura | --ward=22 | --ward-id=<id>        pick the ward (default: Mahadevapura)
 */
import fs from "fs";
import path from "path";
import { resolveDbTarget, createPool, assertDbTarget, describeTarget } from "./lib/db-target";
import { buildOverpassQuery, padBbox, type Bbox } from "./lib/overpass";
import { importOsmSegments } from "./import-osm-segments";

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const MARGIN_DEG = 0.003; // ~330 m, so roads running along the boundary are included

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return undefined;
  const eq = hit.indexOf("=");
  return eq === -1 ? "" : hit.slice(eq + 1);
}

interface WardRow extends Bbox {
  id: string;
  name: string;
  wardNumber: number | null;
}

async function fetchOverpass(query: string): Promise<unknown> {
  let lastError = "";
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "CivicPulse/1.0 (ward road import)",
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (res.ok) return await res.json();
      lastError = `${url} answered HTTP ${res.status}`;
    } catch (err) {
      lastError = `${url}: ${err instanceof Error ? err.message : String(err)}`;
    }
    console.log(`  ${lastError}; trying the next Overpass server…`);
  }
  throw new Error(`Overpass unavailable (${lastError}). Wait a minute and run again.`);
}

async function main() {
  const apply = arg("apply") !== undefined;
  const target = resolveDbTarget(["DIRECT_DATABASE_URL", "APP_DATABASE_URL", "DATABASE_URL"]);
  const pool = createPool(target);

  try {
    await assertDbTarget(pool, target);
    console.log(`Target: ${describeTarget(target)}`);

    const wardIdArg = arg("ward-id");
    const wardArg = arg("ward") ?? "Mahadevapura";
    const bboxCols = `ST_YMin(geom::geometry) AS south, ST_XMin(geom::geometry) AS west,
                      ST_YMax(geom::geometry) AS north, ST_XMax(geom::geometry) AS east`;
    const { rows: wards } = wardIdArg
      ? await pool.query<WardRow>(
          `SELECT id, name, "wardNumber", ${bboxCols} FROM "Ward" WHERE id = $1 AND geom IS NOT NULL`,
          [wardIdArg]
        )
      : /^\d+$/.test(wardArg)
      ? await pool.query<WardRow>(
          `SELECT id, name, "wardNumber", ${bboxCols} FROM "Ward"
            WHERE "wardNumber" = $1 AND "isLegacy" = false AND geom IS NOT NULL
            ORDER BY "isOperationalArea" DESC LIMIT 10`,
          [Number(wardArg)]
        )
      : await pool.query<WardRow>(
          `SELECT id, name, "wardNumber", ${bboxCols} FROM "Ward"
            WHERE name ILIKE $1 AND "isLegacy" = false AND geom IS NOT NULL
            ORDER BY "isOperationalArea" DESC, "wardNumber" ASC LIMIT 10`,
          [`%${wardArg}%`]
        );
    if (wards.length === 0) {
      throw new Error(`No ward with a boundary matches "${wardIdArg ?? wardArg}". Try --ward=<number> or --ward-id=<id>.`);
    }
    if (wards.length > 1 && !wardIdArg) {
      console.log("Several wards match; using the first. Pass --ward-id to choose another:");
      for (const w of wards) console.log(`  ${w.id}  #${w.wardNumber ?? "?"}  ${w.name}`);
    }
    const ward = wards[0];
    const box = padBbox(ward, MARGIN_DEG);
    console.log(
      `Ward: #${ward.wardNumber ?? "?"} ${ward.name} (${ward.id})\n` +
        `Area: lat ${box.south.toFixed(4)}–${box.north.toFixed(4)}, lng ${box.west.toFixed(4)}–${box.east.toFixed(4)}`
    );

    console.log("Asking OpenStreetMap (Overpass) for major roads…");
    const data = (await fetchOverpass(buildOverpassQuery(box))) as {
      elements?: Array<{ type: string; tags?: Record<string, string>; geometry?: unknown[] }>;
    };
    const elements = data.elements ?? [];
    const roads = elements.filter((e) => e.type === "way" && e.tags?.highway && (e.geometry?.length ?? 0) >= 2);
    if (roads.length === 0) throw new Error("OpenStreetMap returned no major roads for this area.");

    const byClass = new Map<string, number>();
    const names = new Set<string>();
    for (const r of roads) {
      byClass.set(r.tags!.highway, (byClass.get(r.tags!.highway) ?? 0) + 1);
      if (r.tags!.name && ["motorway", "trunk", "primary"].includes(r.tags!.highway)) names.add(r.tags!.name);
    }
    console.log(
      `Found ${roads.length} road ways: ` +
        [...byClass.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${n} ${c}`).join(", ")
    );
    if (names.size) console.log(`Main roads: ${[...names].slice(0, 8).join(" · ")}`);

    const dir = path.join(process.cwd(), "data", "osm");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `ward-${ward.wardNumber ?? ward.id}.json`);
    fs.writeFileSync(file, JSON.stringify(data));
    console.log(`Saved ${path.relative(process.cwd(), file)}`);

    if (!apply) {
      console.log("\nDry run. Nothing written to the database. Add --apply to import these roads.");
      return;
    }

    const result = await importOsmSegments(file);
    console.log(`Imported: ${JSON.stringify(result)}`);

    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM "RoadSegment" s, "Ward" w
        WHERE w.id = $1 AND s.geom IS NOT NULL AND ST_Intersects(s.geom, w.geom)
          AND s."roadClass" IN ('motorway','trunk','primary','secondary','tertiary')`,
      [ward.id]
    );
    console.log(`\n${rows[0]?.n ?? 0} major road segments now lie in ${ward.name}. Next: npm run seed:demo-highway`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
