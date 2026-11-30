"use client";

import React from "react";
import { TileLayer } from "react-leaflet";

export interface TrafficTilesLayerProps {
  /** False when the server has no TomTom key: a small notice replaces the overlay. */
  enabled?: boolean;
  opacity?: number;
}

/**
 * Live traffic flow (green → red by congestion). Tiles come through the app's own proxy, so the
 * TomTom key never reaches the browser.
 */
export function TrafficTilesLayer({ enabled = true, opacity = 0.7 }: TrafficTilesLayerProps) {
  if (!enabled) {
    return (
      <div className="leaflet-bottom leaflet-left" style={{ pointerEvents: "auto", margin: "12px" }}>
        <div className="flex items-center gap-2 rounded-xl border border-[#EBD9B0] bg-[#FBF5E6] px-3 py-1.5 text-xs font-medium text-[#7A5B1E] shadow">
          Live traffic is not configured on this server.
        </div>
      </div>
    );
  }

  return (
    <TileLayer
      url="/api/traffic/tiles/{z}/{x}/{y}"
      opacity={opacity}
      zIndex={400}
      minZoom={10}
      maxZoom={18}
      attribution='Traffic &copy; <a href="https://www.tomtom.com/">TomTom</a>'
    />
  );
}
