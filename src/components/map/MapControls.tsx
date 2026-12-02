import { useEffect } from "react";
import { useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import { PlacementMode, ReportPoint } from "./types";
import { WardViewportSync, WardViewportSyncProps } from "./WardViewportSync";

export { WardViewportSync };
export type { WardViewportSyncProps };

export function MapSync({
  reports,
  hasSelectedWard = false,
}: {
  reports: ReportPoint[];
  hasSelectedWard?: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    // When a ward is selected, report-based fitBounds must NOT override the selected ward's geographical viewport
    if (hasSelectedWard) {
      return;
    }

    const valid = reports.filter((r) => {
      const lat = r.latitude ?? r.lat;
      const lng = r.longitude ?? r.lng;
      return (
        lat != null &&
        lng != null &&
        !isNaN(lat) &&
        !isNaN(lng) &&
        isFinite(lat) &&
        isFinite(lng)
      );
    });

    if (valid.length > 0) {
      const bounds = L.latLngBounds(
        valid.map((r) => [(r.latitude ?? r.lat)!, (r.longitude ?? r.lng)!])
      );
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [50, 50] });
      }
    }
  }, [reports, map, hasSelectedWard]);

  return null;
}

export function MapClickHandler({
  mode,
  onPlace,
}: {
  mode: PlacementMode;
  onPlace: (latlng: L.LatLng) => void;
}) {
  useMapEvents({
    click(e) {
      if (mode) onPlace(e.latlng);
    },
  });
  return null;
}

export function CustomZoomControls() {
  const map = useMap();
  const btn =
    "flex h-10 w-10 items-center justify-center text-lg font-semibold text-[#355858] transition-colors hover:bg-[#EBF2F0] active:bg-[#D4E3DF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#527B7A]/40";
  // Phones zoom with two fingers; the buttons would only cover the map there.
  return (
    <div className="absolute bottom-6 left-6 z-[1000] hidden flex-col overflow-hidden rounded-xl border border-[#DDDCD3] bg-white/95 shadow-[0_4px_14px_rgba(41,55,50,0.12)] backdrop-blur md:flex">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          map.zoomIn();
        }}
        className={btn}
        aria-label="Zoom in"
      >
        +
      </button>
      <span className="h-px bg-[#DDDCD3]" />
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          map.zoomOut();
        }}
        className={btn}
        aria-label="Zoom out"
      >
        −
      </button>
    </div>
  );
}
