"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Loader2, Send, Users } from "lucide-react";
import { formatTimeIST } from "@/lib/time/ist";
import { formatMaterialsForDispatch, MATERIALS_LABEL } from "../../../config/materials";

interface CrewOption {
  id: string;
  name: string;
  role: string;
}

interface MultiCrewResult {
  crewPlans: Array<{
    crewId: string;
    crewName: string;
    crewRole: string;
    totalEstimatedMinutes: number;
    shiftMinutes: number;
    stops: Array<{
      stopId: string;
      sequence: number;
      category: string;
      band: string;
      address: string | null;
      urgent: boolean;
      serviceMinutes: number;
      arriveAt: string;
      leaveAt: string;
      workWindowMovedMinutes: number;
      workWindowFlagged: boolean;
      workWindowReason: string | null;
      materials: Array<{ item: string; unit: string; quantity: number }>;
    }>;
    materialsTotals: Array<{ item: string; unit: string; quantity: number; note: string }>;
  }>;
  unassigned: Array<{ stopId: string; category: string; reason: string }>;
}

const CREW_COLORS = ["#355858", "#B76F60", "#4F6D7A", "#7A5614", "#537C60"];

export function MultiCrewPanel({
  personnels,
  selectedStopIds,
  start,
  shiftHours,
  onDispatched,
}: {
  personnels: CrewOption[];
  selectedStopIds: string[];
  start: { lat: number; lng: number; label: string };
  shiftHours: number;
  onDispatched: () => void;
}) {
  const [selectedCrewIds, setSelectedCrewIds] = useState<string[]>(
    personnels.slice(0, 2).map((p) => p.id)
  );
  const [planning, setPlanning] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [activeCrewIdx, setActiveCrewIdx] = useState(0);
  const [result, setResult] = useState<MultiCrewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toggleCrew = (id: string) => {
    setSelectedCrewIds((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]
    );
  };

  const runPlan = async () => {
    if (selectedCrewIds.length === 0 || selectedStopIds.length === 0) {
      setError("Select at least one crew and one work order.");
      return;
    }
    setPlanning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/desk/route-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stopIds: selectedStopIds,
          start,
          shiftHours,
          personnelIds: selectedCrewIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to plan multi-crew routes.");
      } else {
        setResult(data as MultiCrewResult);
        setActiveCrewIdx(0);
      }
    } catch {
      setError("Network error planning multi-crew routes.");
    } finally {
      setPlanning(false);
    }
  };

  const dispatchAll = async () => {
    if (!result) return;
    const activePlans = result.crewPlans.filter((p) => p.stops.length > 0);
    if (activePlans.length === 0) return;

    setDispatching(true);
    setError(null);
    setNotice(null);
    let dispatchedCrews = 0;

    try {
      for (const cp of activePlans) {
        const res = await fetch("/api/desk/dispatch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            personnelId: cp.crewId,
            issueIds: cp.stops.map((s) => s.stopId),
            startLocation: start,
            routeSource: "STRAIGHT_LINE_FALLBACK",
          }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d?.error?.message || `Dispatch failed for ${cp.crewName}`);
        }
        dispatchedCrews++;
      }
      setNotice(`Dispatched routes to ${dispatchedCrews} crews.`);
      onDispatched();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to dispatch all crews.");
    } finally {
      setDispatching(false);
    }
  };

  const activePlan = result?.crewPlans[activeCrewIdx] ?? null;

  return (
    <div className="p-4 space-y-4 text-xs">
      <div className="space-y-2">
        <div className="font-semibold text-[#293732] flex items-center gap-1.5">
          <Users className="w-4 h-4 text-[#527B7A]" />
          Select Crews ({selectedCrewIds.length} selected)
        </div>
        <div className="max-h-36 overflow-y-auto space-y-1 border border-[#DDDCD3] rounded-xl p-2 bg-[#FAF9F5]">
          {personnels.map((p) => (
            <label
              key={p.id}
              className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-white cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selectedCrewIds.includes(p.id)}
                  onChange={() => toggleCrew(p.id)}
                />
                <span className="font-medium text-[#293732]">{p.name}</span>
              </span>
              <span className="text-[11px] text-[#65736B]">{p.role}</span>
            </label>
          ))}
        </div>
      </div>

      <button
        type="button"
        disabled={planning || selectedCrewIds.length === 0 || selectedStopIds.length === 0}
        onClick={() => void runPlan()}
        className="w-full rounded-xl bg-[#355858] text-white py-2.5 font-semibold hover:bg-[#293732] disabled:opacity-50 flex items-center justify-center gap-2"
      >
        {planning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
        Plan Multi-Crew ({selectedStopIds.length} stops across {selectedCrewIds.length} crews)
      </button>

      {error && (
        <div className="rounded-xl bg-[#FCEBE6] border border-[#F5C7BD] p-3 text-[#B76F60] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl bg-[#EBF3ED] border border-[#CDE3D2] p-3 text-[#537C60] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
        </div>
      )}

      {result && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {result.crewPlans.map((cp, idx) => (
              <button
                key={cp.crewId}
                type="button"
                onClick={() => setActiveCrewIdx(idx)}
                style={{
                  borderColor: CREW_COLORS[idx % CREW_COLORS.length],
                }}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                  activeCrewIdx === idx
                    ? "bg-[#355858] text-white"
                    : "bg-white text-[#293732]"
                }`}
              >
                {cp.crewName} ({cp.stops.length} · {cp.totalEstimatedMinutes}m)
              </button>
            ))}
          </div>

          {activePlan && (
            <div className="rounded-xl border border-[#DDDCD3] bg-white p-3 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-bold text-[#293732]">{activePlan.crewName}</div>
                  <div className="text-[11px] text-[#65736B]">
                    {activePlan.crewRole} · {activePlan.totalEstimatedMinutes} / {activePlan.shiftMinutes} min
                  </div>
                </div>
                {activePlan.materialsTotals.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const text = `${activePlan.crewName} (${activePlan.stops.length} stops)\n${formatMaterialsForDispatch(activePlan.materialsTotals)}`;
                      void navigator.clipboard.writeText(text);
                      setNotice(`Copied WhatsApp summary + materials for ${activePlan.crewName}.`);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DDDCD3] px-2 py-1 text-[11px] font-medium hover:bg-[#FAF9F5]"
                  >
                    <Copy className="w-3 h-3" /> WhatsApp + Materials
                  </button>
                )}
              </div>

              {activePlan.materialsTotals.length > 0 && (
                <div className="rounded-lg bg-[#FAF9F5] border border-[#E5E9E3] p-2 space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#65736B]">
                    Crew Materials ({MATERIALS_LABEL})
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {activePlan.materialsTotals.map((m) => (
                      <span
                        key={`${m.item}-${m.unit}`}
                        className="rounded bg-white border border-[#DDDCD3] px-2 py-0.5 text-[11px]"
                      >
                        {m.item}: <strong>{m.quantity} {m.unit}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {activePlan.stops.map((s) => (
                  <div key={s.stopId} className="rounded-lg border border-[#E5E9E3] p-2 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#293732]">
                        #{s.sequence} {s.category.replace(/_/g, " ")} {s.urgent ? "· URGENT" : ""}
                      </span>
                      <span className="text-[11px] text-[#65736B]">
                        {formatTimeIST(s.arriveAt)}–{formatTimeIST(s.leaveAt)}
                      </span>
                    </div>
                    {s.address && <div className="text-[11px] text-[#65736B]">{s.address}</div>}
                    {(s.workWindowMovedMinutes > 0 || s.workWindowFlagged) && (
                      <div className="text-[11px] text-[#B76F60] font-medium">
                        {s.workWindowReason}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {result.unassigned.length > 0 && (
            <div className="rounded-xl border border-[#F5C7BD] bg-[#FDF3F2] p-3 space-y-1">
              <div className="font-bold text-[#8E4135]">
                Unassigned Stops ({result.unassigned.length})
              </div>
              {result.unassigned.map((u) => (
                <div key={u.stopId} className="text-[11px] text-[#8E4135]">
                  {u.category}: {u.reason}
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={dispatching || result.crewPlans.every((c) => c.stops.length === 0)}
            onClick={() => void dispatchAll()}
            className="w-full rounded-xl bg-[#293732] text-white py-2.5 font-semibold hover:bg-[#355858] disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {dispatching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Dispatch All Crews
          </button>
        </div>
      )}
    </div>
  );
}
