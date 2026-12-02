"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { MapContainer, GeoJSON } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { ReportPoint, PlacementMode, RouteOption } from "./types";
import { fetchAllRoutes, type RouteContext, type RouteIssue } from "./utils";
import { MapSync, MapClickHandler, CustomZoomControls, WardViewportSync } from "./MapControls";
import { RouteLayer } from "./RouteLayer";
import { RoutePanel, VehicleMode, RouteHazard } from "./RoutePanel";
import { IssueClustersLayer, TrafficTilesLayer, LayerControl } from "./layers";
import { CartoTileLayer, CartoConfigNotice } from "./CartoTileLayer";
import { useGeoContext } from "@/context/GeoContext";
import type { WardContextItem } from "@/context/GeoContext";

export interface BaseMapProps {
  reports: ReportPoint[];
  center?: [number, number];
  zoom?: number;
  /** Kept for older callers; reporting from this map is not offered any more. */
  showReportButton?: boolean;
  onReportLocation?: (lat: number, lng: number) => void;
  className?: string;
  ward?: WardContextItem | null;
}

function paramsKey(
  source: [number, number] | null,
  destination: [number, number] | null,
  vehicle: VehicleMode,
  beta: number
): string {
  return JSON.stringify([source, destination, vehicle, beta]);
}

function toHazard(i: RouteIssue): RouteHazard {
  return {
    id: i.id,
    latitude: i.lat,
    longitude: i.lng,
    title: i.title,
    category: i.category,
    band: i.band,
    blockedShare: i.blockedShare,
    priority: i.priority,
    serious: i.serious || i.closure,
    closure: i.closure,
    unavoidable: i.unavoidable,
    commuterImpact7d: i.commuterImpact7d,
    factors: i.factors,
  };
}

