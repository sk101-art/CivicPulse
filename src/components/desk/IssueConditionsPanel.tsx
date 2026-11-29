'use client';

import React, { useEffect, useState } from 'react';
import { Activity, CloudRain, Gauge, AlertTriangle } from 'lucide-react';
import { PRIORITY_CONFIG } from '@/config/priority';
import { formatDateTimeIST, getHourIST } from '@/lib/time/ist';

/**
 * Desk view of everything the priority index is computed from: the recorded score breakdown,
 * TomTom traffic (live flow, stored samples, 24-hour profile) and the ward rain forecast.
 * Only stored or provider-returned values are drawn. Missing data is shown as missing.
 */

interface Breakdown {
  s: number; e: number; v: number; u: number; p: number; c: number;
  seasonMultiplier: number; season?: string; rainMultiplier?: number; eventMultiplier?: number;
  rawPi: number; finalPi: number; band: string;
  isFloorApplied?: boolean; photoEvidenceUnverified?: boolean; isUnverifiedCapApplied?: boolean; awaitingConfirmation?: boolean;
  missing?: string[]; traffic?: string; congestionR?: number | null;
}

interface ConditionsData {
  priority: {
    status?: string; pi: number; band: string; bandOverride: string | null; bandOverrideNote: string | null;
    breakdown: Breakdown | null; text: string | null;
  };
  traffic: {
    windowDays: number;
    samples: Array<{ sampledAt: string; congestionPct: number; currentSpeed: number; freeFlowSpeed: number; isSeed: boolean }>;
  };
  weather: {
    source: 'ward' | 'pilot'; wardName: string | null; fetchedAt: string | null; totalRainMm: number;
    hours: Array<{ hour: string; precipMm: number; precipProb: number; tempC: number }>;
  };
}

interface LiveData {
  live: {
    available?: boolean; currentSpeed: number | null; freeFlowSpeed: number | null; slowerPct: number | null;
    roadClass: string | null; confidence: number | null; summary: string;
  };
  profile24h: Array<{ hour: number; congestionPct: number; isCurrentHour: boolean; isEstimated?: boolean }>;
  dayType: string;
  source: string;
  unavailable?: boolean;
}

type Loaded<T> = { issueId: string; data: T | null; error: string | null; loadedAt: number };

const C = {
  ink: '#293732', muted: '#65736B', teal: '#355858', tealSoft: '#A9C4C1', line: '#DDDCD3',
  amber: '#C08A3E', red: '#B76F60', card: '#FFFFFF', wash: '#FAF9F5',
};

const FACTOR_ROWS: Array<{ key: 's' | 'e' | 'v' | 'u' | 'p'; label: string; weight: number; basis: string }> = [
  { key: 's', label: 'Severity', weight: PRIORITY_CONFIG.weights.severity, basis: 'category, size, lane position' },
  { key: 'e', label: 'Exposure', weight: PRIORITY_CONFIG.weights.exposure, basis: 'road class, lanes, traffic congestion, buses' },
  { key: 'v', label: 'Vulnerability', weight: PRIORITY_CONFIG.weights.vulnerability, basis: 'schools/hospitals, dark streetlights' },
  { key: 'u', label: 'Usability', weight: PRIORITY_CONFIG.weights.usability, basis: 'share of road blocked, sole access' },
  { key: 'p', label: 'Persistence', weight: PRIORITY_CONFIG.weights.persistence, basis: 'time open vs SLA, recurrences' },
];

const MISSING_LABELS: Record<string, string> = {
  sizeClass: 'size', lanePosition: 'lane position', roadClass: 'road class', lanes: 'lane count',
  congestionR: 'traffic samples', busesPerHour: 'bus frequency', evidenceData: 'evidence',
  ageHours_or_createdAt: 'report age', ageHours: 'report age', blockedShare: 'blocked share',
  category_base_fallback: 'category severity table', recurrences: 'recurrence history',
  routingAccessData: 'alternate-route access', slaHours: 'agency SLA',
};

