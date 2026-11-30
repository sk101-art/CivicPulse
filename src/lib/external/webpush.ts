import "server-only";
import * as webpush from "web-push";
import { env, isConfigured } from "@/lib/env";
import { maskPushEndpoint } from "@/lib/notifications/mask";

export interface WebPushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface WebPushPayload {
  title: string;
  body: string;
  link: string;
}

export type WebPushSendResult =
  | { ok: true; statusCode: number }
  | { ok: false; unconfigured?: boolean; gone?: boolean; statusCode?: number; error: string };

export function isWebPushConfigured(): boolean {
  return isConfigured("NEXT_PUBLIC_VAPID_PUBLIC_KEY") && isConfigured("VAPID_PRIVATE_KEY");
}

export async function sendWebPushNotification(
  subscription: WebPushSubscriptionInput,
  payload: WebPushPayload
): Promise<WebPushSendResult> {
  if (!isWebPushConfigured()) {
    return { ok: false, unconfigured: true, error: "disabled — key not set" };
  }

  webpush.setVapidDetails(
    env.VAPID_SUBJECT,
    env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    env.VAPID_PRIVATE_KEY!
  );

  try {
    const res = await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: subscription.keys,
      },
      JSON.stringify(payload)
    );
    return { ok: true, statusCode: res.statusCode };
  } catch (err: unknown) {
    const statusCode =
      typeof err === "object" && err !== null && "statusCode" in err
        ? Number((err as { statusCode: unknown }).statusCode)
        : undefined;
    const gone = statusCode === 404 || statusCode === 410;
    const message = err instanceof Error ? err.message : "Web push failed";
    console.warn(
      `[webpush] Delivery failed for ${maskPushEndpoint(subscription.endpoint)} (status=${statusCode ?? "unknown"}): ${message}`
    );
    return {
      ok: false,
      gone,
      statusCode,
      error: message,
    };
  }
}
