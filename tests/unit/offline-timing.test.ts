import { describe, it, expect } from "vitest";
import { offlineTimingNote } from "@/lib/issues/merge";

describe("offline report timing", () => {
  it("records when the photo was taken and when it was uploaded", () => {
    const note = offlineTimingNote(new Date("2026-12-01T08:35:00Z"), new Date("2026-12-01T11:00:00Z"));
    expect(note).toMatch(/^Captured offline at .+, uploaded at .+ \(2 h 25 min later\)$/);
  });

  it("uses minutes for short gaps", () => {
    expect(offlineTimingNote(new Date("2026-12-01T08:35:00Z"), new Date("2026-12-01T08:52:00Z"))).toMatch(/\(17 min later\)/);
  });
});
