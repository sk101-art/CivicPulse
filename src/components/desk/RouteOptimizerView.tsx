'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import 'leaflet/dist/leaflet.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Navigation,
  Users,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  Send,
  Loader2,
  Search,
  History,
  X,
  LocateFixed,
  Copy,
  ExternalLink,
  Clock,
  Bike,
  Car,
  RefreshCw,
  Crosshair,
} from 'lucide-react';
import { useGeoContext } from '@/context/GeoContext';
import { CartoTileLayer, CartoConfigNotice } from '@/components/map/CartoTileLayer';
import { subscribeIssueUpdates, notifyIssueUpdated } from '@/lib/map/statusPresentation';
import { formatDateTimeIST, formatTimeIST } from '@/lib/time/ist';
import { formatDisplayId } from '@/lib/issues/displayId';
import { qualifiedCategories, isSkillMismatch } from '@/lib/desk/skills';
import { DEFAULT_SERVICE_MINUTES } from '@/lib/routing/fieldPlan';
import { MultiCrewPanel } from '@/components/desk/MultiCrewPanel';

const MapContainer = dynamic(() => import('react-leaflet').then((mod) => mod.MapContainer), { ssr: false });
const Marker = dynamic(() => import('react-leaflet').then((mod) => mod.Marker), { ssr: false });
const Popup = dynamic(() => import('react-leaflet').then((mod) => mod.Popup), { ssr: false });
const Polyline = dynamic(() => import('react-leaflet').then((mod) => mod.Polyline), { ssr: false });
const MapAutoResize = dynamic(() => import('@/components/map/RouteMapHelpers').then((m) => m.MapAutoResize), { ssr: false });
const FitToPoints = dynamic(() => import('@/components/map/RouteMapHelpers').then((m) => m.FitToPoints), { ssr: false });
const MapClickPicker = dynamic(() => import('@/components/map/RouteMapHelpers').then((m) => m.MapClickPicker), { ssr: false });

interface Personnel {
  id: string;
  name: string;
  role: string;
  active: boolean;
  dutyStatus?: string;
  workload?: { activeCount: number };
}

export interface IssueItem {
  id: string;
  title: string;
  category: string;
  latitude: number;
  longitude: number;
  band?: string;
  priorityScore: number;
  status: string;
  address?: string;
  wardId?: string | null;
  slaDueAt?: string;
  slaBreached?: boolean;
  agencyName?: string | null;
  assignedPersonnel?: string | null;
  assignedPersonnelId?: string | null;
}

type SlaAtArrival = 'ALREADY_BREACHED' | 'LATE_ON_ARRIVAL' | 'ON_TIME' | 'NO_DEADLINE' | 'UNKNOWN';

interface PlanStop {
  id: string;
  sequence: number;
  lat: number;
  lng: number;
  category: string;
  band: string;
  status: string;
  address: string | null;
  slaDueAt: string | null;
  sla: SlaAtArrival;
  legMeters: number | null;
  legSeconds: number | null;
  arriveAt: string | null;
  leaveAt: string | null;
  serviceMinutes: number;
  assignedTo: { id: string; name: string; role: string } | null;
  reassigns: boolean;
  skillMismatch: boolean;
}

interface PlanResult {
  source: 'TOMTOM_ROAD' | 'STRAIGHT_LINE_FALLBACK';
  orderedBy: 'TOMTOM_BEST_ORDER' | 'STRAIGHT_LINE_HEURISTIC' | 'MANUAL';
  travelMode: 'car' | 'motorcycle';
  returnToStart: boolean;
  departAt: string;
  shiftHours: number;
  start: { lat: number; lng: number; label: string };
  coords: [number, number][];
  stops: PlanStop[];
  totals: {
    driveMeters: number | null;
    driveSeconds: number | null;
    returnLegMeters: number | null;
    serviceMinutes: number;
    finishAt: string | null;
    exceedsShift: boolean | null;
    lateStops: number;
    trafficDelaySeconds: number | null;
  };
  personnel: { id: string; name: string; role: string } | null;
  navigationLinks: string[];
  notes: string[];
}

interface SavedDispatchRoute {
  id: string;
  name: string;
  createdAt: string;
  geomJson: {
    personnelName?: string;
    stopIssueIds?: string[];
    totalDistanceM?: number | null;
    totalDurationS?: number | null;
    routeSource?: string;
    confirmedAt?: string;
    plan?: {
      travelMode: string;
      finishAt: string | null;
      stops: Array<{ id: string; sequence: number; arriveAt: string | null; leaveAt: string | null }>;
      navigationLinks: string[];
    };
  };
}

const MAX_STOPS = 40;
const BENGALURU: [number, number] = [12.9716, 77.5946];

const BAND_COLOR: Record<string, string> = {
  CRITICAL: '#B76F60',
  HIGH: '#C08A3E',
  MEDIUM: '#355858',
  LOW: '#8A958E',
};

