import { describe, it, expect } from "vitest";
import { buildOverpassQuery, padBbox } from "../../scripts/lib/overpass";

describe("ward road import query", () => {
  const ward = { south: 12.98, west: 77.68, north: 13.0, east: 77.7 };

  it("asks for major roads and school/hospital points inside the padded ward box", () => {
    const q = buildOverpassQuery(padBbox(ward, 0.003));
    expect(q).toContain("[out:json]");
    expect(q).toContain('way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"](12.977000,77.677000,13.003000,77.703000);');
    expect(q).toContain('node["amenity"~"^(school|hospital|clinic|college|university)$"]');
    expect(q.trim().endsWith("out geom;")).toBe(true);
    expect(q).not.toContain("residential");
  });

  it("refuses an empty or inverted box rather than querying the whole planet", () => {
    expect(() => buildOverpassQuery({ south: 13, west: 77.7, north: 12.9, east: 77.6 })).toThrow(/empty or inverted/);
    expect(() => buildOverpassQuery({ south: NaN, west: 77.6, north: 13, east: 77.7 })).toThrow(/non-numeric/);
  });
});
