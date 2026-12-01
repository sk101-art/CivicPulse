"use client";

import React, { useEffect, useRef, useState } from "react";
import { Layers, X } from "lucide-react";

export interface LayerControlProps {
  showIssues: boolean;
  onToggleIssues: (val: boolean) => void;
  showTraffic: boolean;
  onToggleTraffic: (val: boolean) => void;
  isTrafficKeySet?: boolean;
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${checked ? "bg-[#355858]" : "bg-[#DDDCD3]"}`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-[18px]" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

/** Map overlays (issues, live traffic). Light, compact, and closes on an outside tap. */
export function LayerControl({
  showIssues,
  onToggleIssues,
  showTraffic,
  onToggleTraffic,
  isTrafficKeySet = false,
}: LayerControlProps) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const close = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [isOpen]);

  return (
    <div ref={ref} className="pointer-events-auto absolute right-3 top-3 z-[1010] flex flex-col items-end md:right-4 md:top-4">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`flex h-10 items-center gap-2 rounded-xl border px-3 text-xs font-semibold shadow-[0_4px_14px_rgba(41,55,50,0.12)] backdrop-blur transition-colors ${
          isOpen
            ? "border-[#355858] bg-[#355858] text-white"
            : "border-[#DDDCD3] bg-white/95 text-[#355858] hover:bg-[#EBF2F0]"
        }`}
        title="Map layers"
        aria-label="Map layers"
        aria-expanded={isOpen}
      >
        {isOpen ? <X className="h-4 w-4" /> : <Layers className="h-4 w-4" />}
        <span className="hidden sm:inline">Layers</span>
      </button>

      {isOpen && (
        <div className="mt-2 w-60 space-y-3 rounded-2xl border border-[#DDDCD3] bg-white p-3.5 text-xs text-[#293732] shadow-[0_12px_30px_rgba(41,55,50,0.16)]">
          <div className="border-b border-[#DDDCD3]/70 pb-1.5 text-[10px] font-mono uppercase tracking-wider text-[#65736B]">
            Map overlays
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 font-medium">
              <span className="h-2.5 w-2.5 rounded-full bg-[#C62828]" />
              Reported issues
            </span>
            <Switch checked={showIssues} onChange={onToggleIssues} label="Reported issues" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="flex flex-col">
              <span className="flex items-center gap-2 font-medium">
                <span className="h-2.5 w-2.5 rounded-full bg-[#E0702F]" />
                Live traffic
              </span>
              {!isTrafficKeySet && <span className="ml-[18px] text-[10px] text-[#B98B3A]">Not configured</span>}
            </span>
            <Switch checked={showTraffic} onChange={onToggleTraffic} label="Live traffic" />
          </div>
        </div>
      )}
    </div>
  );
}