const prettyCategory = (c: string) => c.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
const km = (m: number) => `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
const mins = (s: number) => {
  const total = Math.max(1, Math.round(s / 60));
  return total >= 60 ? `${Math.floor(total / 60)} h ${total % 60} min` : `${total} min`;
};
const hoursMins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);

function slaLabel(issue: IssueItem, now: number | null): { text: string; tone: 'red' | 'amber' | 'muted' } {
  const due = issue.slaDueAt ? new Date(issue.slaDueAt).getTime() : null;
  if (issue.slaBreached) {
    if (due && now) return { text: `Overdue ${mins((now - due) / 1000)}`, tone: 'red' };
    return { text: 'SLA breached', tone: 'red' };
  }
  if (!due) return { text: 'No deadline', tone: 'muted' };
  if (!now) return { text: `Due ${formatDateTimeIST(issue.slaDueAt)}`, tone: 'muted' };
  const left = due - now;
  if (left <= 0) return { text: 'Due now', tone: 'red' };
  if (left <= 24 * 3600_000) return { text: `Due in ${mins(left / 1000)}`, tone: 'amber' };
  return { text: `Due ${formatDateTimeIST(issue.slaDueAt)}`, tone: 'muted' };
}

/** Lower = more urgent. Overdue, then critical, then due within 24 h, then by priority. */
function urgencyRank(i: IssueItem, now: number | null): number {
  const due = i.slaDueAt ? new Date(i.slaDueAt).getTime() : Infinity;
  if (i.slaBreached) return 0;
  if (i.band === 'CRITICAL') return 1;
  if (now && due - now <= 24 * 3600_000) return 2;
  return 3;
}

const SLA_BADGE: Record<SlaAtArrival, { text: string; cls: string }> = {
  ALREADY_BREACHED: { text: 'Already overdue', cls: 'bg-[#FCEBE6] text-[#B76F60] border-[#F5C7BD]' },
  LATE_ON_ARRIVAL: { text: 'Will miss SLA', cls: 'bg-[#FCEBE6] text-[#B76F60] border-[#F5C7BD]' },
  ON_TIME: { text: 'Within SLA', cls: 'bg-[#EBF3ED] text-[#537C60] border-[#CDE3D2]' },
  NO_DEADLINE: { text: 'No deadline', cls: 'bg-[#E9ECE6] text-[#65736B] border-[#DDDCD3]' },
  UNKNOWN: { text: 'SLA not checked', cls: 'bg-[#E9ECE6] text-[#65736B] border-[#DDDCD3]' },
};

function crewMessage(plan: PlanResult, personnelName: string): string {
  const lines = [
    `CivicPulse work route for ${personnelName}`,
    `Start: ${plan.start.label}${plan.source === 'TOMTOM_ROAD' ? ` · leave ${formatTimeIST(plan.departAt)}` : ''}`,
    '',
    ...plan.stops.map((s) => {
      const when = s.arriveAt && s.leaveAt ? ` · arrive ${formatTimeIST(s.arriveAt)}, work until ${formatTimeIST(s.leaveAt)}` : '';
      const where = s.address || `${s.lat.toFixed(5)}, ${s.lng.toFixed(5)}`;
      const urgent = s.sla === 'ALREADY_BREACHED' || s.sla === 'LATE_ON_ARRIVAL' ? ' · OVERDUE' : '';
      return `${s.sequence}. ${formatDisplayId(s.id)} ${prettyCategory(s.category)} — ${where}${when}${urgent}\n   https://maps.google.com/?q=${s.lat},${s.lng}`;
    }),
    '',
    plan.navigationLinks.length > 1 ? 'Navigation (open in order):' : 'Navigation:',
    ...plan.navigationLinks.map((l, i) => (plan.navigationLinks.length > 1 ? `Part ${i + 1}: ${l}` : l)),
  ];
  if (plan.totals.finishAt) lines.push('', `Expected finish: ${formatTimeIST(plan.totals.finishAt)}`);
  return lines.join('\n');
}

