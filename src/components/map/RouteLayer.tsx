import React from "react";
import { Polyline, CircleMarker, Marker, Popup, Tooltip } from "react-leaflet";
import { sourceIcon, destIcon } from "./utils";
import { RouteOption } from "./types";
import { routeColor, RouteHazard } from "./RoutePanel";

export interface RouteLayerProps {
  source: [number, number] | null;
  destination: [number, number] | null;
  allRoutes: RouteOption[];
  selectedRouteIndex: number;
  hazards: RouteHazard[];
  pulse?: number;
  onSelectRoute?: (index: number) => void;
}

function humanCategory(c: string): string {
  return c.replace(/_/g, " ").toLowerCase().replace(/^\w/, (x) => x.toUpperCase());
}

export function RouteLayer({
  source,
  destination,
  allRoutes,
  selectedRouteIndex,
  hazards,
  pulse = 0,
  onSelectRoute,
}: RouteLayerProps) {
  const pulseFactor = (Math.sin(pulse * 0.25) + 1) / 2;

  // Draw alternatives first so the selected route sits on top.
  const order = allRoutes
    .map((_, i) => i)
    .sort((a, b) => (a === selectedRouteIndex ? 1 : b === selectedRouteIndex ? -1 : 0));

  return (
    <>
      {order.map((idx) => {
        const route = allRoutes[idx];
        const isSelected = idx === selectedRouteIndex;
        const color = routeColor(idx);
        return (
          <React.Fragment key={`route-group-${idx}`}>
            {isSelected && (
              // White casing so the selected line reads clearly over busy tiles.
              <Polyline
                positions={route.coords}
                pathOptions={{ color: "#FFFFFF", weight: 10, opacity: 0.9 }}
                interactive={false}
              />
            )}
            <Polyline
              positions={route.coords}
              eventHandlers={{ click: () => onSelectRoute?.(idx) }}
              pathOptions={{
                color,
                weight: isSelected ? 6 : 4,
                opacity: isSelected ? 1 : 0.55,
                dashArray: isSelected ? undefined : "8, 10",
              }}
            >
              <Tooltip sticky>Route {String.fromCharCode(65 + idx)}</Tooltip>
            </Polyline>
          </React.Fragment>
        );
      })}

      {hazards.map((h) => {
        if (!Number.isFinite(h.latitude) || !Number.isFinite(h.longitude)) return null;
        const closed = h.blockedShare === "full";
        const ink = closed ? "#8A3324" : "#B76F60";
        return (
          <React.Fragment key={`hz-${h.id}`}>
            <CircleMarker
              center={[h.latitude, h.longitude]}
              radius={14 + 6 * pulseFactor}
              interactive={false}
              pathOptions={{ color: ink, weight: 1.5, opacity: 0.5 * (1 - pulseFactor) + 0.15, fillOpacity: 0.08, fillColor: ink }}
            />
            <CircleMarker
              center={[h.latitude, h.longitude]}
              radius={8}
              pathOptions={{ color: "#FFFFFF", weight: 2, fillColor: ink, fillOpacity: 1 }}
            >
              <Tooltip direction="top" offset={[0, -6]}>
                {closed ? "Road closed — " : ""}
                {h.title || humanCategory(h.category)}
                {h.band ? ` (${humanCategory(h.band)})` : ""}
              </Tooltip>
            </CircleMarker>
          </React.Fragment>
        );
      })}

      {source && (
        <Marker position={source} icon={sourceIcon()}>
          <Popup>
            <b>Start</b>
          </Popup>
        </Marker>
      )}
      {destination && (
        <Marker position={destination} icon={destIcon()}>
          <Popup>
            <b>Destination</b>
          </Popup>
        </Marker>
      )}
    </>
  );
}
