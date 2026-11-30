"use client";

import React, { useEffect, useState } from "react";
import { Route as RouteIcon } from "lucide-react";

interface Impact {
  tripsRerouted: number;
  minutesAdded: number;
  tripsPassed: number;
}

/**
 * What this unrepaired hazard is costing commuters, from the safe-route planner: trips sent
 * around it and the minutes that added, plus trips that still had to pass it. Gives the desk a
 * concrete, citizen-facing cost to weigh beside the priority score.
 */
export function CommuterImpactCard({ issueId }: { issueId: string }) {
  const [impact, setImpact] = useState<Impact | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/issues/${issueId}/commuter-impact`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d) setImpact(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [issueId]);

  if (!impact) return null;
  const any = impact.tripsRerouted > 0 || impact.tripsPassed > 0;

  return (
    <section
      data-testid="commuter-impact"
      className="rounded-2xl border border-[#DDDCD3] bg-[#F7F8F5] p-4 text-xs text-[#293732]"
    >
      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#527B7A]">
        <RouteIcon className="h-3.5 w-3.5" /> Commuter impact · last 7 days
      </p>
      {any ? (
        <div className="grid grid-cols-3 gap-2 text-center">
          <div>
            <p className="font-display text-lg font-bold">{impact.tripsRerouted}</p>
            <p className="text-[10px] text-[#65736B]">trips rerouted</p>
          </div>
          <div>
            <p className="font-display text-lg font-bold">{impact.minutesAdded}</p>
            <p className="text-[10px] text-[#65736B]">minutes added</p>
          </div>
          <div>
            <p className="font-display text-lg font-bold">{impact.tripsPassed}</p>
            <p className="text-[10px] text-[#65736B]">trips still passed it</p>
          </div>
        </div>
      ) : (
        <p className="text-[#65736B]">No planned trips have met this issue yet.</p>
      )}
      <p className="mt-2 text-[10px] text-[#65736B]">From Safe Route plans. Counts only; no traveller data is stored.</p>
    </section>
  );
}