export function RouteOptimizerView({ initialReports }: { initialReports: IssueItem[] }) {
  const router = useRouter();
  const { currentWard } = useGeoContext();
  const issues = initialReports;

  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const every = window.setInterval(tick, 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);

  // Crew
  const [personnels, setPersonnels] = useState<Personnel[]>([]);
  const [personnelError, setPersonnelError] = useState<string | null>(null);
  const [selectedPersonnelId, setSelectedPersonnelId] = useState('');

  // Plan options
  const [travelMode, setTravelMode] = useState<'motorcycle' | 'car'>('motorcycle');
  const [returnToStart, setReturnToStart] = useState(true);
  const [urgentFirst, setUrgentFirst] = useState(true);
  const [serviceOverride, setServiceOverride] = useState<string>('');
  const [shiftHours, setShiftHours] = useState(8);
  const [startMode, setStartMode] = useState<'WARD' | 'GPS' | 'MAP'>('WARD');
  const [gpsStart, setGpsStart] = useState<{ lat: number; lng: number } | null>(null);
  const [mapStart, setMapStart] = useState<{ lat: number; lng: number } | null>(null);
  const [pickingStart, setPickingStart] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  // Work orders
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [bandFilter, setBandFilter] = useState('ALL');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Plan
  const [plan, setPlan] = useState<PlanResult | null>(null);
  const [planInputsKey, setPlanInputsKey] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Dispatch
  const [showConfirm, setShowConfirm] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchMessage, setDispatchMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // History
  const [showHistory, setShowHistory] = useState(false);
  const [multiCrewMode, setMultiCrewMode] = useState(false);
  const [history, setHistory] = useState<SavedDispatchRoute[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const fetchPersonnel = useCallback(async () => {
    try {
      const res = await fetch('/api/personnels?status=ELIGIBLE', { cache: 'no-store' });
      const data = res.ok ? await res.json() : null;
      if (!Array.isArray(data)) {
        setPersonnelError('Could not load the field personnel directory.');
        return;
      }
      const active = (data as Personnel[]).filter((p) => p.active !== false);
      setPersonnels(active);
      setPersonnelError(null);
      setSelectedPersonnelId((prev) => (active.some((p) => p.id === prev) ? prev : active[0]?.id ?? ''));
    } catch {
      setPersonnelError('Network error loading field personnel.');
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch('/api/desk/dispatch', { cache: 'no-store' });
      if (res.ok) setHistory(((await res.json()).routes as SavedDispatchRoute[]) || []);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => void fetchPersonnel(), 0);
    const unsubscribe = subscribeIssueUpdates(() => {
      void fetchPersonnel();
      router.refresh();
    });
    return () => {
      window.clearTimeout(first);
      unsubscribe();
    };
  }, [fetchPersonnel, router]);

  const activePersonnel = personnels.find((p) => p.id === selectedPersonnelId) ?? null;
  const skills = qualifiedCategories(activePersonnel?.role);

  const wardHasCentre = Boolean(
    currentWard && Number.isFinite(currentWard.lat) && Number.isFinite(currentWard.lng) && (currentWard.lat !== 0 || currentWard.lng !== 0)
  );

  const startLocation = useMemo(() => {
    if (startMode === 'GPS' && gpsStart) return { ...gpsStart, label: 'Crew GPS location' };
    if (startMode === 'MAP' && mapStart) return { ...mapStart, label: `Map point ${mapStart.lat.toFixed(4)}, ${mapStart.lng.toFixed(4)}` };
    if (startMode === 'WARD' && wardHasCentre && currentWard) {
      return { lat: currentWard.lat, lng: currentWard.lng, label: `${currentWard.wardLabel || 'Ward'} centre (approximate, not a depot)` };
    }
    return null;
  }, [startMode, gpsStart, mapStart, wardHasCentre, currentWard]);

  const inScope = useMemo(
    () =>
      issues.filter((i) => {
        if (!Number.isFinite(i.latitude) || !Number.isFinite(i.longitude)) return false;
        if (currentWard && currentWard.code !== 'ALL' && currentWard.id !== 'zone-all' && !currentWard.isOperationalArea && i.wardId && i.wardId !== currentWard.id) {
          return false;
        }
        return true;
      }),
    [issues, currentWard]
  );

  const visible = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return inScope
      .filter((i) => categoryFilter === 'ALL' || i.category === categoryFilter)
      .filter((i) => bandFilter === 'ALL' || (i.band || 'MEDIUM') === bandFilter)
      .filter((i) => !q || `${i.id} ${formatDisplayId(i.id)} ${i.title} ${i.address || ''} ${i.category}`.toLowerCase().includes(q))
      .sort((a, b) => urgencyRank(a, now) - urgencyRank(b, now) || (b.priorityScore || 0) - (a.priorityScore || 0));
  }, [inScope, searchQuery, categoryFilter, bandFilter, now]);

  const byId = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues]);
  const categoriesInScope = useMemo(() => Array.from(new Set(inScope.map((i) => i.category))).sort(), [inScope]);

  const toggle = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= MAX_STOPS ? prev : [...prev, id]));

  const keyFor = (ids: string[]) =>
    JSON.stringify({
      selectedIds: [...ids].sort(),
      start: startLocation,
    travelMode,
    returnToStart,
    urgentFirst,
    serviceOverride,
    shiftHours,
      selectedPersonnelId,
    });
  const inputsKey = keyFor(selectedIds);
  const planIsStale = Boolean(plan && planInputsKey !== inputsKey);

  const requestPlan = async (opts: { order?: string[]; optimize: boolean }) => {
    if (!startLocation) {
      setPlanError('Choose a starting point: the ward centre, the crew’s GPS location, or click a point on the map.');
      return;
    }
    const stopIds = opts.order ?? selectedIds;
    if (stopIds.length === 0) return;
    setPlanning(true);
    setPlanError(null);
    setDispatchMessage(null);
    try {
      const svc = serviceOverride.trim() === '' ? null : Number(serviceOverride);
      const res = await fetch('/api/desk/route-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stopIds,
          start: { ...startLocation, label: startLocation.label.slice(0, 120) },
          travelMode,
          returnToStart,
          urgentFirst,
          optimize: opts.optimize,
          serviceMinutes: svc !== null && Number.isFinite(svc) ? Math.round(svc) : null,
          shiftHours,
          ...(selectedPersonnelId ? { personnelId: selectedPersonnelId } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || data?.message || 'Route planning failed');
      setPlan(data as PlanResult);
      setPlanInputsKey(keyFor(stopIds));
      if (opts.order) setSelectedIds(opts.order);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Route planning failed');
    } finally {
      setPlanning(false);
    }
  };

  const moveStop = (index: number, dir: -1 | 1) => {
    if (!plan) return;
    const order = plan.stops.map((s) => s.id);
    const target = index + dir;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    void requestPlan({ order, optimize: false });
  };

  const removeStop = (id: string) => {
    if (!plan) return;
    const order = plan.stops.map((s) => s.id).filter((x) => x !== id);
    if (order.length === 0) {
      setPlan(null);
      setSelectedIds([]);
      return;
    }
    void requestPlan({ order, optimize: false });
  };

  const requestGps = () => {
    setStartError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStartError('This browser cannot share its location.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsStart({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setStartMode('GPS');
      },
      () => setStartError('Location permission was refused or timed out.'),
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const warnings: string[] = (() => {
    if (!plan) return [];
    const w: string[] = [];
    const reassign = plan.stops.filter((s) => s.reassigns);
    const mismatch = plan.stops.filter((s) => s.skillMismatch);
    if (plan.totals.exceedsShift) w.push(`The plan runs past a ${plan.shiftHours}-hour shift (finish ${plan.totals.finishAt ? formatTimeIST(plan.totals.finishAt) : '—'}). Remove stops or split across crews.`);
    if (plan.totals.lateStops > 0) w.push(`${plan.totals.lateStops} stop(s) will be reached after their SLA deadline.`);
    if (reassign.length > 0) w.push(`${reassign.length} stop(s) are currently assigned to someone else and will be reassigned: ${reassign.map((s) => `${formatDisplayId(s.id)} (${s.assignedTo?.name})`).join(', ')}.`);
    if (mismatch.length > 0) w.push(`${activePersonnel?.role || 'This crew'} is not listed for: ${Array.from(new Set(mismatch.map((s) => prettyCategory(s.category)))).join(', ')}.`);
    return w;
  })();

  const copyMessage = async () => {
    if (!plan) return;
    try {
      await navigator.clipboard.writeText(crewMessage(plan, activePersonnel?.name || 'field crew'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setPlanError('Copy failed: your browser blocked clipboard access.');
    }
  };

  const confirmDispatch = async () => {
    if (!plan || !activePersonnel) return;
    setDispatching(true);
    setDispatchMessage(null);
    try {
      const res = await fetch('/api/desk/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personnelId: activePersonnel.id,
          issueIds: plan.stops.map((s) => s.id),
          vehicle: plan.travelMode,
          startLocation: { label: plan.start.label.slice(0, 120), lat: plan.start.lat, lng: plan.start.lng },
          totalDistanceM: plan.totals.driveMeters,
          totalDurationS: plan.totals.driveSeconds,
          routeSource: plan.source,
          plan: {
            travelMode: plan.travelMode,
            returnToStart: plan.returnToStart,
            orderedBy: plan.orderedBy,
            departAt: plan.departAt,
            finishAt: plan.totals.finishAt,
            stops: plan.stops.map((s) => ({ id: s.id, sequence: s.sequence, arriveAt: s.arriveAt, leaveAt: s.leaveAt })),
            navigationLinks: plan.navigationLinks.slice(0, 10),
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || data?.message || 'Dispatch failed');
      setShowConfirm(false);
      setDispatchMessage({ ok: true, text: `Dispatched ${data.dispatchedCount ?? plan.stops.length} work orders to ${activePersonnel.name}. Send them the route with “Copy message for WhatsApp”.` });
      notifyIssueUpdated();
      void fetchPersonnel();
      router.refresh();
    } catch (err) {
      setDispatchMessage({ ok: false, text: err instanceof Error ? err.message : 'Dispatch failed' });
    } finally {
      setDispatching(false);
    }
  };

  // ---------- Map ----------
  const leafletIcon = useCallback((html: string, size: [number, number], anchor: [number, number]) => {
    if (typeof window === 'undefined') return undefined;
    const L = require('leaflet');
    return L.divIcon({ className: 'route-optimizer-marker', html, iconSize: size, iconAnchor: anchor });
  }, []);

  const stopIcon = (n: number, band: string, late: boolean) =>
    leafletIcon(
      `<div style="width:30px;height:30px;border-radius:9999px;background:${BAND_COLOR[band] || '#355858'};color:#fff;border:3px solid ${late ? '#B76F60' : '#fff'};box-shadow:0 2px 6px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font:700 12px ui-monospace,monospace">${n}</div>`,
      [30, 30],
      [15, 15]
    );
  const candidateIcon = (band: string, selected: boolean, overdue: boolean) =>
    leafletIcon(
      `<div style="width:${selected ? 18 : 14}px;height:${selected ? 18 : 14}px;border-radius:9999px;background:${BAND_COLOR[band] || '#355858'};border:${selected ? '3px solid #293732' : '2px solid #fff'};outline:${overdue ? '2px solid #B76F60' : 'none'};box-shadow:0 1px 4px rgba(0,0,0,.3)"></div>`,
      selected ? [18, 18] : [14, 14],
      selected ? [9, 9] : [7, 7]
    );
  const startIcon = () =>
    leafletIcon(
      `<div style="width:26px;height:26px;border-radius:6px;background:#293732;color:#fff;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font:700 11px ui-monospace,monospace">S</div>`,
      [26, 26],
      [13, 13]
    );

  const planStopIds = useMemo(() => new Set(plan?.stops.map((s) => s.id) ?? []), [plan]);
  const fitPoints: Array<[number, number]> = useMemo(() => {
    if (plan) return plan.coords.length > 1 ? plan.coords : plan.stops.map((s) => [s.lat, s.lng] as [number, number]);
    const pts = visible.map((i) => [i.latitude, i.longitude] as [number, number]);
    if (startLocation) pts.push([startLocation.lat, startLocation.lng]);
    return pts;
  }, [plan, visible, startLocation]);
  const fitKey = plan ? `plan-${plan.departAt}-${plan.stops.map((s) => s.id).join(',')}` : `scope-${currentWard?.id ?? 'all'}-${visible.length}`;
  const mapCenter: [number, number] = wardHasCentre && currentWard ? [currentWard.lat, currentWard.lng] : visible[0] ? [visible[0].latitude, visible[0].longitude] : BENGALURU;

  const scopeName = currentWard?.wardLabel || 'this area';
  const svcMinutesHint = Array.from(new Set(inScope.map((i) => i.category)))
    .slice(0, 4)
    .map((c) => `${prettyCategory(c)} ${DEFAULT_SERVICE_MINUTES[c] ?? 45} min`)
    .join(' · ');

  return (
    <div className="flex-1 flex flex-col lg:flex-row h-full overflow-hidden bg-[#F3F2EB]">
      {/* ── LEFT: planner ── */}
      <div className="w-full lg:w-[470px] bg-[#FFFFFF] border-r border-[#DDDCD3] flex flex-col h-full overflow-y-auto shrink-0">
        <div className="p-4 border-b border-[#DDDCD3] flex items-center justify-between gap-2 bg-[#FAF9F5]">
          <div>
            <h2 className="text-lg font-display font-bold text-[#293732]">{showHistory ? 'Dispatch history' : 'Plan a field route'}</h2>
            <p className="text-[11px] text-[#65736B]">{showHistory ? 'Routes already sent to crews.' : `Confirmed work orders in ${scopeName}.`}</p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMultiCrewMode((m) => !m);
                setShowHistory(false);
              }}
              className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                multiCrewMode
                  ? 'bg-[#355858] text-white border-[#355858]'
                  : 'bg-white text-[#355858] border-[#DDDCD3] hover:bg-[#E9ECE6]'
              }`}
            >
              {multiCrewMode ? 'Single crew' : 'Multi-crew'}
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !showHistory;
                setShowHistory(next);
                if (next) {
                  setMultiCrewMode(false);
                  void fetchHistory();
                }
              }}
              data-testid="toggle-dispatch-history-btn"
              className="px-2.5 py-1.5 rounded-xl bg-white border border-[#DDDCD3] text-xs font-semibold text-[#355858] hover:bg-[#E9ECE6] flex items-center gap-1.5 cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              {showHistory ? 'Back to planner' : 'History'}
            </button>
          </div>
        </div>
        {multiCrewMode && !showHistory && (
          <MultiCrewPanel
            personnels={personnels}
            selectedStopIds={selectedIds}
            start={startLocation ?? { lat: 12.9716, lng: 77.5946, label: 'Bengaluru Centre' }}
            shiftHours={shiftHours}
            onDispatched={() => {
              void fetchHistory();
              notifyIssueUpdated();
            }}
          />
        )}

        {showHistory ? (
          <div className="p-4 space-y-2 text-xs">
            {loadingHistory ? (
              <div className="py-8 text-center text-[#65736B] flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading dispatch history…
              </div>
            ) : history.length === 0 ? (
              <p className="p-4 rounded-xl bg-[#FAF9F5] border border-[#DDDCD3] text-[#65736B]">No routes have been dispatched yet.</p>
            ) : (
              history.map((r) => (
                <details key={r.id} className="p-3 rounded-xl bg-[#FAF9F5] border border-[#DDDCD3]">
                  <summary className="cursor-pointer list-none">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#293732]">{r.geomJson?.personnelName || r.name}</span>
                      <span className="font-mono text-[10px] text-[#65736B]">{formatDateTimeIST(r.geomJson?.confirmedAt || r.createdAt)}</span>
                    </div>
                    <div className="text-[11px] text-[#65736B]">
                      {r.geomJson?.stopIssueIds?.length ?? 0} stops
                      {r.geomJson?.totalDistanceM != null ? ` · ${km(r.geomJson.totalDistanceM)}` : ''}
                      {r.geomJson?.routeSource === 'TOMTOM_ROAD' ? ' · road route' : ' · straight-line only'}
                      {r.geomJson?.plan?.finishAt ? ` · planned finish ${formatTimeIST(r.geomJson.plan.finishAt)}` : ''}
                    </div>
                  </summary>
                  <ol className="mt-2 space-y-1">
                    {(r.geomJson?.plan?.stops ?? (r.geomJson?.stopIssueIds ?? []).map((id, i) => ({ id, sequence: i + 1, arriveAt: null, leaveAt: null }))).map((s) => {
                      const issue = byId.get(s.id);
                      return (
                        <li key={s.id} className="flex items-center gap-2">
                          <span className="font-mono font-bold text-[#355858] w-5">{s.sequence}.</span>
                          <span className="font-mono">{formatDisplayId(s.id)}</span>
                          <span className="truncate text-[#65736B] flex-1">{issue?.address || (issue ? prettyCategory(issue.category) : 'closed or out of scope')}</span>
                          {s.arriveAt && <span className="font-mono text-[10px]">{formatTimeIST(s.arriveAt)}</span>}
                        </li>
                      );
                    })}
                  </ol>
                  {r.geomJson?.plan?.navigationLinks?.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {r.geomJson.plan.navigationLinks.map((l, i) => (
                        <a key={l} href={l} target="_blank" rel="noreferrer" className="px-2 py-1 rounded-lg bg-white border border-[#DDDCD3] text-[#355858] font-semibold inline-flex items-center gap-1">
                          <ExternalLink className="w-3 h-3" /> Navigation{r.geomJson.plan!.navigationLinks.length > 1 ? ` part ${i + 1}` : ''}
                        </a>
                      ))}
                    </div>
                  ) : null}
                </details>
              ))
            )}
          </div>
        ) : (
          <div className="p-4 space-y-4 text-xs">
            {/* 1. Crew */}
            <section className="space-y-1.5">
              <label className="font-semibold text-[#293732] flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#527B7A]" /> 1. Crew
              </label>
              <select
                value={selectedPersonnelId}
                onChange={(e) => setSelectedPersonnelId(e.target.value)}
                data-testid="route-personnel-select"
                className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl px-3 py-2 text-[#293732]"
              >
                {personnels.length === 0 ? (
                  <option value="">No active field personnel</option>
                ) : (
                  personnels.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.role} · {p.workload?.activeCount ?? 0} open job{(p.workload?.activeCount ?? 0) === 1 ? '' : 's'}
                    </option>
                  ))
                )}
              </select>
              {personnelError && <p className="text-[#B76F60]">{personnelError}</p>}
              {activePersonnel && (
                <p className="text-[11px] text-[#65736B]">
                  Qualified for: {skills ? Array.from(skills).map(prettyCategory).join(', ') : 'all categories (general role)'}
                </p>
              )}
            </section>

            {/* 2. Start and options */}
            <section className="space-y-2">
              <div className="font-semibold text-[#293732] flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#527B7A]" /> 2. Start and travel
              </div>
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Starting point">
                {([
                  ['WARD', 'Ward centre', !wardHasCentre],
                  ['GPS', 'Crew GPS', false],
                  ['MAP', 'Pick on map', false],
                ] as const).map(([mode, label, disabled]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={startMode === mode}
                    disabled={disabled}
                    onClick={() => {
                      setStartError(null);
                      if (mode === 'GPS') requestGps();
                      else setStartMode(mode);
                      setPickingStart(mode === 'MAP');
                    }}
                    className={`px-2 py-1.5 rounded-lg border font-semibold cursor-pointer disabled:opacity-40 ${startMode === mode ? 'bg-[#355858] text-white border-[#355858]' : 'bg-white text-[#293732] border-[#DDDCD3]'}`}
                  >
                    {mode === 'GPS' ? <LocateFixed className="w-3 h-3 inline mr-1" /> : mode === 'MAP' ? <Crosshair className="w-3 h-3 inline mr-1" /> : null}
                    {label}
                  </button>
                ))}
              </div>
              <p className={`text-[11px] ${startLocation ? 'text-[#65736B]' : 'text-[#B76F60]'}`} data-testid="route-start-label">
                {pickingStart && !mapStart
                  ? 'Click the map where the crew starts (for example the ward office or depot).'
                  : startLocation
                    ? `Start: ${startLocation.label}`
                    : 'No starting point yet.'}
              </p>
              {startError && <p className="text-[11px] text-[#B76F60]">{startError}</p>}

              <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Vehicle">
                {([
                  ['motorcycle', 'Two-wheeler', Bike],
                  ['car', 'Car / jeep', Car],
                ] as const).map(([mode, label, Icon]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={travelMode === mode}
                    onClick={() => setTravelMode(mode)}
                    className={`px-2 py-1.5 rounded-lg border font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${travelMode === mode ? 'bg-[#355858] text-white border-[#355858]' : 'bg-white text-[#293732] border-[#DDDCD3]'}`}
                  >
                    <Icon className="w-3.5 h-3.5" /> {label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] text-[#293732]">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={urgentFirst} onChange={(e) => setUrgentFirst(e.target.checked)} /> Urgent stops first
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={returnToStart} onChange={(e) => setReturnToStart(e.target.checked)} /> Return to start
                </label>
                <label className="flex items-center gap-1.5">
                  Work per stop
                  <input
                    type="number"
                    min={0}
                    max={480}
                    placeholder="auto"
                    value={serviceOverride}
                    onChange={(e) => setServiceOverride(e.target.value)}
                    className="w-16 bg-[#E9ECE6] border border-[#DDDCD3] rounded px-1.5 py-0.5"
                    aria-label="Minutes of work per stop (blank uses category estimates)"
                  />
                  min
                </label>
                <label className="flex items-center gap-1.5">
                  Shift
                  <input
                    type="number"
                    min={1}
                    max={14}
                    value={shiftHours}
                    onChange={(e) => setShiftHours(Math.min(14, Math.max(1, Number(e.target.value) || 8)))}
                    className="w-12 bg-[#E9ECE6] border border-[#DDDCD3] rounded px-1.5 py-0.5"
                    aria-label="Shift length in hours"
                  />
                  h
                </label>
              </div>
              {serviceOverride.trim() === '' && svcMinutesHint && (
                <p className="text-[10px] text-[#929B92]">Auto work time uses planning estimates per category ({svcMinutesHint}); set a value to override.</p>
              )}
            </section>

            {/* 3. Work orders */}
            <section className="space-y-2">
              <div className="flex items-center justify-between font-semibold text-[#293732]">
                <span className="flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5 text-[#527B7A]" /> 3. Work orders ({selectedIds.length} selected, max {MAX_STOPS})
                </span>
                <span className="flex items-center gap-2 text-[11px] font-normal">
                  <button
                    type="button"
                    className="text-[#527B7A] hover:underline cursor-pointer"
                    onClick={() => setSelectedIds(visible.filter((i) => urgencyRank(i, now) <= 2).slice(0, MAX_STOPS).map((i) => i.id))}
                  >
                    Urgent
                  </button>
                  {skills && (
                    <button
                      type="button"
                      className="text-[#527B7A] hover:underline cursor-pointer"
                      onClick={() => setSelectedIds(visible.filter((i) => skills.has(i.category)).slice(0, MAX_STOPS).map((i) => i.id))}
                    >
                      Matches crew
                    </button>
                  )}
                  <button type="button" className="text-[#65736B] hover:underline cursor-pointer" onClick={() => setSelectedIds([])}>
                    Clear
                  </button>
                </span>
              </div>

              {inScope.length === 0 ? (
                <div className="p-3 rounded-xl bg-[#FBF1E3] border border-[#EED9B8] text-[#293732] space-y-1" data-testid="route-empty-scope">
                  <p className="font-semibold">No confirmed work orders in {scopeName}.</p>
                  <p className="text-[11px] text-[#65736B]">
                    Only reports the desk has confirmed as real issues can be routed. Review new reports in the Operations Queue, or switch ward.
                  </p>
                  <Link href="/desk" className="inline-block mt-1 text-[#355858] font-semibold underline">
                    Open Operations Queue
                  </Link>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div className="relative col-span-3">
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search CP-ID, street or category"
                        className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-lg pl-7 pr-2.5 py-1.5 text-[11px]"
                      />
                      <Search className="w-3 h-3 text-[#929B92] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    </div>
                    <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="col-span-2 bg-[#E9ECE6] border border-[#DDDCD3] rounded-lg px-2 py-1 text-[11px]">
                      <option value="ALL">All categories</option>
                      {categoriesInScope.map((c) => (
                        <option key={c} value={c}>
                          {prettyCategory(c)}
                        </option>
                      ))}
                    </select>
                    <select value={bandFilter} onChange={(e) => setBandFilter(e.target.value)} className="bg-[#E9ECE6] border border-[#DDDCD3] rounded-lg px-2 py-1 text-[11px]">
                      <option value="ALL">Any priority</option>
                      <option value="CRITICAL">Critical</option>
                      <option value="HIGH">High</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="LOW">Low</option>
                    </select>
                  </div>
                  <ul className="max-h-64 overflow-y-auto space-y-1 border border-[#DDDCD3] rounded-xl p-1.5 bg-[#FAF9F5]" data-testid="route-work-orders">
                    {visible.length === 0 && <li className="py-4 text-center text-[#929B92]">No work orders match these filters.</li>}
                    {visible.map((issue) => {
                      const checked = selectedIds.includes(issue.id);
                      const sla = slaLabel(issue, now);
                      const otherAssignee = issue.assignedPersonnelId && issue.assignedPersonnelId !== selectedPersonnelId;
                      const mismatch = activePersonnel ? isSkillMismatch(activePersonnel.role, issue.category) : false;
                      return (
                        <li key={issue.id}>
                          <label className={`flex items-start gap-2 p-2 rounded-lg cursor-pointer ${checked ? 'bg-white border border-[#527B7A]/50' : 'hover:bg-white/70 border border-transparent'}`}>
                            <input type="checkbox" checked={checked} onChange={() => toggle(issue.id)} className="mt-0.5" />
                            <span className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: BAND_COLOR[issue.band || 'MEDIUM'] }} aria-hidden="true" />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center justify-between gap-2">
                                <span className="font-mono text-[10px] font-bold text-[#355858]">
                                  {formatDisplayId(issue.id)} · {prettyCategory(issue.category)}
                                </span>
                                <span className={`text-[10px] font-semibold ${sla.tone === 'red' ? 'text-[#B76F60]' : sla.tone === 'amber' ? 'text-[#9A6A2E]' : 'text-[#65736B]'}`}>{sla.text}</span>
                              </span>
                              <span className="block truncate text-[#293732]">{issue.address || `${issue.latitude.toFixed(4)}, ${issue.longitude.toFixed(4)}`}</span>
                              <span className="block text-[10px] text-[#65736B]">
                                {(issue.band || 'MEDIUM').toLowerCase()} priority · {issue.status.replace(/_/g, ' ').toLowerCase()}
                                {issue.assignedPersonnel ? ` · with ${issue.assignedPersonnel}` : ''}
                              </span>
                              {(otherAssignee || mismatch) && (
                                <span className="block text-[10px] text-[#9A6A2E]">
                                  {otherAssignee ? 'Will be reassigned if dispatched' : ''}
                                  {otherAssignee && mismatch ? ' · ' : ''}
                                  {mismatch ? 'Outside this crew’s listed skills' : ''}
                                </span>
                              )}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>

            <button
              type="button"
              onClick={() => void requestPlan({ optimize: true })}
              disabled={planning || selectedIds.length === 0 || !startLocation}
              data-testid="calculate-route-btn"
              className="w-full py-2.5 rounded-xl bg-[#355858] hover:bg-[#293732] text-white font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
            >
              {planning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Navigation className="w-4 h-4" />}
              {plan ? 'Re-plan route' : 'Plan route'} ({selectedIds.length} stop{selectedIds.length === 1 ? '' : 's'})
            </button>
            {planError && <p className="p-2.5 rounded-xl bg-[#FCEBE6] border border-[#F5C7BD] text-[#B76F60]">{planError}</p>}

            {/* 4. Plan */}
            {plan && (
              <section className="space-y-3 p-3 rounded-2xl bg-[#FAF9F5] border border-[#DDDCD3]" data-testid="route-plan">
                {planIsStale && (
                  <p className="p-2 rounded-lg bg-[#FBF1E3] border border-[#EED9B8] text-[#9A6A2E] flex items-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5" /> Stops or options changed since this plan. Re-plan before dispatching.
                  </p>
                )}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#293732]">4. Planned day · {plan.stops.length} stops</p>
                    <p className="text-[10px] text-[#65736B]">
                      {plan.orderedBy === 'TOMTOM_BEST_ORDER'
                        ? 'Order by TomTom road travel time'
                        : plan.orderedBy === 'MANUAL'
                          ? 'Order set by hand'
                          : 'Order by straight-line distance (road routing unavailable)'}
                      {plan.source === 'TOMTOM_ROAD' ? ' · times use live traffic at departure' : ' · no road times available'}
                    </p>
                  </div>
                  <span className="font-mono text-[10px] text-[#65736B] text-right">{plan.travelMode === 'motorcycle' ? 'Two-wheeler' : 'Car'}</span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="p-2 rounded-lg bg-white border border-[#E5E9E3]">
                    <p className="text-[10px] text-[#65736B]">Driving</p>
                    <p className="font-mono font-bold text-[#293732]">
                      {plan.totals.driveMeters != null ? km(plan.totals.driveMeters) : '—'}
                    </p>
                    <p className="font-mono text-[10px]">{plan.totals.driveSeconds != null ? mins(plan.totals.driveSeconds) : 'no road time'}</p>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-[#E5E9E3]">
                    <p className="text-[10px] text-[#65736B]">On-site work</p>
                    <p className="font-mono font-bold text-[#293732]">{hoursMins(plan.totals.serviceMinutes)}</p>
                    <p className="text-[10px]">{serviceOverride.trim() === '' ? 'category estimates' : `${serviceOverride} min each`}</p>
                  </div>
                  <div className={`p-2 rounded-lg border ${plan.totals.exceedsShift ? 'bg-[#FCEBE6] border-[#F5C7BD]' : 'bg-white border-[#E5E9E3]'}`}>
                    <p className="text-[10px] text-[#65736B]">Finish</p>
                    <p className="font-mono font-bold text-[#293732]">{plan.totals.finishAt ? formatTimeIST(plan.totals.finishAt) : '—'}</p>
                    <p className="text-[10px]">{plan.returnToStart ? 'back at start' : 'at last stop'}</p>
                  </div>
                </div>

                {(warnings.length > 0 || plan.notes.length > 0) && (
                  <ul className="space-y-1">
                    {warnings.map((w) => (
                      <li key={w} className="flex items-start gap-1.5 text-[#B76F60]">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> {w}
                      </li>
                    ))}
                    {plan.notes.map((n) => (
                      <li key={n} className="text-[11px] text-[#65736B]">
                        {n}
                      </li>
                    ))}
                  </ul>
                )}

                <ol className="space-y-1.5" data-testid="route-plan-stops">
                  {plan.stops.map((s, idx) => {
                    const issue = byId.get(s.id);
                    return (
                      <li key={s.id} className="flex items-start gap-2 p-2 rounded-xl bg-white border border-[#E5E9E3]">
                        <span
                          className="w-6 h-6 rounded-full text-white font-mono font-bold text-[11px] flex items-center justify-center shrink-0"
                          style={{ background: BAND_COLOR[s.band] || '#355858' }}
                        >
                          {s.sequence}
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#293732] truncate">
                              {formatDisplayId(s.id)} · {prettyCategory(s.category)}
                            </span>
                            {s.arriveAt && s.leaveAt && (
                              <span className="font-mono text-[10px] text-[#293732] shrink-0 flex items-center gap-1">
                                <Clock className="w-3 h-3" /> {formatTimeIST(s.arriveAt)}–{formatTimeIST(s.leaveAt)}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-[#65736B] truncate">{s.address || issue?.title || `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}`}</p>
                          <p className="text-[10px] text-[#65736B]">
                            {s.legMeters != null && s.legSeconds != null ? `${km(s.legMeters)} · ${mins(s.legSeconds)} from previous · ` : ''}
                            {s.serviceMinutes} min work
                          </p>
                          <div className="flex flex-wrap gap-1">
                            <span className={`px-1.5 py-px rounded border text-[10px] font-semibold ${SLA_BADGE[s.sla].cls}`}>{SLA_BADGE[s.sla].text}</span>
                            {s.reassigns && <span className="px-1.5 py-px rounded border text-[10px] font-semibold bg-[#FBF1E3] text-[#9A6A2E] border-[#EED9B8]">Reassigned from {s.assignedTo?.name}</span>}
                            {s.skillMismatch && <span className="px-1.5 py-px rounded border text-[10px] font-semibold bg-[#FBF1E3] text-[#9A6A2E] border-[#EED9B8]">Skill mismatch</span>}
                          </div>
                        </div>
                        <div className="flex flex-col gap-0.5 shrink-0">
                          <button type="button" disabled={idx === 0 || planning} onClick={() => moveStop(idx, -1)} title="Move earlier" className="p-1 rounded hover:bg-[#E9ECE6] disabled:opacity-30 cursor-pointer">
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button type="button" disabled={idx === plan.stops.length - 1 || planning} onClick={() => moveStop(idx, 1)} title="Move later" className="p-1 rounded hover:bg-[#E9ECE6] disabled:opacity-30 cursor-pointer">
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button type="button" disabled={planning} onClick={() => removeStop(s.id)} title="Remove stop" className="p-1 rounded hover:bg-[#FBF1EF] text-[#B76F60] cursor-pointer">
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>

                <div className="space-y-1.5">
                  <p className="font-semibold text-[#293732]">Send to the crew</p>
                  <div className="flex flex-wrap gap-1.5">
                    {plan.navigationLinks.map((l, i) => (
                      <a
                        key={l}
                        href={l}
                        target="_blank"
                        rel="noreferrer"
                        data-testid="route-nav-link"
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-[#DDDCD3] text-[#355858] font-semibold inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" /> Google Maps{plan.navigationLinks.length > 1 ? ` part ${i + 1}` : ''}
                      </a>
                    ))}
                    <button type="button" onClick={() => void copyMessage()} className="px-2.5 py-1.5 rounded-lg bg-white border border-[#DDDCD3] text-[#355858] font-semibold inline-flex items-center gap-1 cursor-pointer">
                      <Copy className="w-3 h-3" /> {copied ? 'Copied' : 'Copy message for WhatsApp'}
                    </button>
                  </div>
                  {plan.navigationLinks.length > 1 && (
                    <p className="text-[10px] text-[#929B92]">Google Maps takes up to 9 stops per link, so the route is split into parts to open in order.</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setAcknowledged(false);
                    setShowConfirm(true);
                  }}
                  disabled={!activePersonnel || planIsStale || planning}
                  data-testid="open-confirm-dispatch-btn"
                  className="w-full py-2.5 rounded-xl bg-[#537C60] hover:bg-[#43644E] text-white font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" /> Dispatch to {activePersonnel?.name || 'crew'}
                </button>
              </section>
            )}

            {dispatchMessage && (
              <p className={`p-3 rounded-xl border flex items-center gap-2 ${dispatchMessage.ok ? 'bg-[#EBF3ED] border-[#CDE3D2] text-[#537C60]' : 'bg-[#FCEBE6] border-[#F5C7BD] text-[#B76F60]'}`}>
                {dispatchMessage.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                {dispatchMessage.text}
              </p>
            )}
          </div>
        )}
      </div>

      {/* ── RIGHT: map ── */}
      <div className="flex-1 relative w-full h-full min-h-[480px] bg-[#E9ECE6]">
        <CartoConfigNotice />
        <MapContainer center={mapCenter} zoom={14} scrollWheelZoom className="absolute inset-0 z-10">
          <CartoTileLayer style="voyager" />
          <MapAutoResize />
          <FitToPoints points={fitPoints} fitKey={fitKey} />
          <MapClickPicker
            active={pickingStart}
            onPick={(lat, lng) => {
              setMapStart({ lat, lng });
              setStartMode('MAP');
              setPickingStart(false);
            }}
          />

          {plan && plan.coords.length > 1 && (
            <Polyline
              positions={plan.coords}
              pathOptions={{ color: '#355858', weight: 5, opacity: 0.85, dashArray: plan.source === 'TOMTOM_ROAD' ? undefined : '6 8' }}
            />
          )}

          {startLocation && (
            <Marker position={[startLocation.lat, startLocation.lng]} icon={startIcon()}>
              <Popup>
                <div className="text-xs font-semibold">Start: {startLocation.label}</div>
              </Popup>
            </Marker>
          )}

          {visible
            .filter((i) => !planStopIds.has(i.id))
            .map((issue) => {
              const selected = selectedIds.includes(issue.id);
              return (
                <Marker key={`c-${issue.id}`} position={[issue.latitude, issue.longitude]} icon={candidateIcon(issue.band || 'MEDIUM', selected, Boolean(issue.slaBreached))}>
                  <Popup>
                    <div className="space-y-1 text-xs">
                      <div className="font-mono font-bold text-[#355858]">
                        {formatDisplayId(issue.id)} · {prettyCategory(issue.category)}
                      </div>
                      <div>{issue.address}</div>
                      <div className="text-[#65736B]">{slaLabel(issue, now).text}</div>
                      <button type="button" onClick={() => toggle(issue.id)} className="mt-1 px-2 py-1 rounded bg-[#355858] text-white font-semibold cursor-pointer">
                        {selected ? 'Remove from plan' : 'Add to plan'}
                      </button>
                    </div>
                  </Popup>
                </Marker>
              );
            })}

          {plan?.stops.map((s) => (
            <Marker key={`p-${s.id}`} position={[s.lat, s.lng]} icon={stopIcon(s.sequence, s.band, s.sla === 'LATE_ON_ARRIVAL' || s.sla === 'ALREADY_BREACHED')}>
              <Popup>
                <div className="space-y-1 text-xs">
                  <div className="font-mono font-bold text-[#355858]">
                    Stop {s.sequence} · {formatDisplayId(s.id)}
                  </div>
                  <div>{s.address}</div>
                  {s.arriveAt && s.leaveAt && (
                    <div>
                      Arrive {formatTimeIST(s.arriveAt)} · work until {formatTimeIST(s.leaveAt)}
                    </div>
                  )}
                  <div>{SLA_BADGE[s.sla].text}</div>
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>

        <div className="absolute bottom-4 left-4 z-20 bg-white/95 rounded-xl border border-[#DDDCD3] shadow-md px-3 py-2 text-[10px] text-[#293732] space-y-1 pointer-events-none" data-testid="route-map-legend">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-[3px] bg-[#293732] inline-block" /> Start
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-[#355858] inline-block" /> Planned stop (number = visit order)
          </div>
          <div className="flex items-center gap-1.5">
            {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((b) => (
              <span key={b} className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: BAND_COLOR[b] }} />
            ))}
            Priority: critical → low
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full inline-block border-2 border-[#B76F60]" /> Overdue
          </div>
          {plan && <div>{plan.source === 'TOMTOM_ROAD' ? 'Solid line: road route' : 'Dashed line: straight lines only'}</div>}
        </div>
        {pickingStart && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 bg-[#293732] text-white text-xs font-semibold px-3 py-1.5 rounded-xl shadow-md">
            Click the map to set the start point
          </div>
        )}
      </div>

      {/* ── Confirm dispatch ── */}
      {showConfirm && plan && activePersonnel && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Confirm dispatch">
          <div className="bg-white rounded-2xl p-5 max-w-md w-full shadow-2xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-[#DDDCD3] pb-2">
              <h3 className="font-display font-bold text-lg text-[#293732]">Dispatch route</h3>
              <button type="button" onClick={() => setShowConfirm(false)} className="w-7 h-7 rounded-lg bg-[#E9ECE6] flex items-center justify-center cursor-pointer" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <dl className="grid grid-cols-2 gap-y-1">
              <dt className="text-[#65736B]">Crew</dt>
              <dd className="font-semibold text-right">{activePersonnel.name} ({activePersonnel.role})</dd>
              <dt className="text-[#65736B]">Start</dt>
              <dd className="text-right">{plan.start.label}</dd>
              <dt className="text-[#65736B]">Stops</dt>
              <dd className="font-mono text-right">{plan.stops.length}</dd>
              <dt className="text-[#65736B]">Driving</dt>
              <dd className="font-mono text-right">{plan.totals.driveMeters != null ? `${km(plan.totals.driveMeters)} · ${mins(plan.totals.driveSeconds ?? 0)}` : 'no road data'}</dd>
              <dt className="text-[#65736B]">Planned finish</dt>
              <dd className="font-mono text-right">{plan.totals.finishAt ? formatTimeIST(plan.totals.finishAt) : '—'}</dd>
            </dl>
            {warnings.length > 0 && (
              <div className="p-2.5 rounded-xl bg-[#FCEBE6] border border-[#F5C7BD] space-y-1 text-[#B76F60]">
                {warnings.map((w) => (
                  <p key={w}>{w}</p>
                ))}
                <label className="flex items-center gap-1.5 pt-1 text-[#293732] font-semibold">
                  <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} data-testid="dispatch-acknowledge" />
                  I have reviewed these warnings
                </label>
              </div>
            )}
            <p className="text-[11px] text-[#65736B]">
              Dispatch assigns every stop to {activePersonnel.name} and moves confirmed issues to Assigned. Send the route with the Google Maps links or the WhatsApp message.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setShowConfirm(false)} className="px-4 py-2 rounded-xl border border-[#DDDCD3] font-semibold cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={dispatching || (warnings.length > 0 && !acknowledged)}
                onClick={() => void confirmDispatch()}
                data-testid="confirm-dispatch-submit-btn"
                className="px-4 py-2 rounded-xl bg-[#537C60] text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {dispatching && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Confirm dispatch
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
