"use client";

import React, { useState } from "react";

interface NotificationPreferencesData {
  webPush: boolean;
  email: boolean;
  whatsapp: boolean;
  whatsappNumber: string | null;
  whatsappConsentAt: string | null;
  language: string;
  quietHours: boolean;
}

export function NotificationPreferencesForm({
  initial,
  vapidPublicKey,
}: {
  initial: NotificationPreferencesData;
  vapidPublicKey: string | null;
}) {
  const [webPush, setWebPush] = useState(initial.webPush);
  const [email, setEmail] = useState(initial.email);
  const [whatsapp, setWhatsapp] = useState(initial.whatsapp);
  const [whatsappNumber, setWhatsappNumber] = useState(initial.whatsappNumber ?? "");
  const [whatsappConsentAccepted, setWhatsappConsentAccepted] = useState(
    Boolean(initial.whatsappConsentAt)
  );
  const [language, setLanguage] = useState(initial.language || "en");
  const [quietHours, setQuietHours] = useState(initial.quietHours);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/notifications/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          webPush,
          email,
          whatsapp,
          whatsappNumber: whatsappNumber.trim() || null,
          whatsappConsentAccepted,
          language,
          quietHours,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to save preferences");
      setStatusMsg("Notification preferences saved.");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Could not save preferences.");
    } finally {
      setBusy(false);
    }
  };

  const handleEnableBrowserPush = async () => {
    setStatusMsg(null);
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !vapidPublicKey) {
      setStatusMsg("Web Push is unavailable in this browser or VAPID key is not set.");
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: vapidPublicKey,
      });
      const json = sub.toJSON();
      const res = await fetch("/api/notifications/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      if (!res.ok) throw new Error("Failed to register push subscription");
      setWebPush(true);
      setStatusMsg("Browser push notifications enabled.");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Push permission denied.");
    }
  };

  const handleTestNotification = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/notifications/preferences", { method: "POST" });
      if (!res.ok) throw new Error("Failed to queue test notification");
      setStatusMsg("Test notification queued (in-app sent immediately; external channels on next 2m job).");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Failed to send test notification.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-4 rounded-2xl border border-[#DDDCD3] bg-white p-6 text-sm">
      <div className="space-y-3">
        <label className="flex items-center justify-between gap-3">
          <span>Web Push notifications</span>
          <input type="checkbox" checked={webPush} onChange={(e) => setWebPush(e.target.checked)} />
        </label>
        {vapidPublicKey && (
          <button
            type="button"
            onClick={() => void handleEnableBrowserPush()}
            className="rounded-lg border border-[#DDDCD3] bg-[#FAF9F5] px-3 py-1.5 text-xs font-semibold"
          >
            Subscribe this browser to Web Push
          </button>
        )}

        <label className="flex items-center justify-between gap-3">
          <span>Email notifications (Resend free tier)</span>
          <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} />
        </label>

        <div className="space-y-2 rounded-xl border border-[#DDDCD3] bg-[#FAF9F5] p-3">
          <label className="flex items-center justify-between gap-3">
            <span>WhatsApp updates (opt-in, test mode)</span>
            <input type="checkbox" checked={whatsapp} onChange={(e) => setWhatsapp(e.target.checked)} />
          </label>
          <input
            type="tel"
            placeholder="+91 9876543210"
            value={whatsappNumber}
            onChange={(e) => setWhatsappNumber(e.target.value)}
            className="w-full rounded-lg border border-[#DDDCD3] bg-white px-3 py-2 text-xs"
          />
          <label className="flex items-start gap-2 text-xs text-[#65736B]">
            <input
              type="checkbox"
              checked={whatsappConsentAccepted}
              onChange={(e) => setWhatsappConsentAccepted(e.target.checked)}
            />
            <span>
              I consent to receive CivicPulse issue status updates on WhatsApp and understand I can opt out any time.
            </span>
          </label>
        </div>

        <label className="flex items-center justify-between gap-3">
          <span>Quiet hours (21:00–08:00 IST)</span>
          <input type="checkbox" checked={quietHours} onChange={(e) => setQuietHours(e.target.checked)} />
        </label>

        <label className="block text-xs font-semibold">
          Preferred language
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[#DDDCD3] bg-white px-3 py-2 text-xs"
          >
            <option value="en">English</option>
            <option value="kn">ಕನ್ನಡ (Kannada)</option>
          </select>
        </label>
      </div>

      {statusMsg && (
        <p role="status" className="rounded-lg bg-[#FAF9F5] px-3 py-2 text-xs text-[#293732]">
          {statusMsg}
        </p>
      )}

      <div className="flex flex-wrap gap-2 pt-2">
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-[#355858] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          Save preferences
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleTestNotification()}
          className="rounded-xl border border-[#355858] px-4 py-2 text-xs font-semibold text-[#355858] disabled:opacity-50"
        >
          Send test notification
        </button>
      </div>
    </form>
  );
}
