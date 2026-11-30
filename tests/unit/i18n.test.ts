import { describe, expect, it } from "vitest";
import enMessages from "@/messages/en.json";
import knMessages from "@/messages/kn.json";
import { renderNotificationTemplate } from "@/lib/notifications/templates";

describe("G10 Kannada i18n dictionary & notification templates", () => {
  it("marks kn.json with _needs_review: true and includes every key from en.json", () => {
    expect((knMessages as Record<string, unknown>)._needs_review).toBe(true);

    const enKeys = Object.keys(enMessages);
    const knRecord = knMessages as Record<string, unknown>;

    for (const key of enKeys) {
      expect(typeof knRecord[key]).toBe("string");
      expect((knRecord[key] as string).trim().length).toBeGreaterThan(0);
    }
  });

  it("renders Kannada notification templates when language is kn", () => {
    const rendered = renderNotificationTemplate("CONFIRMED", {
      issueId: "issue-1",
      category: "POTHOLES",
      language: "kn",
    });
    expect(rendered.title).toBe("ವರದಿಯನ್ನು ಕಚೇರಿ ದೃಢಪಡಿಸಿದೆ");
    expect(rendered.link).toBe("/issue/issue-1");
  });
});
