import "server-only";
import { env, isConfigured } from "@/lib/env";
import { maskPhone } from "@/lib/notifications/mask";

export type WhatsAppSendResult =
  | { ok: true; messageId: string }
  | { ok: false; unconfigured?: boolean; nonRetryable?: boolean; statusCode?: number; error: string };

export function isWhatsAppActive(): boolean {
  return (
    env.WHATSAPP_ENABLED.toLowerCase() === "true" &&
    isConfigured("WHATSAPP_ACCESS_TOKEN") &&
    isConfigured("WHATSAPP_PHONE_NUMBER_ID")
  );
}

/**
 * Meta WhatsApp Cloud API adapter (test mode only unless Meta Business Verification is completed).
 * Treats HTTP 401 and Meta error code 190 (expired/invalid token) as non-retryable.
 */
export async function sendWhatsAppTemplate(opts: {
  to: string;
  templateName: string;
  parameters: string[];
  languageCode?: string;
}): Promise<WhatsAppSendResult> {
  if (!isWhatsAppActive()) {
    return { ok: false, unconfigured: true, error: "disabled — WhatsApp not enabled or key not set" };
  }

  const normalizedPhone = opts.to.replace(/[^0-9]/g, "");
  const url = `https://graph.facebook.com/v22.0/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID!)}/messages`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: normalizedPhone,
        type: "template",
        template: {
          name: opts.templateName,
          language: { code: opts.languageCode || "en" },
          components: [
            {
              type: "body",
              parameters: opts.parameters.map((text) => ({ type: "text", text })),
            },
          ],
        },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id: string }>;
      error?: { message?: string; code?: number };
    };

    if (!res.ok) {
      const metaCode = data.error?.code;
      const nonRetryable = res.status === 401 || metaCode === 190;
      console.warn(
        `[whatsapp] Cloud API failed for ${maskPhone(opts.to)} (status=${res.status}, code=${metaCode ?? "none"})`
      );
      return {
        ok: false,
        nonRetryable,
        statusCode: res.status,
        error: data.error?.message || `HTTP ${res.status}`,
      };
    }

    return { ok: true, messageId: data.messages?.[0]?.id || "wa-ok" };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error sending WhatsApp",
    };
  }
}
