"use client";

import React, { useRef, useState, useSyncExternalStore } from "react";
import { PlacementMode, RouteOption } from "./types";
import {
  Navigation,
  LocateFixed,
  ArrowUpDown,
  RotateCcw,
  Bike,
  Car,
  Footprints,
  Accessibility,
  ShieldCheck,
  AlertTriangle,
  ExternalLink,
  X,
  ChevronDown,
  ChevronUp,
  CloudRain,
  Moon,
  Activity,
  CheckCircle2,
  Route as RouteIcon,
} from "lucide-react";
import type { RouteContext } from "./utils";

/** Phones get a bottom sheet instead of a side card (the map is client-only, so no SSR flash). */
const MOBILE_QUERY = "(max-width: 767px)";
function useIsMobile(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(MOBILE_QUERY);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false
  );
}

type SheetState = "min" | "peek" | "full";
const SHEET_ORDER: SheetState[] = ["min", "peek", "full"];

export type VehicleMode = "motorcycle" | "car" | "pedestrian" | "wheelchair";

/** One stable colour per alternative, shared with RouteLayer so cards and lines match. */
export const ROUTE_COLORS = ["#355858", "#B98B3A", "#6E7FA6"] as const;

export function routeColor(index: number): string {
  return ROUTE_COLORS[index % ROUTE_COLORS.length];
}

const VEHICLES: Array<{ id: VehicleMode; label: string; Icon: typeof Car }> = [
  { id: "motorcycle", label: "Two-wheeler", Icon: Bike },
  { id: "car", label: "Car", Icon: Car },
  { id: "pedestrian", label: "Walking", Icon: Footprints },
  { id: "wheelchair", label: "Wheelchair", Icon: Accessibility },
];

/** Severity colours: CRITICAL is red everywhere (panel, map markers). */
export const BAND_COLORS: Record<string, string> = {
  CRITICAL: "#C62828",
  HIGH: "#E0702F",
  MEDIUM: "#C99A1E",
  LOW: "#6F8A78",
};
export const CLOSED_COLOR = "#7A1F14";

export function hazardColor(h: { band?: string; blockedShare?: string; closure?: boolean }): string {
  if (h.closure ?? h.blockedShare === "full") return CLOSED_COLOR;
  return BAND_COLORS[h.band ?? ""] ?? BAND_COLORS.MEDIUM;
}

export interface RouteHazard {
  id: string;
  latitude: number;
  longitude: number;
  title?: string | null;
  category: string;
  band?: string;
  blockedShare?: string;
  priority?: number;
  serious?: boolean;
  unavoidable?: boolean;
  /** Closes the road for this traveller (a real obstruction, not e.g. graffiti marked "full"). */
  closure?: boolean;
  commuterImpact7d?: { tripsRerouted: number; minutesAdded: number; tripsPassed: number } | null;
  /** Live conditions making it worse now. */
  factors?: Array<{ key: string; label: string; multiplier: number }>;
}

export interface RoutePanelProps {
  mode: PlacementMode;
  setMode: (mode: PlacementMode) => void;
  source: [number, number] | null;
  destination: [number, number] | null;
  onUseMyLocation: () => void;
  locating: boolean;
  onSwap: () => void;
  loading: boolean;
  onOptimize: () => void;
  onClear: () => void;
  allRoutes: RouteOption[];
  selectedRouteIndex: number;
  recommendedIndex: number | null;
  onSelectRoute: (index: number) => void;
  hazards: RouteHazard[];
  routeError: string | null;
  vehicle: VehicleMode;
  setVehicle: (v: VehicleMode) => void;
  beta: number;
  setBeta: (b: number) => void;
  explanation: string | null;
  closuresAvoided: number;
  fallbackNote: string | null;
  /** True when vehicle, safety or points changed since the routes on screen were computed. */
  stale: boolean;
  /** Server's fastest route (live traffic included). */
  fastestIndex?: number | null;
  /** Hazards on the fastest route that the selected route steers clear of. */
  avoidedHazards?: RouteHazard[];
  context?: RouteContext | null;
}

