import "server-only";
import crypto from "node:crypto";
import { env, isConfigured } from "@/lib/env";
import { maskEmail } from "@/lib/notifications/mask";

export const EMAIL_DAILY_CAP = 95;

export function signUnsubscribeToken(userId: string): string {
  const secret = env.NEXTAUTH_SECRET || "civicpulse-unsubscribe-dev-secret";
  return crypto.createHmac("sha256", secret).update(userId).digest("hex");
}

export function verifyUnsubscribeToken(userId: string, token: string): boolean {
  const expected = signUnsubscribeToken(userId);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function buildUnsubscribeUrl(userId: string): string {
  const base = (env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "");
  const token = signUnsubscribeToken(userId);
  return `${base}/api/notifications/unsubscribe?uid=${encodeURIComponent(userId)}&token=${encodeURIComponent(token)}`;
}

export type EmailSendResult =
  | { ok: true; messageId: string }
  | { ok: false; unconfigured?: boolean; nonRetryable?: boolean; statusCode?: number; error: string };

export async function sendResendEmail(opts: {
  to: string;
  userId: string;
  subject: string;
  body: string;
  link: string;
}): Promise<EmailSendResult> {
  if (!isConfigured("RESEND_API_KEY")) {
    return { ok: false, unconfigured: true, error: "disabled — key not set" };
  }

  const base = (env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "");
  const fullLink = opts.link.startsWith("http") ? opts.link : `${base}${opts.link}`;
  const unsubUrl = buildUnsubscribeUrl(opts.userId);
  const text = `${opts.body}\n\nView details: ${fullLink}\n\nUnsubscribe from CivicPulse emails: ${unsubUrl}`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.RESEND_FROM_EMAIL,
        to: [opts.to],
        subject: opts.subject,
        text,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) {
      const nonRetryable = res.status === 401 || res.status === 403 || res.status === 422;
      console.warn(
        `[email] Resend failed for ${maskEmail(opts.to)} (status=${res.status}): ${data.message || "error"}`
      );
      return {
        ok: false,
        nonRetryable,
        statusCode: res.status,
        error: data.message || `HTTP ${res.status}`,
      };
    }

    return { ok: true, messageId: data.id || "resend-ok" };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error sending email",
    };
  }
}