function useLoaded<T>(issueId: string, url: string): Loaded<T> | null {
  const [state, setState] = useState<Loaded<T> | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        const loadedAt = Date.now();
        if (!res.ok) setState({ issueId, data: null, error: body?.message || `Request failed (${res.status})`, loadedAt });
        else setState({ issueId, data: body as T, error: null, loadedAt });
      })
      .catch(() => {
        if (!cancelled) setState({ issueId, data: null, error: 'Network error', loadedAt: Date.now() });
      });
    return () => {
      cancelled = true;
    };
  }, [issueId, url]);
  return state && state.issueId === issueId ? state : null;
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#DDDCD3] space-y-3 text-xs">
      <div className="flex items-center gap-2 text-[#527B7A]">
        {icon}
        <h3 className="font-bold uppercase tracking-wider">{title}</h3>
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-[#65736B] bg-[#FAF9F5] border border-dashed border-[#DDDCD3] rounded-xl p-3">{children}</p>;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function PrioritySection({ data }: { data: ConditionsData['priority'] }) {
  const b = data.breakdown;
  if (!b) return <Empty>The priority index has not been computed for this issue yet.</Empty>;
  const core = FACTOR_ROWS.reduce((sum, r) => sum + r.weight * b[r.key], 0);
  const missing = (b.missing ?? []).map((m) => MISSING_LABELS[m] || m);
  return (
    <div className="space-y-3" data-testid="priority-calculation">
      <div className="flex items-baseline justify-between">
        <span className="text-[#65736B]">Recorded index</span>
        <span className="font-mono text-base font-bold text-[#293732]">
          {b.finalPi.toFixed(1)} <span className="text-xs font-semibold">{b.band}</span>
          {data.bandOverride && <span className="ml-2 text-[11px] text-[#B76F60]">desk override: {data.bandOverride}</span>}
        </span>
      </div>
      <table className="w-full text-[11px]">
        <thead>
          <tr className="text-[#65736B] text-left">
            <th className="font-semibold pb-1">Factor</th>
            <th className="font-semibold pb-1 text-right">Score</th>
            <th className="font-semibold pb-1 text-right">Weight</th>
            <th className="font-semibold pb-1 pl-3">Based on</th>
          </tr>
        </thead>
        <tbody>
          {FACTOR_ROWS.map((r) => (
            <tr key={r.key} className="border-t border-[#EEEDE6]">
              <td className="py-1 font-semibold text-[#293732]">{r.label}</td>
              <td className="py-1 text-right font-mono">{pct(b[r.key])}</td>
              <td className="py-1 text-right font-mono text-[#65736B]">×{r.weight.toFixed(2)}</td>
              <td className="py-1 pl-3 text-[#65736B]">{r.basis}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="font-mono text-[11px] bg-[#FAF9F5] rounded-lg p-2 text-[#293732]">
        100 × confidence {b.c.toFixed(2)} × season/rain {b.seasonMultiplier.toFixed(2)} × weighted factors {core.toFixed(2)} = {b.rawPi.toFixed(1)}
      </p>
      <ul className="space-y-1 text-[11px] text-[#293732]">
        <li>
          <b>Traffic:</b>{' '}
          {b.traffic === 'live' && typeof b.congestionR === 'number'
            ? `median TomTom congestion ${pct(b.congestionR)} over the last 14 days, used in Exposure`
            : 'no TomTom samples in the last 14 days; Exposure uses road class only'}
        </li>
        <li>
          <b>Season and rain:</b> {b.season ?? 'season'} × rain {(b.rainMultiplier ?? 1).toFixed(2)}
          {b.eventMultiplier && b.eventMultiplier !== 1 ? ` × event ${b.eventMultiplier.toFixed(2)}` : ''} (rain raises it only for water-sensitive categories)
        </li>
        {b.awaitingConfirmation && (
          <li className="text-[#9A6A2E]">
            {data.status === 'REJECTED'
              ? 'Rejected by the desk: no repair SLA runs and the overdue minimum is not applied.'
              : 'Provisional: the report awaits desk confirmation, so the overdue minimum is not applied and no repair SLA runs yet.'}
          </li>
        )}
        {b.isFloorApplied && <li className="text-[#B76F60]">Open more than 2× its SLA, so the index was raised to the minimum of {PRIORITY_CONFIG.ageFloorMinPi}.</li>}
        {b.photoEvidenceUnverified && (
          <li className="text-[#B76F60]">
            AI photo triage found no photo showing the reported issue.{' '}
            {b.isUnverifiedCapApplied ? `Held at ${PRIORITY_CONFIG.unverifiedPhotoMaxPi} pending desk review; the age minimum is not applied.` : 'The age minimum is not applied.'}
          </li>
        )}
        {missing.length > 0 && <li className="text-[#65736B]">Not recorded, so the configured default was used for: {missing.join(', ')}.</li>}
        {data.bandOverrideNote && <li className="text-[#65736B]">Override note: {data.bandOverrideNote}</li>}
      </ul>
    </div>
  );
}

function SamplesChart({ samples, windowDays, nowMs }: { samples: ConditionsData['traffic']['samples']; windowDays: number; nowMs: number }) {
  if (samples.length === 0) {
    return <Empty>No TomTom samples stored for this issue in the last {windowDays} days.</Empty>;
  }
  const W = 560, H = 140, padL = 30, padB = 18, padT = 8;
  const end = nowMs;
  const start = end - windowDays * 86400_000;
  const x = (t: number) => padL + ((t - start) / (end - start)) * (W - padL - 6);
  const y = (v: number) => padT + (1 - Math.min(100, Math.max(0, v)) / 100) * (H - padT - padB);
  const pts = samples.map((s) => ({ ...s, t: new Date(s.sampledAt).getTime() }));
  return (
    <figure className="space-y-1" data-testid="traffic-samples-chart">
      <figcaption className="text-[11px] text-[#65736B]">
        Measured % slower than free flow · {samples.length} TomTom sample{samples.length === 1 ? '' : 's'} in {windowDays} days
        {pts.some((p) => p.isSeed) ? ' · hollow points are demo samples' : ''}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Observed traffic congestion over time">
        {[0, 50, 100].map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - 6} y1={y(v)} y2={y(v)} stroke={C.line} strokeWidth={1} />
            <text x={padL - 4} y={y(v) + 3} fontSize={9} textAnchor="end" fill={C.muted}>{v}%</text>
          </g>
        ))}
        <polyline fill="none" stroke={C.tealSoft} strokeWidth={1.5} points={pts.map((p) => `${x(p.t)},${y(p.congestionPct)}`).join(' ')} />
        {pts.map((p, i) => (
          <circle key={i} cx={x(p.t)} cy={y(p.congestionPct)} r={2.6} fill={p.isSeed ? C.card : C.teal} stroke={C.teal} strokeWidth={1}>
            <title>{`${formatDateTimeIST(p.sampledAt)} — ${p.congestionPct}% congestion (${Math.round(p.currentSpeed)} of ${Math.round(p.freeFlowSpeed)} km/h)`}</title>
          </circle>
        ))}
        <text x={padL} y={H - 4} fontSize={9} fill={C.muted}>{formatDateTimeIST(new Date(start))}</text>
        <text x={W - 6} y={H - 4} fontSize={9} fill={C.muted} textAnchor="end">now</text>
      </svg>
    </figure>
  );
}

