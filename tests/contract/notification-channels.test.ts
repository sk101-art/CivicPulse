import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as webpush from "web-push";
import * as envModule from "@/lib/env";

const { mockSendNotification } = vi.hoisted(() => ({
  mockSendNotification: vi.fn(),
}));

vi.mock("web-push", async () => {
  const actual = await vi.importActual<typeof import("web-push")>("web-push");
  return {
    ...actual,
    default: {
      ...actual,
      sendNotification: mockSendNotification,
    },
    sendNotification: mockSendNotification,
  };
});
import { sendWebPushNotification } from "@/lib/external/webpush";
import { sendResendEmail, verifyUnsubscribeToken, buildUnsubscribeUrl } from "@/lib/external/email";
import { sendWhatsAppTemplate } from "@/lib/external/whatsapp";
import { maskEmail, maskPhone, maskPushEndpoint } from "@/lib/notifications/mask";

function loadFixture(name: string) {
  const p = path.join(process.cwd(), "tests", "fixtures", "notifications", name);
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

describe("G05: Notification channel adapters & masking", () => {
  const envMutable = envModule.env as Record<string, unknown>;

  afterEach(() => {
    delete envMutable.RESEND_API_KEY;
    delete envMutable.WHATSAPP_ACCESS_TOKEN;
    delete envMutable.WHATSAPP_PHONE_NUMBER_ID;
    envMutable.WHATSAPP_ENABLED = "false";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("masks emails, phone numbers, and push endpoints", () => {
    expect(maskEmail("citizen@example.com")).toBe("c***@example.com");
    expect(maskPhone("+919876543210")).toBe("+91******3210");
    expect(maskPushEndpoint("https://fcm.googleapis.com/fcm/send/abcdef123456")).toBe(
      "https://fcm.googleapis.com/...123456"
    );
  });

  it("webpush adapter returns unconfigured when VAPID keys are missing, and flags 410 Gone", async () => {
    vi.spyOn(envModule, "isConfigured").mockImplementation(() => false);

    const unconf = await sendWebPushNotification(
      { endpoint: "https://push.example/1", keys: { p256dh: "k", auth: "a" } },
      { title: "t", body: "b", link: "/" }
    );
    expect(unconf.ok).toBe(false);
    if (!unconf.ok) expect(unconf.unconfigured).toBe(true);

    const keys = webpush.generateVAPIDKeys();
    envMutable.NEXT_PUBLIC_VAPID_PUBLIC_KEY = keys.publicKey;
    envMutable.VAPID_PRIVATE_KEY = keys.privateKey;
    vi.spyOn(envModule, "isConfigured").mockImplementation(() => true);
    mockSendNotification.mockRejectedValueOnce({ statusCode: 410, message: "Gone" });

    const goneRes = await sendWebPushNotification(
      { endpoint: "https://push.example/1", keys: { p256dh: "k", auth: "a" } },
      { title: "t", body: "b", link: "/" }
    );
    expect(goneRes.ok).toBe(false);
    if (!goneRes.ok) expect(goneRes.gone).toBe(true);
  });

  it("email adapter sends via Resend fixture and generates valid HMAC unsubscribe URL", async () => {
    const fixture = loadFixture("synthetic-resend-success.json");
    envMutable.RESEND_API_KEY = "re_test_key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => fixture,
      })
    );

    const res = await sendResendEmail({
      to: "citizen@example.com",
      userId: "user-123",
      subject: "Update",
      body: "Fixed",
      link: "/issue/1",
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.messageId).toBe(fixture.id);

    const unsubUrl = new URL(buildUnsubscribeUrl("user-123"));
    expect(verifyUnsubscribeToken("user-123", unsubUrl.searchParams.get("token")!)).toBe(true);
    expect(verifyUnsubscribeToken("other-user", unsubUrl.searchParams.get("token")!)).toBe(false);
  });

  it("whatsapp adapter stays disabled by default, succeeds with fixture, and marks 401/190 non-retryable", async () => {
    envMutable.WHATSAPP_ENABLED = "false";
    const disabled = await sendWhatsAppTemplate({
      to: "+919876543210",
      templateName: "civicpulse_issue_update",
      parameters: ["Pothole", "Confirmed", "https://example.com"],
    });
    expect(disabled.ok).toBe(false);
    if (!disabled.ok) expect(disabled.unconfigured).toBe(true);

    envMutable.WHATSAPP_ENABLED = "true";
    envMutable.WHATSAPP_ACCESS_TOKEN = "wa_test";
    envMutable.WHATSAPP_PHONE_NUMBER_ID = "12345";

    const okFixture = loadFixture("synthetic-whatsapp-success.json");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => okFixture })
    );
    const okRes = await sendWhatsAppTemplate({
      to: "+919876543210",
      templateName: "civicpulse_issue_update",
      parameters: ["Pothole", "Confirmed", "https://example.com"],
    });
    expect(okRes.ok).toBe(true);

    const errFixture = loadFixture("synthetic-whatsapp-401.json");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({ ok: false, status: 401, json: async () => errFixture })
    );
    const errRes = await sendWhatsAppTemplate({
      to: "+919876543210",
      templateName: "civicpulse_issue_update",
      parameters: ["Pothole", "Confirmed", "https://example.com"],
    });
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) expect(errRes.nonRetryable).toBe(true);
  });
});
