"use client";

import { useState } from "react";
import { signOut } from "next-auth/react";
import { Download, Trash2, ShieldCheck } from "lucide-react";

export function AccountPrivacyView({ email }: { email: string }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error?.message || "Failed to delete account.");
      } else {
        setDeleted(true);
        await signOut({ callbackUrl: "/privacy" });
      }
    } catch {
      setError("Network error deleting account.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      <div className="space-y-1">
        <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#527B7A]">
          <ShieldCheck className="w-4 h-4" /> DPDP Act 2023 Controls
        </div>
        <h1 className="text-2xl font-display font-bold text-[#293732]">
          Your Data &amp; Account Privacy
        </h1>
        <p className="text-xs text-[#65736B]">Signed in as {email}</p>
      </div>

      <section className="bg-white rounded-2xl border border-[#DDDCD3] p-5 space-y-3">
        <h2 className="text-sm font-bold text-[#293732]">Download my data</h2>
        <p className="text-xs text-[#65736B]">
          Export a JSON copy of your profile, submitted reports, verification votes, and notification preferences.
        </p>
        <a
          href="/api/account/export"
          download
          className="inline-flex items-center gap-2 rounded-xl bg-[#355858] px-4 py-2 text-xs font-semibold text-white hover:bg-[#293732]"
        >
          <Download className="w-4 h-4" /> Download my data (JSON)
        </a>
      </section>

      <section className="bg-white rounded-2xl border border-[#E6B8AF] p-5 space-y-3">
        <h2 className="text-sm font-bold text-[#8E4135] flex items-center gap-2">
          <Trash2 className="w-4 h-4" /> Delete my account
        </h2>
        <p className="text-xs text-[#65736B]">
          Removes your personal name, email, push subscriptions, notification preferences, and revokes device signing keys. Submitted road-issue reports remain anonymised so public accountability records stay intact.
        </p>

        {error && (
          <div className="rounded-xl bg-[#FDF3F2] border border-[#E6B8AF] px-3 py-2 text-xs text-[#8E4135]">
            {error}
          </div>
        )}
        {deleted && (
          <div className="rounded-xl bg-[#EAF2F0] border border-[#D0E2DF] px-3 py-2 text-xs text-[#355858]">
            Your personal account data has been deleted and anonymised.
          </div>
        )}

        <form onSubmit={handleDelete} className="space-y-3">
          <div>
            <label className="block text-xs text-[#65736B] mb-1">
              Confirm with your password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your current password"
              className="w-full rounded-xl border border-[#DDDCD3] px-3 py-2 text-xs"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !password}
            className="rounded-xl bg-[#B76F60] px-4 py-2 text-xs font-semibold text-white hover:bg-[#8E4135] disabled:opacity-50"
          >
            {busy ? "Deleting account..." : "Permanently delete my account"}
          </button>
        </form>
      </section>
    </div>
  );
}