function ProfileChart({ data }: { data: LiveData }) {
  if (!data.profile24h.length) return <Empty>No 24-hour traffic profile is stored for this location.</Empty>;
  const W = 560, H = 110, padB = 16, padT = 6;
  const bw = W / 24;
  const anyEstimated = data.profile24h.some((p) => p.isEstimated);
  return (
    <figure className="space-y-1" data-testid="traffic-profile-chart">
      <figcaption className="text-[11px] text-[#65736B]">
        Typical % slower than free flow by hour ({data.dayType.toLowerCase()}, 0–100% scale) · {data.source === 'ESTIMATED' ? 'estimated baseline, not measured' : data.source === 'TOMTOM_HISTORIC' ? 'TomTom routing on this road, blended with samples' : 'built from live samples'}
        {anyEstimated && data.source !== 'ESTIMATED' ? ' · outlined bars are estimated hours' : ''}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="24-hour traffic congestion profile">
        {data.profile24h.map((p) => {
          const h = (Math.min(100, p.congestionPct) / 100) * (H - padB - padT);
          const est = Boolean(p.isEstimated);
          return (
            <rect key={p.hour} x={p.hour * bw + 1.5} y={H - padB - h} width={bw - 3} height={Math.max(1, h)} rx={2}
              fill={est ? C.wash : p.isCurrentHour ? C.amber : C.teal}
              stroke={est ? C.muted : 'none'} strokeDasharray={est ? '3 2' : undefined} strokeWidth={est ? 1 : 0}>
              <title>{`${String(p.hour).padStart(2, '0')}:00 — ${p.congestionPct}% slower than free flow${est ? ' (estimated)' : ''}`}</title>
            </rect>
          );
        })}
        {[0, 6, 12, 18, 23].map((hr) => (
          <text key={hr} x={hr * bw + bw / 2} y={H - 3} fontSize={9} textAnchor="middle" fill={C.muted}>{String(hr).padStart(2, '0')}</text>
        ))}
      </svg>
    </figure>
  );
}

