'use client';

import { useEffect } from 'react';
import { useMap, useMapEvents } from 'react-leaflet';

/**
 * Keeps Leaflet's size in step with its container. Without this a map created inside a panel
 * that is still laying out renders only a small tile square until the window is resized.
 */
export function MapAutoResize() {
  const map = useMap();
  useEffect(() => {
    const fix = () => {
      try {
        map.invalidateSize({ animate: false });
      } catch {
        // map already removed
      }
    };
    const timers = [0, 150, 500].map((ms) => window.setTimeout(fix, ms));
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fix) : null;
    ro?.observe(map.getContainer());
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      ro?.disconnect();
    };
  }, [map]);
  return null;
}

/** Fits the view to the given points whenever `fitKey` changes. */
export function FitToPoints({ points, fitKey }: { points: Array<[number, number]>; fitKey: string }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    try {
      if (points.length === 1) map.setView(points[0], 16, { animate: false });
      else map.fitBounds(points, { padding: [48, 48], maxZoom: 17, animate: false });
    } catch {
      // ignore invalid bounds
    }
    // fitKey identifies the point set; points itself changes identity on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, fitKey]);
  return null;
}

/** While `active`, the next map click reports its coordinates (used to set a start point). */
export function MapClickPicker({ active, onPick }: { active: boolean; onPick: (lat: number, lng: number) => void }) {
  const map = useMapEvents({
    click(e) {
      if (active) onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  useEffect(() => {
    map.getContainer().style.cursor = active ? 'crosshair' : '';
  }, [map, active]);
  return null;
}
