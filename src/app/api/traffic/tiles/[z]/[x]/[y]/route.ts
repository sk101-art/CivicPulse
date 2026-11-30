import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api/auth";
import { env, isConfigured } from "@/lib/env";

/**
 * GET /api/traffic/tiles/:z/:x/:y — TomTom live traffic-flow tiles, proxied so the TomTom key stays
 * on the server (no NEXT_PUBLIC key in the browser bundle).
 *
 * Free-tier safe: tiles come from TomTom's map-display allowance (separate from routing calls),
 * are limited to India at street-level zooms, cached by the browser for two minutes, and capped
 * per server instance per day so a runaway client cannot exhaust the allowance.
 */
const DAILY_TILE_CAP = 15_000;
let day = "";
let served = 0;

// 1×1 transparent PNG: "no traffic overlay here" without a broken-image tile.
const EMPTY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

function empty(status = 200) {
  return new NextResponse(new Uint8Array(EMPTY_PNG), {
    status,
    headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=300" },
  });
}

/** Tile x/y → longitude/latitude of its north-west corner. */
function tileLng(x: number, z: number) {
  return (x / 2 ** z) * 360 - 180;
}
function tileLat(y: number, z: number) {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ z: string; x: string; y: string }> }
) {
  const auth = await withAuth();
  if (auth.error) return auth.error;

  const p = await params;
  const z = Number(p.z);
  const x = Number(p.x);
  const y = Number(String(p.y).replace(/\.png$/, ""));
  if (![z, x, y].every(Number.isInteger) || z < 10 || z > 18 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) {
    return empty();
  }
  // India only (same box the router enforces).
  const west = tileLng(x, z);
  const east = tileLng(x + 1, z);
  const north = tileLat(y, z);
  const south = tileLat(y + 1, z);
  if (east < 68 || west > 98 || north < 6 || south > 38) return empty();

  if (!isConfigured("TOMTOM_API_KEY")) return empty();

  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    served = 0;
  }
  if (served >= DAILY_TILE_CAP) return empty();
  served++;

  try {
    const url = `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/${z}/${x}/${y}.png?key=${encodeURIComponent(env.TOMTOM_API_KEY!)}&tileSize=256`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return empty();
    const body = new Uint8Array(await res.arrayBuffer());
    return new NextResponse(body, {
      status: 200,
      headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=120" },
    });
  } catch {
    return empty();
  }
}