function formatKm(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}

function formatMin(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

function humanCategory(c: string): string {
  return c.replace(/_/g, " ").toLowerCase().replace(/^\w/, (x) => x.toUpperCase());
}

function safetyLabel(beta: number): string {
  if (beta < 0.05) return "Fastest";
  if (beta <= 0.2) return "Balanced";
  if (beta <= 0.35) return "Safer";
  return "Safest";
}

/** What the slider means in minutes: detour accepted to skip one critical hazard. */
function safetyMeaning(beta: number): string {
  if (beta < 0.05) return "Only full closures are avoided.";
  const m = Math.max(1, Math.round((beta * 2400 * 0.9) / 60));
  return `Accepts up to ~${m} min extra to skip a critical hazard. Full closures are always avoided.`;
}

function impactLine(c: RouteHazard["commuterImpact7d"]): string | null {
  if (!c) return null;
  const parts: string[] = [];
  if (c.tripsRerouted > 0) parts.push(`${c.tripsRerouted} trip${c.tripsRerouted === 1 ? "" : "s"} rerouted (+${c.minutesAdded} min)`);
  if (c.tripsPassed > 0) parts.push(`${c.tripsPassed} passed it`);
  return parts.length ? `This week: ${parts.join(", ")}` : null;
}

function fmtPoint(p: [number, number] | null): string {
  return p ? `${p[0].toFixed(4)}, ${p[1].toFixed(4)}` : "Not set";
}

/**
 * Google Maps link that follows the chosen route, not Google's own pick: up to 8 evenly spaced
 * points from the route are passed as waypoints so navigation keeps the hazard-avoiding path.
 */
export function googleMapsRouteUrl(
  coords: [number, number][],
  vehicle: VehicleMode
): string | null {
  if (coords.length < 2) return null;
  const [o, d] = [coords[0], coords[coords.length - 1]];
  const inner = coords.slice(1, -1);
  const count = Math.min(8, inner.length);
  const via: string[] = [];
  for (let i = 1; i <= count; i++) {
    const p = inner[Math.floor((i * inner.length) / (count + 1))];
    if (p) via.push(`${p[0].toFixed(6)},${p[1].toFixed(6)}`);
  }
  const params = new URLSearchParams({
    api: "1",
    origin: `${o[0].toFixed(6)},${o[1].toFixed(6)}`,
    destination: `${d[0].toFixed(6)},${d[1].toFixed(6)}`,
    travelmode: vehicle === "pedestrian" || vehicle === "wheelchair" ? "walking" : "driving",
  });
  if (via.length) params.set("waypoints", via.join("|"));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function RoutePanel({
  mode,
  setMode,
  source,
  destination,
  onUseMyLocation,
  locating,
  onSwap,
  loading,
  onOptimize,
  onClear,
  allRoutes,
  selectedRouteIndex,
  recommendedIndex,
  onSelectRoute,
  hazards,
  routeError,
  vehicle,
  setVehicle,
  beta,
  setBeta,
  explanation,
  closuresAvoided,
  fallbackNote,
  stale,
  fastestIndex: serverFastestIndex,
  avoidedHazards = [],
  context,
}: RoutePanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [showAllIssues, setShowAllIssues] = useState(false);
  const isMobile = useIsMobile();
  const [sheet, setSheet] = useState<SheetState>("full");
  const dragStartY = useRef<number | null>(null);
  const picking = mode === "source" || mode === "destination";
  // While a point is being picked the sheet gets out of the way so the whole map is tappable.
  const sheetState: SheetState = picking ? "min" : sheet;
  const stepSheet = (dir: 1 | -1) => {
    if (picking) setMode(null);
    const i = SHEET_ORDER.indexOf(sheetState);
    setSheet(SHEET_ORDER[Math.max(0, Math.min(SHEET_ORDER.length - 1, i + dir))]);
  };
  const optimize = () => {
    onOptimize();
    // Show routes and map together: half sheet.
    if (isMobile) setSheet("peek");
  };
  const canRoute = Boolean(source && destination) && !loading;
  const selected = allRoutes[selectedRouteIndex];
  const fastestIndex =
    serverFastestIndex ??
    (allRoutes.length ? allRoutes.reduce((best, r, i, arr) => (r.duration < arr[best].duration ? i : best), 0) : -1);
  const shownIssues = showAllIssues ? hazards : hazards.slice(0, 8);
  const mapsUrl = selected ? googleMapsRouteUrl(selected.coords, vehicle) : null;

  return (
    <>
      {/* Placement hint: bottom-centre so it clears the tile notice at the top */}
      {picking && !isMobile && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-[1001] pointer-events-auto">
          <div className="flex items-center gap-3 rounded-2xl border border-[#DDDCD3] bg-white px-4 py-2.5 shadow-[0_8px_30px_rgba(41,55,50,0.18)]">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ background: mode === "source" ? "#537C60" : "#B76F60" }}
            />
            <span className="text-sm font-semibold text-[#293732]">
              Tap the map to set your {mode === "source" ? "start" : "destination"}
            </span>
            <button
              type="button"
              onClick={() => setMode(null)}
              className="rounded-lg p-1 text-[#65736B] hover:bg-[#E9ECE6] hover:text-[#293732]"
              aria-label="Cancel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* The route planner itself, shared by the desktop card and the phone sheet. */}
      {(() => {
        const panelBody = (
            <div className="space-y-4 overflow-y-auto px-5 py-4">
              {/* 1. Points */}
              <section className="space-y-2">
                <div className="flex items-stretch gap-2">
                  <div className="flex-1 space-y-2">
                    <PointRow
                      label="Start"
                      dot="#537C60"
                      value={source}
                      active={mode === "source"}
                      onPick={() => setMode(mode === "source" ? null : "source")}
                    />
                    <PointRow
                      label="Destination"
                      dot="#B76F60"
                      value={destination}
                      active={mode === "destination"}
                      onPick={() => setMode(mode === "destination" ? null : "destination")}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={onSwap}
                    disabled={!source && !destination}
                    className="self-center rounded-xl border border-[#DDDCD3] p-2 text-[#527B7A] hover:bg-[#E9ECE6] disabled:opacity-40"
                    title="Swap start and destination"
                    aria-label="Swap start and destination"
                  >
                    <ArrowUpDown className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={onUseMyLocation}
                    disabled={locating}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#DDDCD3] px-3 py-2 text-xs font-semibold text-[#355858] hover:bg-[#E9ECE6] disabled:opacity-50"
                  >
                    <LocateFixed className="h-3.5 w-3.5" />
                    {locating ? "Locating…" : "Start from my location"}
                  </button>
                  {(source || destination) && (
                    <button
                      type="button"
                      onClick={onClear}
                      className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#65736B] hover:bg-[#E9ECE6] hover:text-[#293732]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Clear
                    </button>
                  )}
                </div>
              </section>

              {/* 2. Travel mode */}
              <section className="space-y-1.5">
                <h4 className="text-[10px] font-mono uppercase tracking-wider text-[#65736B]">How you travel</h4>
                <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Travel mode">
                  {VEHICLES.map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={vehicle === id}
                      onClick={() => setVehicle(id)}
                      className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[10px] font-semibold transition-colors ${
                        vehicle === id
                          ? "border-[#355858] bg-[#355858] text-white"
                          : "border-[#DDDCD3] bg-[#F7F8F5] text-[#293732] hover:border-[#527B7A]"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {label}
                    </button>
                  ))}
                </div>
              </section>

              {/* 3. Fastest ↔ safest */}
              <section className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <h4 className="text-[10px] font-mono uppercase tracking-wider text-[#65736B]">Speed vs safety</h4>
                  <span className="text-xs font-semibold text-[#355858]">{safetyLabel(beta)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.05}
                  value={beta}
                  onChange={(e) => setBeta(Number(e.target.value))}
                  className="w-full accent-[#355858]"
                  aria-label="Speed versus safety"
                />
                <div className="flex justify-between text-[10px] text-[#65736B]">
                  <span>Fastest</span>
                  <span>Safest</span>
                </div>
                <p className="text-[11px] leading-snug text-[#65736B]">{safetyMeaning(beta)}</p>
              </section>

              <button
                type="button"
                onClick={optimize}
                disabled={!canRoute}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#355858] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_2px_8px_rgba(53,88,88,0.3)] transition-colors hover:bg-[#293732] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Navigation className="h-4 w-4" />
                {loading ? "Finding routes…" : allRoutes.length && stale ? "Update routes" : "Find routes"}
              </button>
              {!source || !destination ? (
                <p className="-mt-2 text-center text-[11px] text-[#65736B]">Set a start and a destination first.</p>
              ) : null}

              {routeError && (
                <div className="flex gap-2 rounded-xl border border-[#E8C9C0] bg-[#FCEBE6] px-3 py-2.5 text-xs text-[#8A4A3D]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{routeError}</span>
                </div>
              )}

              {/* Results */}
              {allRoutes.length > 0 && (
                <section className="space-y-2 border-t border-[#DDDCD3]/70 pt-4">
                  {context && (
                    <div className="flex flex-wrap gap-1.5">
                      {context.trafficIncluded && (
                        <span className="flex items-center gap-1 rounded-full bg-[#E9ECE6] px-2 py-0.5 text-[10px] font-semibold text-[#293732]">
                          <Activity className="h-3 w-3" /> Live traffic in times
                        </span>
                      )}
                      {context.raining && (
                        <span className="flex items-center gap-1 rounded-full bg-[#E3ECF7] px-2 py-0.5 text-[10px] font-semibold text-[#2D4E78]">
                          <CloudRain className="h-3 w-3" />
                          {(context.rainMm ?? 0) >= 7.5 ? "Heavy rain" : "Rain"}
                          {context.rainMm ? ` ${context.rainMm.toFixed(1)} mm/h` : ""}: flooding and potholes weighted up
                        </span>
                      )}
                      {context.night && (
                        <span className="flex items-center gap-1 rounded-full bg-[#ECE9F3] px-2 py-0.5 text-[10px] font-semibold text-[#4A3F6B]">
                          <Moon className="h-3 w-3" /> Night: hard-to-see hazards and unlit streets weighted up
                        </span>
                      )}
                      {(context.congestedHazards ?? 0) > 0 && (
                        <span className="flex items-center gap-1 rounded-full bg-[#FBEFE3] px-2 py-0.5 text-[10px] font-semibold text-[#8A5424]">
                          <Activity className="h-3 w-3" /> Heavy traffic at {context.congestedHazards} hazard
                          {context.congestedHazards === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>
                  )}
                  {closuresAvoided > 0 && (
                    <div className="flex gap-2 rounded-xl bg-[#EBF2F0] px-3 py-2.5 text-xs font-medium text-[#2F4F4F]">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        Routing around {closuresAvoided} reported road closure{closuresAvoided === 1 ? "" : "s"}.
                      </span>
                    </div>
                  )}
                  {fallbackNote && (
                    <div className="rounded-xl border border-[#EBD9B0] bg-[#FBF5E6] px-3 py-2 text-[11px] text-[#7A5B1E]">
                      {fallbackNote}
                    </div>
                  )}
                  {stale && (
                    <p className="text-[11px] font-medium text-[#B98B3A]">
                      Settings changed — tap “Update routes” to recompute.
                    </p>
                  )}

                  {allRoutes.map((r, i) => {
                    const issues = r.issues ?? [];
                    const count = issues.length || r.hazards;
                    const serious = issues.filter((x) => (x.serious || x.closure) && !x.unavoidable).length;
                    const bands = ["CRITICAL", "HIGH", "MEDIUM", "LOW"]
                      .map((b) => [b, issues.filter((x) => !x.closure && x.band === b).length] as const)
                      .filter(([, n]) => n > 0);
                    const closed = issues.filter((x) => x.closure).length;
                    const labels = r.labels ?? [];
                    const worst = issues[0];
                    const isSel = i === selectedRouteIndex;
                    const extra = fastestIndex >= 0 && allRoutes[fastestIndex] ? r.duration - allRoutes[fastestIndex].duration : 0;
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => onSelectRoute(i)}
                        aria-pressed={isSel}
                        className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                          isSel ? "border-[#355858] bg-[#EBF2F0]" : "border-[#DDDCD3] bg-[#F7F8F5] hover:border-[#527B7A]"
                        }`}
                      >
                        <span className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: routeColor(i) }} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold text-[#293732]">Route {String.fromCharCode(65 + i)}</span>
                            {(labels.includes("recommended") || (!labels.length && i === recommendedIndex)) && (
                              <span className="rounded bg-[#355858] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                Recommended
                              </span>
                            )}
                            {(labels.includes("fastest") || (!labels.length && i === fastestIndex)) && allRoutes.length > 1 && (
                              <span className="rounded bg-[#E9ECE6] px-1.5 py-0.5 text-[10px] font-semibold text-[#293732]">
                                Fastest
                              </span>
                            )}
                            {labels.includes("safest") && allRoutes.length > 1 && (
                              <span className="flex items-center gap-0.5 rounded bg-[#E2EBE5] px-1.5 py-0.5 text-[10px] font-semibold text-[#3F6B4A]">
                                <ShieldCheck className="h-3 w-3" /> Safest
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block font-mono text-xs text-[#65736B]">
                            {formatMin(r.duration)} · {formatKm(r.distance)}
                            {i !== fastestIndex && extra > 30 ? ` · +${formatMin(extra)}` : ""}
                          </span>
                          {(r.delay ?? 0) >= 60 && (
                            <span className="block text-[10px] text-[#B98B3A]">incl. {formatMin(r.delay ?? 0)} traffic delay</span>
                          )}
                          {r.note ? (
                            <span className="mt-0.5 block text-[10px] font-medium leading-snug text-[#3F6B4A]">{r.note}</span>
                          ) : (r.avoidedIds?.length ?? 0) > 0 ? (
                            <span className="block text-[10px] font-semibold text-[#3F6B4A]">
                              Avoids {r.avoidedIds!.length} hazard{r.avoidedIds!.length === 1 ? "" : "s"}
                            </span>
                          ) : null}
                        </span>
                        <span
                          className="shrink-0 rounded-lg px-2 py-1 text-right text-[11px] font-semibold"
                          style={
                            count === 0
                              ? { background: "#E2EBE5", color: "#3F6B4A" }
                              : { background: `${hazardColor(worst ?? {})}1A`, color: hazardColor(worst ?? {}) }
                          }
                        >
                          {count === 0 ? "No issues" : `${count} issue${count === 1 ? "" : "s"}`}
                          {count > 0 && (
                            <span className="block text-[10px] font-medium">
                              {[closed ? `${closed} closed` : null, ...bands.map(([b, n]) => `${n} ${b.toLowerCase()}`)]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          )}
                          {serious > 0 && <span className="block text-[10px]">{serious} worth avoiding</span>}
                        </span>
                      </button>
                    );
                  })}

                  {explanation && <p className="text-xs leading-snug text-[#293732]">{explanation}</p>}

                  {hazards.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="text-[10px] font-mono uppercase tracking-wider text-[#65736B]">
                        Issues on Route {String.fromCharCode(65 + selectedRouteIndex)} ({hazards.length})
                      </h4>
                      <ul className="space-y-1.5">
                        {shownIssues.map((h) => {
                          const line = impactLine(h.commuterImpact7d);
                          return (
                            <li key={h.id} className="flex items-start gap-2 text-xs text-[#293732]">
                              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: hazardColor(h) }} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-medium">
                                  {humanCategory(h.category)}
                                  {h.title ? <span className="font-normal text-[#65736B]"> · {h.title}</span> : null}
                                </span>
                                {h.factors && h.factors.length > 0 && (
                                  <span className="mt-0.5 flex flex-wrap gap-1">
                                    {h.factors.map((f) => (
                                      <span
                                        key={f.key}
                                        title={`${f.label} (×${f.multiplier})`}
                                        className="rounded bg-[#F3ECE3] px-1 py-px text-[9px] font-semibold text-[#8A5424]"
                                      >
                                        {f.label} ×{f.multiplier}
                                      </span>
                                    ))}
                                  </span>
                                )}
                                {line && <span className="block text-[10px] text-[#65736B]">{line}</span>}
                              </span>
                              <span className="shrink-0 text-right">
                                <span className="block text-[10px] font-bold" style={{ color: hazardColor(h) }}>
                                  {(h.closure ?? h.blockedShare === "full") ? "Closed" : h.band ? humanCategory(h.band) : ""}
                                  {typeof h.priority === "number" ? ` · ${Math.round(h.priority)}` : ""}
                                </span>
                                {h.unavoidable && <span className="block text-[10px] text-[#B98B3A]">at start/end</span>}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                      {hazards.length > 8 && (
                        <button
                          type="button"
                          onClick={() => setShowAllIssues((v) => !v)}
                          className="text-[11px] font-semibold text-[#527B7A] hover:underline"
                        >
                          {showAllIssues ? "Show fewer" : `Show all ${hazards.length}`}
                        </button>
                      )}
                    </div>
                  )}

                  {avoidedHazards.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="text-[10px] font-mono uppercase tracking-wider text-[#3F6B4A]">
                        Avoided on this route ({avoidedHazards.length})
                      </h4>
                      <ul className="space-y-1">
                        {avoidedHazards.slice(0, 6).map((h) => (
                          <li key={h.id} className="flex items-center gap-2 text-xs text-[#293732]">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#3F6B4A]" />
                            <span className="min-w-0 flex-1 truncate">
                              {humanCategory(h.category)}
                              {h.title ? <span className="text-[#65736B]"> · {h.title}</span> : null}
                            </span>
                            <span className="shrink-0 text-[10px] font-bold" style={{ color: hazardColor(h) }}>
                              {(h.closure ?? h.blockedShare === "full") ? "Closed" : h.band ? humanCategory(h.band) : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {mapsUrl && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#355858] px-4 py-2 text-xs font-semibold text-[#355858] hover:bg-[#EBF2F0]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Navigate this route in Google Maps
                    </a>
                  )}
                </section>
              )}
            </div>
        );

        if (!isMobile) {
          // Sized to the map, stopping above the zoom controls; only the card itself takes clicks.
          return (
      <div className="pointer-events-none absolute bottom-24 left-4 top-4 z-[1000] flex w-[22rem] max-w-[calc(100%-32px)] flex-col">
        <div className="pointer-events-auto flex max-h-full flex-col overflow-hidden rounded-2xl border border-[#DDDCD3] bg-white shadow-[0_8px_30px_rgba(41,55,50,0.12)]">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="flex items-center justify-between border-b border-[#DDDCD3]/70 px-5 py-3.5 text-left"
            aria-expanded={!collapsed}
          >
            <span>
              <span className="block font-display text-base font-bold text-[#293732]">Plan a safe route</span>
              <span className="block text-[11px] text-[#65736B]">
                Avoids confirmed potholes, flooding and closures
              </span>
            </span>
            {collapsed ? (
              <ChevronDown className="h-4 w-4 text-[#65736B]" />
            ) : (
              <ChevronUp className="h-4 w-4 text-[#65736B]" />
            )}
          </button>

          {!collapsed && panelBody}
        </div>
      </div>
          );
        }

        const sel = allRoutes[selectedRouteIndex];
        const selCount = sel ? sel.issues?.length ?? sel.hazards : 0;
        const barTitle = picking
          ? `Tap the map to set your ${mode === "source" ? "start" : "destination"}`
          : sel
          ? `Route ${String.fromCharCode(65 + selectedRouteIndex)} · ${formatMin(sel.duration)} · ${
              selCount === 0 ? "no issues" : `${selCount} issue${selCount === 1 ? "" : "s"}`
            }`
          : "Plan a safe route";
        return (
          <div className="pointer-events-none absolute inset-0 z-[1000] flex flex-col justify-end px-2 pb-2 pt-14">
            <div
              className={`pointer-events-auto flex flex-col overflow-hidden rounded-3xl border border-[#DDDCD3] bg-white shadow-[0_-6px_30px_rgba(41,55,50,0.16)] ${
                sheetState === "full" ? "max-h-[88%]" : sheetState === "peek" ? "max-h-[48%]" : ""
              }`}
            >
              <div
                role="button"
                tabIndex={0}
                aria-expanded={sheetState !== "min"}
                aria-label={sheetState === "min" ? "Show route planner" : "Resize route planner"}
                onClick={() => {
                  if (!picking) stepSheet(sheetState === "full" ? -1 : 1);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") stepSheet(sheetState === "full" ? -1 : 1);
                }}
                onTouchStart={(e) => {
                  dragStartY.current = e.touches[0].clientY;
                }}
                onTouchEnd={(e) => {
                  const start = dragStartY.current;
                  dragStartY.current = null;
                  if (start == null) return;
                  const dy = e.changedTouches[0].clientY - start;
                  if (dy < -36) stepSheet(1);
                  else if (dy > 36) stepSheet(-1);
                }}
                className="shrink-0 touch-none select-none px-4 pb-2.5 pt-2"
              >
                <span className="mx-auto mb-2 block h-1.5 w-10 rounded-full bg-[#DDDCD3]" />
                <span className="flex items-center gap-2.5">
                  {picking ? (
                    <span
                      className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full"
                      style={{ background: mode === "source" ? "#537C60" : "#B76F60" }}
                    />
                  ) : (
                    <RouteIcon className="h-4 w-4 shrink-0 text-[#355858]" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#293732]">{barTitle}</span>
                  {picking ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMode(null);
                      }}
                      className="rounded-lg px-2 py-1 text-xs font-semibold text-[#65736B] active:bg-[#E9ECE6]"
                    >
                      Cancel
                    </button>
                  ) : sheetState === "full" ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-[#65736B]" />
                  ) : (
                    <ChevronUp className="h-4 w-4 shrink-0 text-[#65736B]" />
                  )}
                </span>
              </div>
              {sheetState !== "min" && (
                <div className="flex min-h-0 flex-col overflow-y-auto overscroll-contain border-t border-[#DDDCD3]/70">
                  {panelBody}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {loading && (
        <div className="absolute inset-0 z-[999] flex items-center justify-center bg-white/40 backdrop-blur-[2px]">
          <div className="flex items-center gap-2.5 rounded-2xl border border-[#DDDCD3] bg-white px-6 py-3 text-xs font-semibold text-[#293732] shadow-xl">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-[#527B7A] border-t-transparent" />
            Finding the safest routes…
          </div>
        </div>
      )}
    </>
  );
}

function PointRow({
  label,
  dot,
  value,
  active,
  onPick,
}: {
  label: string;
  dot: string;
  value: [number, number] | null;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
        active ? "border-[#355858] bg-[#EBF2F0]" : "border-[#DDDCD3] bg-[#F7F8F5] hover:border-[#527B7A]"
      }`}
    >
      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: dot }} />
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-mono uppercase tracking-wider text-[#65736B]">{label}</span>
        <span className={`block truncate text-xs ${value ? "font-mono text-[#293732]" : "text-[#65736B]"}`}>
          {active ? "Tap the map…" : value ? fmtPoint(value) : "Tap to pick on map"}
        </span>
      </span>
    </button>
  );
}