function RainChart({ weather, nowMs }: { weather: ConditionsData['weather']; nowMs: number }) {
  const place = weather.source === 'ward' ? weather.wardName || 'this ward' : 'the pilot point (issue has no ward)';
  if (weather.hours.length === 0) {
    return <Empty>No stored forecast covers the next 72 hours for {place}. Rain is counted as 0 mm in the priority index until the weather job refreshes it.</Empty>;
  }
  const W = 560, H = 120, padB = 16, padT = 8;
  const dry = weather.totalRainMm === 0;
  const maxChance = Math.max(...weather.hours.map((h) => h.precipProb));
  // With no rain forecast, plot the chance of rain (0–100%) instead of empty millimetre bars.
  const value = (h: ConditionsData['weather']['hours'][number]) => (dry ? h.precipProb : h.precipMm);
  const max = dry ? 100 : Math.max(2, ...weather.hours.map((h) => h.precipMm));
  const n = weather.hours.length;
  const bw = W / n;
  const fetchedAgeH = weather.fetchedAt ? (nowMs - new Date(weather.fetchedAt).getTime()) / 3600_000 : null;
  return (
    <figure className="space-y-1" data-testid="rain-forecast-chart">
      <figcaption className="text-[11px] text-[#65736B]">
        Open-Meteo hourly forecast for {place} ·{' '}
        {dry
          ? maxChance > 0
            ? `no rain forecast in the stored ${n} hours; bars show the chance of rain (0–100%)`
            : `forecast for the stored ${n} hours`
          : `${weather.totalRainMm} mm over the stored ${n} hours (bar scale 0–${max.toFixed(1)} mm)`}
        {weather.fetchedAt && ` · fetched ${formatDateTimeIST(weather.fetchedAt)}`}
      </figcaption>
      {fetchedAgeH !== null && fetchedAgeH > 3 && (
        <p className="text-[11px] text-[#B76F60] flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" /> Forecast is {Math.round(fetchedAgeH)} hours old; it is behind the hourly refresh.
        </p>
      )}
      {dry && maxChance === 0 ? (
        <p data-testid="rain-none" className="text-[#293732] bg-[#FAF9F5] border border-[#DDDCD3] rounded-xl p-3">
          No rain expected: 0 mm and a 0% chance of rain in every stored hour, so rain adds nothing to the priority.
          Temperature {Math.min(...weather.hours.map((h) => h.tempC)).toFixed(0)}–{Math.max(...weather.hours.map((h) => h.tempC)).toFixed(0)}°C.
        </p>
      ) : (
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="72-hour rain forecast">
        {weather.hours.map((h, i) => {
          const bh = (value(h) / max) * (H - padB - padT);
          return (
            <rect key={h.hour} x={i * bw + 0.5} y={H - padB - bh} width={Math.max(1, bw - 1)} height={Math.max(value(h) > 0 ? 1 : 0, bh)} fill={dry ? C.tealSoft : C.teal}>
              <title>{`${formatDateTimeIST(h.hour)} — ${h.precipMm} mm, ${Math.round(h.precipProb)}% chance, ${h.tempC}°C`}</title>
            </rect>
          );
        })}
        {weather.hours.map((h, i) =>
          getHourIST(h.hour) === 0 ? (
            <g key={`d-${h.hour}`}>
              <line x1={i * bw} x2={i * bw} y1={padT} y2={H - padB} stroke={C.line} />
              <text x={i * bw + 2} y={H - 3} fontSize={9} fill={C.muted}>{formatDateTimeIST(h.hour).split(',')[0]}</text>
            </g>
          ) : null
        )}
      </svg>
      )}
      <p className="text-[11px] text-[#65736B]">
        CivicPulse stores forecasts, not measured rainfall, so forecast accuracy cannot be checked yet.
      </p>
    </figure>
  );
}

export function IssueConditionsPanel({ issueId }: { issueId: string }) {
  const conditions = useLoaded<ConditionsData>(issueId, `/api/issues/${issueId}/conditions`);
  const live = useLoaded<LiveData>(issueId, `/api/issues/${issueId}/traffic-live`);

  return (
    <div className="space-y-3 animate-in fade-in duration-150" data-testid="issue-conditions-panel">
      <Section icon={<Gauge className="w-4 h-4" />} title="How the priority is calculated">
        {!conditions ? <Empty>Loading recorded score…</Empty>
          : conditions.error || !conditions.data ? <Empty>Could not load the score breakdown: {conditions.error}</Empty>
          : <PrioritySection data={conditions.data.priority} />}
      </Section>

      <Section icon={<Activity className="w-4 h-4" />} title="Traffic">
        {!live ? <Empty>Loading TomTom flow…</Empty>
          : live.error || !live.data ? <Empty>Live traffic could not be loaded: {live.error}</Empty>
          : (
            <p className="text-[#293732]" data-testid="live-flow-summary">
              {live.data.live.summary}
              {live.data.live.confidence !== null && ` · TomTom confidence ${Math.round(live.data.live.confidence * 100)}%`}
              {live.data.live.roadClass && ` · ${live.data.live.roadClass}`}
            </p>
          )}
        {conditions?.data && (
          <SamplesChart samples={conditions.data.traffic.samples} windowDays={conditions.data.traffic.windowDays} nowMs={conditions.loadedAt} />
        )}
        {live?.data && <ProfileChart data={live.data} />}
      </Section>

      <Section icon={<CloudRain className="w-4 h-4" />} title="Rain forecast">
        {!conditions ? <Empty>Loading forecast…</Empty>
          : conditions.data ? <RainChart weather={conditions.data.weather} nowMs={conditions.loadedAt} />
          : <Empty>Forecast could not be loaded: {conditions.error}</Empty>}
      </Section>
    </div>
  );
}
