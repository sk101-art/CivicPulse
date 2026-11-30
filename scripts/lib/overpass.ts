/** Overpass query building for ward road imports (pure, no network). */

export interface Bbox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Major road classes only: what routing, hazard matching and the demo scenario need. */
export const MAJOR_ROAD_REGEX = "^(motorway|trunk|primary|secondary|tertiary)(_link)?$";
/** The importer flags roads within 200 m of these as near a school or hospital. */
export const SENSITIVE_AMENITY_REGEX = "^(school|hospital|clinic|college|university)$";

/** Grow a bbox by `marginDeg` on every side so roads on the boundary are included. */
export function padBbox(b: Bbox, marginDeg: number): Bbox {
  return {
    south: b.south - marginDeg,
    west: b.west - marginDeg,
    north: b.north + marginDeg,
    east: b.east + marginDeg,
  };
}

export function buildOverpassQuery(b: Bbox): string {
  for (const v of [b.south, b.west, b.north, b.east]) {
    if (!Number.isFinite(v)) throw new Error("Bounding box has a non-numeric edge.");
  }
  if (b.south >= b.north || b.west >= b.east) throw new Error("Bounding box is empty or inverted.");
  const box = [b.south, b.west, b.north, b.east].map((v) => v.toFixed(6)).join(",");
  return [
    "[out:json][timeout:90];",
    "(",
    `  way["highway"~"${MAJOR_ROAD_REGEX}"](${box});`,
    `  node["amenity"~"${SENSITIVE_AMENITY_REGEX}"](${box});`,
    `  way["amenity"~"${SENSITIVE_AMENITY_REGEX}"](${box});`,
    ");",
    "out geom;",
  ].join("\n");
}
