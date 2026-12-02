"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import type { ReportPoint } from "./types";

const BaseMap = dynamic(() => import("./BaseMap").then((m) => m.BaseMap), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#F3F2EB] text-xs font-mono text-[#65736B]">
      <Loader2 className="h-6 w-6 animate-spin text-[#527B7A]" />
      <span>Loading map…</span>
    </div>
  ),
});

interface HazardDto {
  id: string;
  category: string;
  status: string;
  latitude: number;
  longitude: number;
  address?: string | null;
  priority?: number;
  band?: string;
  blockedShare?: string;
  closure?: boolean;
  createdAt?: string;
  title?: string;
}

/**
 * Safe-route planner shared by citizens and the desk. The hazards drawn here come from
 * /api/routes/hazards, which is exactly the confirmed set the router scores against.
 */
export function SafeRouteView({ audience }: { audience: "citizen" | "desk" }) {
  const [reports, setReports] = useState<ReportPoint[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [closures, setClosures] = useState(0);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch("/api/routes/hazards", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { hazards: HazardDto[] };
      setReports(
        data.hazards.map((h) => ({
          id: h.id,
          latitude: h.latitude,
          longitude: h.longitude,
          title: h.title ?? h.address ?? undefined,
          status: h.status,
          category: h.category,
          priority: h.priority ?? null,
          address: h.address ?? null,
          createdAt: h.createdAt ?? null,
        }))
      );
      setClosures(data.hazards.filter((h) => h.closure ?? h.blockedShare === "full").length);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    // Deferred so the fetch's state updates are not synchronous inside the effect body.
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  return (
    // Phones: the map fills the screen between the header (~58px) and the bottom menu (68px).
    <div className="flex h-[calc(100dvh-134px-env(safe-area-inset-bottom))] w-full flex-col gap-2 p-2 sm:p-4 lg:h-full lg:min-h-[560px] lg:gap-3">
      <header className="flex items-center justify-between gap-2 px-1 sm:flex-wrap sm:items-end">
        <div className="min-w-0">
          <h1 className="font-display text-lg font-bold text-[#293732] sm:text-xl">Safe Route</h1>
          <p className="hidden text-xs text-[#65736B] sm:block">
            {audience === "desk"
              ? "See how citizens and crews are routed around confirmed hazards and closures."
              : "Pick a start and a destination. We route you around confirmed potholes, flooding and closed roads."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-[11px] text-[#65736B]">
          {state === "ready" && (
            <span className="truncate">
              {reports.length} confirmed hazard{reports.length === 1 ? "" : "s"}
              {closures > 0 ? ` · ${closures} road closure${closures === 1 ? "" : "s"}` : ""}
            </span>
          )}
          {state === "error" && <span className="text-[#B76F60]">Couldn&apos;t load hazards.</span>}
          <button
            type="button"
            onClick={() => void load()}
            aria-label="Refresh hazards"
            className="flex items-center gap-1 rounded-lg border border-[#DDDCD3] px-2 py-1.5 font-semibold text-[#355858] hover:bg-[#E9ECE6]"
          >
            <RotateCcw className="h-3 w-3" />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        <BaseMap reports={reports} className="border-[#DDDCD3]" />
      </div>
    </div>
  );
}
