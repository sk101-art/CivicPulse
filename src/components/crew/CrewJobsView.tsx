"use client";

import React, { useCallback, useEffect, useState } from "react";
import { openDB } from "idb";
import {
  Camera,
  CheckCircle2,
  Clock,
  MapPin,
  Navigation,
  Play,
  AlertTriangle,
  WifiOff,
  Loader2,
} from "lucide-react";
import { CaptureCamera, type CapturedEvidence } from "@/components/evidence/CaptureCamera";
import { CREW_BLOCKED_REASONS } from "../../../config/crew";
import { formatDateTimeIST, formatTimeIST } from "@/lib/time/ist";

export interface CrewJobItem {
  assignmentId: string;
  assignmentStatus: string;
  dispatchSequence: number;
  plannedArriveAt: string | null;
  issueId: string;
  category: string;
  status: string;
  lat: number;
  lng: number;
  address: string | null;
  wardName: string | null;
  priority: number;
  band: string;
  slaDueAt: string;
  slaBreached: boolean;
  citizenPhotoUrl: string | null;
  arrivedAt: string | null;
  blockedReason: string | null;
}

interface QueuedCrewAction {
  id: string;
  url: string;
  body: Record<string, unknown>;
  createdAt: number;
}

const CREW_DB = "CivicPulseCrewDB";
const CREW_STORE = "crew_actions_queue";

async function openCrewOutbox() {
  return openDB(CREW_DB, 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(CREW_STORE)) {
        db.createObjectStore(CREW_STORE, { keyPath: "id" });
      }
    },
  });
}