export function BaseMap({
  reports,
  center: propCenter,
  zoom = 13,
  onReportLocation,
  className = "",
  ward: propWard,
}: BaseMapProps) {
  let geo: ReturnType<typeof useGeoContext> | null = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    geo = useGeoContext();
  } catch {
    // Outside GeoContextProvider fallback
  }

  const activeWard = propWard !== undefined ? propWard : geo?.currentWard;
  const hasSelectedWard = Boolean(activeWard);

  const [mode, setMode] = useState<PlacementMode>(null);
  const [source, setSource] = useState<[number, number] | null>(null);
  const [destination, setDestination] = useState<[number, number] | null>(null);
  const [locating, setLocating] = useState(false);

  const [vehicle, setVehicle] = useState<VehicleMode>("motorcycle");
  const [beta, setBeta] = useState<number>(0.15);

  const [showIssuesLayer, setShowIssuesLayer] = useState(true);
  const [showTrafficLayer, setShowTrafficLayer] = useState(false);

  const [allRoutes, setAllRoutes] = useState<RouteOption[]>([]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [recommendedIndex, setRecommendedIndex] = useState<number | null>(null);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [closuresAvoided, setClosuresAvoided] = useState(0);
  const [fallbackNote, setFallbackNote] = useState<string | null>(null);
  const [fastestIndex, setFastestIndex] = useState<number | null>(null);
  const [routeContext, setRouteContext] = useState<RouteContext | null>(null);
  // Whether the server can serve live traffic (asked once; the key itself never reaches the browser).
  const [trafficEnabled, setTrafficEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/traffic/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d) setTrafficEnabled(Boolean(d.enabled));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const [computedKey, setComputedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  const [pulse, setPulse] = useState(0);
  const [nowMs, setNowMs] = useState(0);

  // "New in the last hour" badges only need a coarse clock.
  useEffect(() => {
    const first = window.setTimeout(() => setNowMs(Date.now()), 0);
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
    };
  }, []);

  // Escape cancels map placement.
  useEffect(() => {
    if (!mode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMode(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  const validReports = useMemo(() => {
    return reports
      .filter((r) => {
        const lat = r.latitude ?? r.lat;
        const lng = r.longitude ?? r.lng;
        return lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng);
      })
      .map((r) => ({
        ...r,
        latitude: (r.latitude ?? r.lat)!,
        longitude: (r.longitude ?? r.lng)!,
      }));
  }, [reports]);

  const clearRoutes = useCallback(() => {
    setAllRoutes([]);
    setSelectedRouteIndex(0);
    setRecommendedIndex(null);
    setRouteError(null);
    setExplanation(null);
    setClosuresAvoided(0);
    setFallbackNote(null);
    setFastestIndex(null);
    setRouteContext(null);
    setComputedKey(null);
  }, []);

  const handlePlace = useCallback(
    (latlng: L.LatLng) => {
      if (mode === "source") {
        setSource([latlng.lat, latlng.lng]);
        // Flow straight on to the destination when it is still missing.
        setMode(destination ? null : "destination");
      } else if (mode === "destination") {
        setDestination([latlng.lat, latlng.lng]);
        setMode(null);
      } else if (mode === "report" && onReportLocation) {
        onReportLocation(latlng.lat, latlng.lng);
        setMode(null);
      }
    },
    [mode, destination, onReportLocation]
  );

  const handleClearAll = useCallback(() => {
    setSource(null);
    setDestination(null);
    setMode(null);
    clearRoutes();
  }, [clearRoutes]);

  const handleSwap = useCallback(() => {
    setSource(destination);
    setDestination(source);
  }, [source, destination]);

  const handleUseMyLocation = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setRouteError("This browser can't share your location. Pick the start on the map instead.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSource([pos.coords.latitude, pos.coords.longitude]);
        setLocating(false);
        setRouteError(null);
        if (!destination) setMode("destination");
      },
      () => {
        setLocating(false);
        setRouteError("Couldn't get your location. Allow location access, or pick the start on the map.");
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 }
    );
  }, [destination]);

  const selectedRoute = allRoutes[selectedRouteIndex];

  // Every confirmed issue on the selected route, as the server measured it against the route line
  // (low priority included), and the ones it steers clear of compared with the fastest route.
  const hazards = useMemo<RouteHazard[]>(
    () => (selectedRoute?.issues ?? []).map(toHazard),
    [selectedRoute]
  );
  const avoidedHazards = useMemo<RouteHazard[]>(() => {
    const ids = new Set(selectedRoute?.avoidedIds ?? []);
    if (ids.size === 0) return [];
    const byId = new Map<string, RouteIssue>();
    for (const r of allRoutes) for (const i of r.issues ?? []) byId.set(i.id, i);
    return [...ids].map((id) => byId.get(id)).filter((i): i is RouteIssue => Boolean(i)).map(toHazard);
  }, [selectedRoute, allRoutes]);

  // Animate the hazard rings only while there is something to animate.
  useEffect(() => {
    if (hazards.length === 0) return;
    const t = window.setInterval(() => setPulse((p) => p + 1), 120);
    return () => window.clearInterval(t);
  }, [hazards.length]);

  const optimize = useCallback(async () => {
    if (!source || !destination) return;
    setLoading(true);
    clearRoutes();
    const key = paramsKey(source, destination, vehicle, beta);

    try {
      const result = await fetchAllRoutes([source, destination], 3, { vehicle, beta });

      if (result.routes.length === 0) {
        setRouteError(result.error ?? "No road route was found between those points.");
        return;
      }

      const scored: RouteOption[] = result.routes.map((r) => {
        const count = r.issues?.length ?? 0;
        const serious = (r.issues ?? []).some((i) => (i.serious || i.closure) && !i.unavoidable);
        return {
          coords: r.coords,
          distance: r.distance,
          duration: r.duration,
          hazardCost: r.hazardCost,
          routeScore: r.routeScore,
          issues: r.issues,
          delay: r.delay,
          avoidedIds: r.avoidedIds,
          labels: r.labels,
          note: r.note,
          hazards: count,
          status: serious ? "warn" : (r.avoidedIds?.length ?? 0) > 0 ? "rerouted" : "safe",
          isDetour: (r.avoidedIds?.length ?? 0) > 0,
        };
      });

      const best = result.selectedRouteIndex ?? 0;
      const bestIdx = best >= 0 && best < scored.length ? best : 0;
      setAllRoutes(scored);
      setSelectedRouteIndex(bestIdx);
      setRecommendedIndex(bestIdx);
      setExplanation(result.explanation ?? null);
      setClosuresAvoided(result.closuresAvoided ?? 0);
      setFastestIndex(result.fastestRouteIndex ?? null);
      setRouteContext(result.context ?? null);
      setFallbackNote(
        result.fallbackNote ??
          (result.synthetic ? "Approximate route: live road routing is unavailable right now." : null)
      );
      setComputedKey(key);
    } catch (err) {
      console.error("Route optimization failed:", err);
      setRouteError("Route computation failed. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [source, destination, clearRoutes, vehicle, beta]);

  const stale =
    allRoutes.length > 0 && computedKey !== paramsKey(source, destination, vehicle, beta);

  const mapCenter: [number, number] =
    propCenter ||
    (activeWard?.lat && activeWard?.lng
      ? [activeWard.lat, activeWard.lng]
      : validReports.length > 0
      ? [validReports[0].latitude, validReports[0].longitude]
      : [12.9716, 77.5946]);

  return (
    <div
      className={`h-full w-full rounded-2xl overflow-hidden border border-[#DDDCD3] relative ${
        mode === "source" || mode === "destination" ? "cursor-crosshair" : ""
      } ${className}`}
    >
      {activeWard && activeWard.hasGeometry === false && !activeWard.boundaryGeoJson && (
        <div className="absolute left-3 right-16 top-3 z-[1000] px-3 py-2 sm:left-1/2 sm:right-auto sm:top-4 sm:-translate-x-1/2 sm:px-4 bg-[#FAF9F5] text-[#293732] text-xs font-semibold rounded-xl shadow-lg border border-[#DDDCD3] flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
          <span>
            Geographical boundary not registered for {activeWard.fullName || activeWard.name}. Displaying
            approximate center.
          </span>
        </div>
      )}

      <LayerControl
        showIssues={showIssuesLayer}
        onToggleIssues={setShowIssuesLayer}
        showTraffic={showTrafficLayer}
        onToggleTraffic={setShowTrafficLayer}
        isTrafficKeySet={trafficEnabled !== false}
      />

      <CartoConfigNotice />

      <RoutePanel
        mode={mode}
        setMode={setMode}
        source={source}
        destination={destination}
        onUseMyLocation={handleUseMyLocation}
        locating={locating}
        onSwap={handleSwap}
        loading={loading}
        onOptimize={optimize}
        onClear={handleClearAll}
        allRoutes={allRoutes}
        selectedRouteIndex={selectedRouteIndex}
        recommendedIndex={recommendedIndex}
        onSelectRoute={setSelectedRouteIndex}
        hazards={hazards}
        routeError={routeError}
        vehicle={vehicle}
        setVehicle={setVehicle}
        beta={beta}
        setBeta={setBeta}
        explanation={explanation}
        closuresAvoided={closuresAvoided}
        fallbackNote={fallbackNote}
        stale={stale}
        fastestIndex={fastestIndex}
        avoidedHazards={avoidedHazards}
        context={routeContext}
      />

      <MapContainer
        center={mapCenter}
        zoom={zoom}
        scrollWheelZoom={true}
        zoomControl={false}
        style={{ height: "100%", width: "100%" }}
      >
        <CustomZoomControls />
        <CartoTileLayer style="voyager" />
        <WardViewportSync ward={activeWard} />
        <MapSync reports={reports} hasSelectedWard={hasSelectedWard} />
        <MapClickHandler mode={mode} onPlace={handlePlace} />

        {activeWard?.boundaryGeoJson && (
          <GeoJSON
            key={`ward-boundary-${activeWard.id || activeWard.code}`}
            data={activeWard.boundaryGeoJson}
            style={() => ({
              color: "#527B7A",
              weight: 2,
              fillColor: "#527B7A",
              fillOpacity: 0.08,
              dashArray: "6, 6",
            })}
          />
        )}

        {showTrafficLayer && <TrafficTilesLayer enabled={trafficEnabled !== false} />}

        {showIssuesLayer && <IssueClustersLayer reports={validReports} nowMs={nowMs} />}

        <RouteLayer
          source={source}
          destination={destination}
          allRoutes={allRoutes}
          selectedRouteIndex={selectedRouteIndex}
          hazards={hazards}
          avoidedHazards={avoidedHazards}
          pulse={pulse}
          onSelectRoute={setSelectedRouteIndex}
        />
      </MapContainer>
    </div>
  );
}
