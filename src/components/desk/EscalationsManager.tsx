"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2, Plus, RefreshCw } from "lucide-react";
import { formatDateTimeIST } from "@/lib/time/ist";

interface WardOption {
  id: string;
  code: string;
  name: string;
  zoneName: string | null;
}

interface ContactItem {
  id: string;
  wardId: string | null;
  zone: string | null;
  level: "L1" | "L2" | "L3";
  title: string;
  name: string;
  email: string | null;
  whatsapp: string | null;
  active: boolean;
  isSeed: boolean;
  ward: WardOption | null;
}

interface EscalationRow {
  id: string;
  issueId: string;
  level: "L1" | "L2" | "L3";
  triggeredAt: string;
  notifiedAt: string | null;
  acknowledgedAt: string | null;
  note: string | null;
  contact: { id: string; level: string; title: string; name: string };
  issue: { id: string; category: string; status: string; address: string | null };
}

export function EscalationsManager() {
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [escalations, setEscalations] = useState<EscalationRow[]>([]);
  const [wards, setWards] = useState<WardOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [level, setLevel] = useState<"L1" | "L2" | "L3">("L1");
  const [wardId, setWardId] = useState("");
  const [zone, setZone] = useState("");
  const [title, setTitle] = useState("Ward engineer");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");

  const [ackNotes, setAckNotes] = useState<Record<string, string>>({});
  const [ackBusyId, setAckBusyId] = useState<string | null>(null);

  const loadData = useCallback(async (withSpinner = true) => {
    if (withSpinner) setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/escalations/contacts", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to load escalations");
      } else {
        setContacts(data.contacts || []);
        setEscalations(data.recentEscalations || []);
        setWards(data.wards || []);
      }
    } catch {
      setError("Network error loading escalation contacts.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/escalations/contacts", { cache: "no-store" })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (!active) return;
        if (!ok) {
          setError(data?.error?.message || "Failed to load escalations");
        } else {
          setContacts(data.contacts || []);
          setEscalations(data.recentEscalations || []);
          setWards(data.wards || []);
        }
      })
      .catch(() => {
        if (active) setError("Network error loading escalation contacts.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLevelChange = (nextLevel: "L1" | "L2" | "L3") => {
    setLevel(nextLevel);
    setTitle(
      nextLevel === "L1"
        ? "Ward engineer"
        : nextLevel === "L2"
          ? "Zonal officer"
          : "Corporator"
    );
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/escalations/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wardId: wardId || null,
          zone: zone.trim() || null,
          level,
          title: title.trim(),
          name: name.trim(),
          email: email.trim() || null,
          whatsapp: whatsapp.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to add contact");
      } else {
        setName("");
        setEmail("");
        setWhatsapp("");
        await loadData();
      }
    } catch {
      setError("Failed to save escalation contact.");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (contact: ContactItem) => {
    try {
      const res = await fetch("/api/escalations/contacts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: contact.id, active: !contact.active }),
      });
      if (res.ok) await loadData();
    } catch {
      setError("Failed to update contact status.");
    }
  };

  const handleAcknowledge = async (escalationId: string) => {
    const note = (ackNotes[escalationId] || "").trim();
    if (!note) {
      setError("Please enter an acknowledgement note.");
      return;
    }
    setAckBusyId(escalationId);
    setError(null);
    try {
      const res = await fetch(`/api/escalations/${escalationId}/acknowledge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to acknowledge escalation");
      } else {
        setAckNotes((prev) => ({ ...prev, [escalationId]: "" }));
        await loadData();
      }
    } catch {
      setError("Network error acknowledging escalation.");
    } finally {
      setAckBusyId(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#293732]">
            Escalation Chain &amp; Contacts
          </h1>
          <p className="text-sm text-[#65736B]">
            L1 at SLA breach → L2 after 48h without progress → L3 after 7d. Acknowledgement pauses further escalation for 72h.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-2 rounded-xl border border-[#DDDCD3] bg-white px-3 py-2 text-xs font-medium text-[#293732] hover:bg-[#FAF9F5]"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#E6B8AF] bg-[#FDF3F2] px-4 py-3 text-sm text-[#8E4135]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleAddContact}
          className="bg-white rounded-2xl border border-[#DDDCD3] p-5 space-y-3 h-fit"
        >
          <div className="flex items-center gap-2 text-[#293732] font-semibold text-sm">
            <Plus className="w-4 h-4 text-[#527B7A]" />
            Add Escalation Contact
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#65736B] mb-1">Level</label>
              <select
                value={level}
                onChange={(e) => handleLevelChange(e.target.value as "L1" | "L2" | "L3")}
                className="w-full rounded-xl border border-[#DDDCD3] px-3 py-2 text-xs bg-white"
              >
                <option value="L1">L1 · Ward engineer</option>
                <option value="L2">L2 · Zonal officer</option>
                <option value="L3">L3 · Corporator</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#65736B] mb-1">Ward (optional)</label>
              <select
                value={wardId}
                onChange={(e) => setWardId(e.target.value)}
                className="w-full rounded-xl border border-[#DDDCD3] px-3 py-2 text-xs bg-white"
              >
                <option value="">All / Zone fallback</option>
                {wards.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#65736B] mb-1">Zone (optional)</label>
            <input
              type="text"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              placeholder="e.g. Mahadevapura"
              className="w-full rounded-xl border border-[#DDDCD3] px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs text-[#65736B] mb-1">Public Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Zonal officer"
              className="w-full rounded-xl border border-[#DDDCD3] px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs text-[#65736B] mb-1">Officer Name (desk-only)</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              className="w-full rounded-xl border border-[#DDDCD3] px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs text-[#65736B] mb-1">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="officer@bbmp.gov.in"
              className="w-full rounded-xl border border-[#DDDCD3] px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs text-[#65736B] mb-1">WhatsApp (optional)</label>
            <input
              type="text"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              placeholder="+91..."
              className="w-full rounded-xl border border-[#DDDCD3] px-3 py-2 text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-[#355858] text-white py-2 text-xs font-semibold hover:bg-[#293732] disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Contact"}
          </button>
        </form>

        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white rounded-2xl border border-[#DDDCD3] p-5">
            <h2 className="text-sm font-bold text-[#293732] mb-3">
              Recent Escalations ({escalations.length})
            </h2>
            {loading ? (
              <div className="py-6 text-center text-xs text-[#65736B] flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading escalations...
              </div>
            ) : escalations.length === 0 ? (
              <p className="text-xs text-[#65736B] py-4">
                No escalations triggered yet.
              </p>
            ) : (
              <div className="space-y-3">
                {escalations.map((esc) => (
                  <div
                    key={esc.id}
                    className="rounded-xl border border-[#E5E9E3] bg-[#FAF9F5] p-3 text-xs space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#B76F60] text-white font-bold">
                          {esc.level}
                        </span>
                        <span className="font-semibold text-[#293732]">
                          {esc.contact.title} ({esc.contact.name})
                        </span>
                        <span className="text-[#65736B]">
                          · {esc.issue.category.replace(/_/g, " ")}
                        </span>
                      </div>
                      <Link
                        href={`/issue/${esc.issue.id}`}
                        className="text-[#355858] underline font-medium"
                      >
                        View Issue
                      </Link>
                    </div>
                    <div className="text-[#65736B]">
                      Triggered: {formatDateTimeIST(esc.triggeredAt)}
                      {esc.notifiedAt ? ` · Notified: ${formatDateTimeIST(esc.notifiedAt)}` : ""}
                    </div>
                    {esc.acknowledgedAt ? (
                      <div className="flex items-center gap-1.5 text-[#537C60] font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Acknowledged {formatDateTimeIST(esc.acknowledgedAt)}: {esc.note}
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={ackNotes[esc.id] || ""}
                          onChange={(e) =>
                            setAckNotes((prev) => ({ ...prev, [esc.id]: e.target.value }))
                          }
                          placeholder="Acknowledgement note (pauses 72h)..."
                          className="flex-1 rounded-lg border border-[#DDDCD3] bg-white px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={ackBusyId === esc.id}
                          onClick={() => void handleAcknowledge(esc.id)}
                          className="rounded-lg bg-[#355858] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#293732] disabled:opacity-50"
                        >
                          {ackBusyId === esc.id ? "Saving..." : "Acknowledge"}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#DDDCD3] p-5">
            <h2 className="text-sm font-bold text-[#293732] mb-3">
              Configured Contacts ({contacts.length})
            </h2>
            <div className="divide-y divide-[#E5E9E3] text-xs">
              {contacts.map((c) => (
                <div key={c.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#355858]">{c.level}</span>
                      <span className="font-semibold text-[#293732]">
                        {c.title} — {c.name}
                      </span>
                      {c.isSeed && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#F5ECD9] px-1.5 py-0.5 text-[10px] font-medium text-[#7A5614]">
                          <AlertTriangle className="w-2.5 h-2.5" /> Seed
                        </span>
                      )}
                    </div>
                    <div className="text-[#65736B]">
                      {c.ward ? `${c.ward.code} (${c.ward.name})` : c.zone || "Global fallback"}
                      {c.email ? ` · ${c.email}` : ""}
                      {c.whatsapp ? ` · ${c.whatsapp}` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void toggleActive(c)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                      c.active
                        ? "bg-[#EAF2F0] text-[#355858]"
                        : "bg-[#EFEFE9] text-[#65736B]"
                    }`}
                  >
                    {c.active ? "Active" : "Paused"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