async function enqueueCrewAction(url: string, body: Record<string, unknown>): Promise<number> {
  const db = await openCrewOutbox();
  await db.put(CREW_STORE, {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    url,
    body,
    createdAt: Date.now(),
  });
  const all = await db.getAll(CREW_STORE);
  return all.length;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      resolve(res.includes(",") ? res.split(",")[1] : res);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function CrewJobsView({ readOnly = false }: { readOnly?: boolean }) {
  const [jobs, setJobs] = useState<CrewJobItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);

  // Claim-fix modal state
  const [claimingJob, setClaimingJob] = useState<CrewJobItem | null>(null);
  const [claimNote, setClaimNote] = useState("");
  const [capturedEvidence, setCapturedEvidence] = useState<CapturedEvidence | null>(null);

  // Can't-fix modal state
  const [blockingJob, setBlockingJob] = useState<CrewJobItem | null>(null);
  const [blockReason, setBlockReason] = useState<string>(CREW_BLOCKED_REASONS[0].code);
  const [blockNote, setBlockNote] = useState("");

  const loadJobs = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch("/api/crew/jobs", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error?.message || data.error || "Failed to load assigned jobs");
      }
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load jobs");
    } finally {
      setLoading(false);
    }
  }, []);

  const flushOutbox = useCallback(async () => {
    if (typeof window === "undefined" || !navigator.onLine) return;
    try {
      const db = await openCrewOutbox();
      const all = ((await db.getAll(CREW_STORE)) as QueuedCrewAction[]).sort(
        (a, b) => a.createdAt - b.createdAt
      );
      setQueuedCount(all.length);
      for (const item of all) {
        try {
          const res = await fetch(item.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(item.body),
          });
          const permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
          if (res.ok || permanent) {
            await db.delete(CREW_STORE, item.id);
          }
        } catch {
          break;
        }
      }
      const remaining = await db.getAll(CREW_STORE);
      setQueuedCount(remaining.length);
      if (all.length > 0 && remaining.length < all.length) {
        await loadJobs();
      }
    } catch {
      // Ignore IndexedDB unavailable in SSR/private mode
    }
  }, [loadJobs]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const res = await fetch("/api/crew/jobs", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!cancelled) {
          if (!res.ok) {
            setError(data.error?.message || data.error || "Failed to load assigned jobs");
          } else {
            setJobs(Array.isArray(data.jobs) ? data.jobs : []);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load jobs");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
      if (!cancelled) await flushOutbox();
    }
    void init();
    const onOnline = () => void flushOutbox();
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
    };
  }, [flushOutbox]);

  async function postCrewAction(url: string, body: Record<string, unknown>) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const count = await enqueueCrewAction(url, body);
      setQueuedCount(count);
      setNotice("Offline: action queued and will sync automatically when back online.");
      return { queued: true, data: null };
    }

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error?.message || data.error || "Action failed");
    }
    return { queued: false, data };
  }

  const handleArrive = async (job: CrewJobItem) => {
    if (readOnly) return;
    setBusyJobId(job.issueId);
    setError(null);
    setNotice(null);
    try {
      const coords = await new Promise<GeolocationCoordinates>((resolve, reject) => {
        if (!navigator.geolocation) {
          reject(new Error("Geolocation is not supported on this device."));
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve(pos.coords),
          (err) => reject(new Error(err.message || "Unable to read GPS location")),
          { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
        );
      });

      const res = await postCrewAction(`/api/crew/jobs/${job.issueId}/arrive`, {
        lat: coords.latitude,
        lng: coords.longitude,
        accuracy: coords.accuracy,
      });

      if (!res.queued) {
        setNotice(`Arrival recorded (${res.data?.distanceM ?? 0} m from issue).`);
        await loadJobs();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Arrival check failed");
    } finally {
      setBusyJobId(null);
    }
  };

  const handleStart = async (job: CrewJobItem) => {
    if (readOnly) return;
    setBusyJobId(job.issueId);
    setError(null);
    setNotice(null);
    try {
      const res = await postCrewAction(`/api/crew/jobs/${job.issueId}/start`, {});
      if (!res.queued) {
        setNotice("Work started on site.");
        await loadJobs();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start work");
    } finally {
      setBusyJobId(null);
    }
  };

  const handleClaimSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimingJob || !capturedEvidence) return;
    setBusyJobId(claimingJob.issueId);
    setError(null);
    setNotice(null);
    try {
      const photoBase64 = await blobToBase64(capturedEvidence.blob);
      const res = await postCrewAction(`/api/crew/jobs/${claimingJob.issueId}/claim`, {
        note: claimNote.trim() || undefined,
        evidence: {
          photoBase64,
          mimeType: "image/jpeg",
          payload: capturedEvidence.payload,
          signature: capturedEvidence.signature,
        },
      });
      setClaimingJob(null);
      setCapturedEvidence(null);
      setClaimNote("");
      if (!res.queued) {
        setNotice("Repair claimed with signed after-photo.");
        await loadJobs();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit claim");
    } finally {
      setBusyJobId(null);
    }
  };

  const handleBlockedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockingJob) return;
    setBusyJobId(blockingJob.issueId);
    setError(null);
    setNotice(null);
    try {
      const res = await postCrewAction(`/api/crew/jobs/${blockingJob.issueId}/blocked`, {
        reason: blockReason,
        note: blockNote.trim() || undefined,
      });
      setBlockingJob(null);
      setBlockNote("");
      if (!res.queued) {
        setNotice("Reported blocked status to operations desk.");
        await loadJobs();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not report blocked status");
    } finally {
      setBusyJobId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-[#65736B]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading assigned jobs...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {queuedCount > 0 && (
        <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <span className="flex items-center gap-1.5">
            <WifiOff className="h-3.5 w-3.5" /> {queuedCount} offline action(s) queued
          </span>
          <button
            type="button"
            onClick={() => void flushOutbox()}
            className="font-semibold underline"
          >
            Sync now
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900" role="status">
          {notice}
        </div>
      )}

      {jobs.length === 0 ? (
        <div className="rounded-2xl border border-[#DDDCD3] bg-white p-6 text-center text-sm text-[#65736B]">
          No active jobs assigned right now.
        </div>
      ) : (
        jobs.map((job) => {
          const isBusy = busyJobId === job.issueId;
          const canStart = Boolean(job.arrivedAt) && job.status !== "IN_PROGRESS";
          const canClaim = job.status === "IN_PROGRESS";

          return (
            <article
              key={job.assignmentId}
              data-testid={`crew-job-${job.issueId}`}
              className="rounded-2xl border border-[#DDDCD3] bg-white p-4 shadow-sm space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-mono text-[#527B7A]">
                    <span>Stop #{job.dispatchSequence}</span>
                    {job.plannedArriveAt && (
                      <span>· ETA {formatTimeIST(job.plannedArriveAt)}</span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-[#293732]">
                    {job.category.replace(/_/g, " ")}
                  </h3>
                  <p className="text-xs text-[#65736B]">
                    {job.wardName ? `${job.wardName} · ` : ""}
                    {job.address || `${job.lat.toFixed(5)}, ${job.lng.toFixed(5)}`}
                  </p>
                </div>
                <span className="rounded-full bg-[#EAF2F0] px-2.5 py-0.5 text-[11px] font-semibold text-[#355858]">
                  {job.status.replace(/_/g, " ")}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 rounded-md bg-[#FAF9F5] px-2 py-1 text-[#65736B]">
                  <Clock className="h-3 w-3" />
                  SLA: {formatDateTimeIST(job.slaDueAt)}
                  {job.slaBreached && (
                    <strong className="text-red-700 ml-1">(Breached)</strong>
                  )}
                </span>
                {job.arrivedAt && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-emerald-800">
                    <CheckCircle2 className="h-3 w-3" /> Arrived {formatTimeIST(job.arrivedAt)}
                  </span>
                )}
                {job.blockedReason && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-amber-800">
                    <AlertTriangle className="h-3 w-3" /> Blocked: {job.blockedReason}
                  </span>
                )}
              </div>

              {job.citizenPhotoUrl && (
                <div className="overflow-hidden rounded-xl border border-[#DDDCD3]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={job.citizenPhotoUrl}
                    alt="Citizen report photo"
                    className="h-36 w-full object-cover"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${job.lat},${job.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DDDCD3] bg-[#FAF9F5] px-3 py-2 text-xs font-semibold text-[#293732]"
                >
                  <Navigation className="h-3.5 w-3.5" /> Navigate
                </a>

                {!readOnly && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleArrive(job)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#355858] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    {job.arrivedAt ? "Checked in" : "I'm here"}
                  </button>
                )}

                {!readOnly && (
                  <button
                    type="button"
                    disabled={isBusy || !canStart}
                    onClick={() => void handleStart(job)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#355858] px-3 py-2 text-xs font-semibold text-[#355858] disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" /> Start work
                  </button>
                )}

                {!readOnly && (
                  <button
                    type="button"
                    disabled={isBusy || !canClaim}
                    onClick={() => {
                      setClaimingJob(job);
                      setCapturedEvidence(null);
                      setClaimNote("");
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    <Camera className="h-3.5 w-3.5" /> Claim fixed
                  </button>
                )}
              </div>

              {!readOnly && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setBlockingJob(job);
                    setBlockNote("");
                  }}
                  className="w-full rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900"
                >
                  Can&apos;t fix / report blocker
                </button>
              )}
            </article>
          );
        })
      )}

      {/* Claim Fixed Modal with Signed CaptureCamera */}
      {claimingJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl bg-white p-4 space-y-3">
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="text-sm font-bold">Claim Fixed: {claimingJob.category.replace(/_/g, " ")}</h3>
              <button type="button" onClick={() => setClaimingJob(null)} className="text-xs underline">
                Cancel
              </button>
            </div>

            {!capturedEvidence ? (
              <CaptureCamera
                role="CLAIM_FIX"
                targetCoords={{ lat: claimingJob.lat, lng: claimingJob.lng }}
                onCapture={(ev) => setCapturedEvidence(ev)}
                onCancel={() => setClaimingJob(null)}
              />
            ) : (
              <form onSubmit={handleClaimSubmit} className="space-y-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={capturedEvidence.previewUrl}
                  alt="Captured after-photo"
                  className="h-40 w-full rounded-xl object-cover border"
                />
                <textarea
                  placeholder="Optional repair note..."
                  value={claimNote}
                  onChange={(e) => setClaimNote(e.target.value)}
                  className="w-full rounded-xl border p-2 text-xs"
                  rows={2}
                />
                <button
                  type="submit"
                  disabled={busyJobId === claimingJob.issueId}
                  className="w-full rounded-xl bg-emerald-700 py-2.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  Submit Claim Fixed
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Can't Fix Modal */}
      {blockingJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleBlockedSubmit} className="w-full max-w-md rounded-2xl bg-white p-4 space-y-3">
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="text-sm font-bold">Report Blocker</h3>
              <button type="button" onClick={() => setBlockingJob(null)} className="text-xs underline">
                Cancel
              </button>
            </div>
            <label className="block text-xs font-semibold">
              Reason
              <select
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value)}
                className="mt-1 w-full rounded-xl border p-2 text-xs"
              >
                {CREW_BLOCKED_REASONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <textarea
              placeholder="Optional details..."
              value={blockNote}
              onChange={(e) => setBlockNote(e.target.value)}
              className="w-full rounded-xl border p-2 text-xs"
              rows={2}
            />
            <button
              type="submit"
              disabled={busyJobId === blockingJob.issueId}
              className="w-full rounded-xl bg-amber-600 py-2.5 text-xs font-semibold text-white"
            >
              Submit Blocker
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
