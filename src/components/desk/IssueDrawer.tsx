'use client';

import React, { useEffect, useState, useSyncExternalStore, useTransition } from 'react';
import { CommuterImpactCard } from './CommuterImpactCard';
import { createPortal } from 'react-dom';
import {
  X, AlertTriangle, Loader2, Camera, Sparkles, Shield, Users, CheckCircle2, ImageOff,
} from 'lucide-react';
import { getAllowedActions, type IssueAction } from '@/lib/issues/stateMachine';
import { Status, Band, Category } from '@prisma/client';
import Image from 'next/image';
import { CaptureCamera, type CapturedEvidence } from '@/components/evidence/CaptureCamera';
import { haversineDistanceM } from '@/lib/evidence/sign';
import {
  MAX_EVIDENCE_DISTANCE_METERS,
  MAX_GPS_ACCURACY_METERS,
  getGpsAccuracyWarning,
  getEvidenceDistanceWarning,
  isValidGpsAccuracy,
  isWithinEvidenceDistance,
} from '@/lib/evidence/locationLimits';
import { formatPriority } from '@/lib/priority';
import { formatDateTimeIST, formatDateIST } from '@/lib/time/ist';
import type { RepairWindowResult } from '@/lib/traffic/repairWindow';
import { notifyIssueUpdated } from '@/lib/map/statusPresentation';
import { IssueConditionsPanel } from '@/components/desk/IssueConditionsPanel';
import { formatDisplayId } from '@/lib/issues/displayId';

interface ActionLogEntry {
  id: string;
  actorName: string;
  action: string;
  note?: string | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  createdAt: string;
  evidenceThumbnail?: string | null;
  isAiAction?: boolean;
  engine?: string;
  flags?: string[];
}

interface PersonnelOption {
  id: string;
  name: string;
  role: string;
  contact: string;
  active: boolean;
}

interface AnalystData {
  dataContext?: {
    traffic?: string;
    deterioration?: string;
    profileSources?: string[];
    profileFetchedAt?: string | null;
  };
  summary?: string;
  reasoning?: string;
  suggestedAction?: string;
  engine?: string;
  status?: string;
  triage?: {
    result: string;
    engine: string;
    time: string;
    flags: string[];
    status: string;
  };
  fixCheck?: {
    result: string;
    engine: string;
    time: string;
    flags: string[];
    status: string;
  };
}

export interface DeskIssueItem {
  id: string;
  category: Category;
  status: Status;
  lat: number;
  lng: number;
  address?: string | null;
  priority: number;
  band: Band;
  bandOverride?: Band | null;
  bandOverrideNote?: string | null;
  handoffCount: number;
  slaDueAt: string | Date;
  slaBreached: boolean;
  createdAt: string | Date;
  agencyId?: string | null;
  agency?: {
    id: string;
    code: string;
    name: string;
    slaHours: number;
  } | null;
  ward?: {
    id: string;
    code: string;
    name: string;
  } | null;
  assignments?: Array<{
    id: string;
    status: string;
    createdAt: string | Date;
    personnel: {
      id: string;
      name: string;
      role: string;
      contact: string;
    };
  }>;
  reports?: Array<{
    id: string;
    role?: string;
    photoUrl: string;
    photoSha256?: string | null;
    gpsAccuracyM?: number | null;
    capturedAt?: string | Date | null;
    createdAt: string | Date;
    user?: {
      name?: string | null;
      email?: string | null;
    } | null;
  }>;
  _count?: {
    reports: number;
    comments: number;
  };
  isSeed?: boolean;
  needsDuplicateReview?: boolean;
  /** Name of the citizen who filed the original report (desk queue review context). */
  reporterName?: string | null;
  /** AI photo-triage findings on the original report. */
  photoFlags?: string[];
  contractorName?: string | null;
  tenderId?: string | null;
  warrantyUntil?: string | Date | null;
  lifespanDays?: number | null;
  liabilityClauseRef?: string | null;
  deteriorationRisk?: 'LOW' | 'MED' | 'HIGH' | null;
  deteriorationScore?: number | null;
  expectedDaysToWorsen?: number | null;
  isHotspot?: boolean;
  bestRepairWindow?: RepairWindowResult | null;
  actions?: Array<{
    id: string;
    action: string;
    note?: string | null;
    createdAt: string | Date;
  }>;
  escalations?: Array<{
    id: string;
    level: string;
    triggeredAt: string | Date;
    acknowledgedAt?: string | Date | null;
    note?: string | null;
    contact?: { title: string; name: string } | null;
  }>;
}

interface AgencyOption {
  id: string;
  code: string;
  name: string;
}

interface IssueDrawerProps {
  issue: DeskIssueItem | null;
  agencies?: AgencyOption[];
  onClose: () => void;
  onActionComplete: (updatedIssue?: DeskIssueItem) => void;
}

type DrawerTab =
  | 'Overview'
  | 'Evidence'
  | 'Location'
  | 'Assignment'
  | 'SLA'
  | 'AI Analysis'
  | 'Priority & Conditions'
  | 'Action History';

const subscribeToPortalRoot = () => () => {};
const getPortalRootSnapshot = () => document.body;
const getServerPortalRootSnapshot = () => null;

export function formatEvidenceCount(issue: { _count?: { reports?: number }; reports?: unknown[] }): string {
  const count = issue._count?.reports ?? issue.reports?.length ?? 0;
  if (count <= 0) return 'No evidence yet';
  return count === 1 ? '1 evidence report' : `${count} evidence reports`;
}


/** Audit-log titles. "CONFIRMED" is the legacy name for a merged citizen duplicate (no status change). */
const HISTORY_LABELS: Record<string, string> = {
  CONFIRM: 'Confirmed by desk',
  CONFIRMED: 'Duplicate report merged',
  DUPLICATE_MERGED: 'Duplicate report merged',
  REPORTED_AFTER_CLAIM: 'Reported again after repair claim',
  CREATED: 'Reported',
  CREW_ARRIVED: 'Crew arrived on site',
  CREW_BLOCKED: 'Crew reported blocker',
  START_WORK: 'Work started',
  CLAIM_FIX: 'Repair claimed',
  ASSIGN_PERSONNEL: 'Personnel assigned',
  SYSTEM_SLA: 'SLA deadline missed (found by scheduled check)',
  AI_RECAPTURE_FLAGGED: 'AI flagged a possible screen photo',
  AI_FLAGGED_CATEGORY_MISMATCH: 'AI flagged photo vs reported category',
  AI_FLAGGED_INDOOR_SCENE: 'AI flagged an indoor photo',
  AUTHORITY_FILED: 'Filed by desk',
  REJECT: 'Rejected by desk',
  REOPEN: 'Reopened by desk',
  ASSIGN_AGENCY: 'Agency assigned',
  REASSIGN_AGENCY: 'Agency reassigned',
  OVERRIDE_BAND: 'Priority band overridden',
  VERIFY_FIX: 'Repair verified',
  DISPUTE_FIX: 'Repair disputed',
  STATUS_CORRECTED: 'Status corrected',
};

function historyTitle(log: ActionLogEntry): string {
  return HISTORY_LABELS[log.action] || log.action.replace(/_/g, ' ');
}

function statusChange(log: ActionLogEntry): string | null {
  if (!log.toStatus || log.fromStatus === log.toStatus) return null;
  const fmt = (s: string) => s.replace(/_/g, ' ');
  return log.fromStatus ? `${fmt(log.fromStatus)} → ${fmt(log.toStatus)}` : `Status: ${fmt(log.toStatus)}`;
}

const ACTION_LABELS: Record<string, string> = {
  CONFIRM: 'Confirm',
  ASSIGN_AGENCY: 'Assign Agency',
  REASSIGN_AGENCY: 'Reassign Agency',
  START_WORK: 'Start Work',
  CLAIM_FIX: 'Claim Repair',
  OVERRIDE_BAND: 'Override Band',
  REJECT: 'Reject',
  REOPEN: 'Reopen',
  REOPEN_IN_WARRANTY: 'Warranty Reopen',
};

export function IssueDrawer({
  issue,
  agencies = [],
  onClose,
  onActionComplete,
}: IssueDrawerProps) {
  const portalRoot = useSyncExternalStore(
    subscribeToPortalRoot,
    getPortalRootSnapshot,
    getServerPortalRootSnapshot
  );

  const [activeTab, setActiveTab] = useState<DrawerTab>('Overview');
  const [logs, setLogs] = useState<ActionLogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [analystSummary, setAnalystSummary] = useState<AnalystData | null>(null);
  const [loadingAnalyst, setLoadingAnalyst] = useState(false);
  const [personnels, setPersonnels] = useState<PersonnelOption[]>([]);
  const [selectedPersonnelId, setSelectedPersonnelId] = useState(issue?.assignments?.[0]?.personnel?.id || '');
  const [personnelSearch, setPersonnelSearch] = useState('');
  const [personnelNote, setPersonnelNote] = useState('');
  const [assigningPersonnel, setAssigningPersonnel] = useState(false);
  const [personnelNotice, setPersonnelNotice] = useState<string | null>(null);

  const [activeForm, setActiveForm] = useState<IssueAction | null>(null);
  const [note, setNote] = useState('');
  const [selectedAgencyId, setSelectedAgencyId] = useState(issue?.agencyId || agencies[0]?.id || '');
  const [agencySearch, setAgencySearch] = useState('');
  const [reassignReason, setReassignReason] = useState('Repair quality unsatisfactory');
  const [reassignOtherReason, setReassignOtherReason] = useState('');
  const [selectedBand, setSelectedBand] = useState<Band>(issue?.bandOverride || issue?.band || 'MEDIUM');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [capturedFixEvidence, setCapturedFixEvidence] = useState<CapturedEvidence | null>(null);
  const [showFixCamera, setShowFixCamera] = useState<boolean>(false);
  const [claimConfirmStep, setClaimConfirmStep] = useState<boolean>(false);
  // Status changes with no form (Confirm, Start Work) need an explicit second click.
  const [pendingQuick, setPendingQuick] = useState<{ action: IssueAction; issueId: string } | null>(null);
  const pendingQuickAction = pendingQuick && pendingQuick.issueId === issue?.id ? pendingQuick.action : null;
  const [contractorName, setContractorName] = useState(issue?.contractorName || '');
  const [tenderId, setTenderId] = useState(issue?.tenderId || '');
  const [liabilityClauseRef, setLiabilityClauseRef] = useState(issue?.liabilityClauseRef || '');
  const [warrantyUntil, setWarrantyUntil] = useState(
    issue?.warrantyUntil ? new Date(issue.warrantyUntil).toISOString().slice(0, 10) : ''
  );
  const [escAckNote, setEscAckNote] = useState('');
  const [escAckBusy, setEscAckBusy] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  useEffect(() => {
    if (!issue) return;
    const fetchLogs = async () => {
      setLoadingLogs(true);
      try {
        const res = await fetch(`/api/issues/${issue.id}/log`);
        if (res.ok) {
          const data = await res.json();
          setLogs(data.logs || []);
        }
      } catch (err) {
        console.error('Failed to load logs', err);
      } finally {
        setLoadingLogs(false);
      }
    };

    const fetchPersonnels = async () => {
      try {
        const res = await fetch('/api/personnels');
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            const activeList = data.filter((p: PersonnelOption) => p.active !== false);
            setPersonnels(activeList);
            if (!issue.assignments?.[0]?.personnel?.id && activeList.length > 0) {
              setSelectedPersonnelId(activeList[0].id);
            }
          }
        }
      } catch (err) {
        console.error('Failed to load personnels', err);
      }
    };

    fetchLogs();
    fetchPersonnels();
  }, [issue, agencies]);

  const analystIssueId = issue?.id;
  // Fetch once per issue/tab activation. Loading state must not cancel its own request.
  useEffect(() => {
    if (!analystIssueId || activeTab !== 'AI Analysis') return;
    let cancelled = false;
    // Mark the request pending before synchronizing the selected tab with the API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoadingAnalyst(true);
    fetch(`/api/issues/${analystIssueId}/analyst`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setAnalystSummary(data);
        }
      })
      .catch((err) => console.error('Failed to load AI analysis:', err))
      .finally(() => {
        if (!cancelled) setLoadingAnalyst(false);
      });
    return () => {
      cancelled = true;
    };
  }, [analystIssueId, activeTab]);

  if (!issue || !portalRoot) return null;

  const pri = formatPriority(issue.priority);
  const effectiveBand = issue.bandOverride || issue.band || pri.band;
  const allowedActions = getAllowedActions(issue.status, 'AUTHORITY');
  const displayId = formatDisplayId(issue.id);
  const categoryLabel = (issue.category || 'POTHOLES')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
  const citizenReport =
    issue.reports?.find((r) => r.role === 'REPORT') || issue.reports?.[0];
  const claimFixReport = issue.reports?.find((r) => r.role === 'CLAIM_FIX');
  const latestReport = citizenReport;
  const photoUrl = citizenReport?.photoUrl || null;
  const claimPhotoUrl = claimFixReport?.photoUrl || null;
  const crewArrivedLog = issue.actions?.find((a) => a.action === 'CREW_ARRIVED') || null;
  const crewBlockedLog = issue.actions?.find((a) => a.action === 'CREW_BLOCKED') || null;
  const reporterDisplay =
    issue.reporterName ||
    latestReport?.user?.name ||
    (issue.reporterName === null && !latestReport ? 'Municipal desk' : 'Citizen');
  const awaitingReview = issue.status === Status.OPEN;
  const isRejected = issue.status === Status.REJECTED;
  const repairSlaHours = issue.agency?.slaHours ?? 72;
  const bandChipClass =
    effectiveBand === 'CRITICAL'
      ? 'bg-[#FCEBE6] text-[#B76F60] border-[#F5C7BD]'
      : effectiveBand === 'HIGH'
        ? 'bg-[#FBF1E3] text-[#9A6A2E] border-[#EED9B8]'
        : effectiveBand === 'MEDIUM'
          ? 'bg-[#EAF2F0] text-[#355858] border-[#D0E2DF]'
          : 'bg-[#E9ECE6] text-[#65736B] border-[#DDDCD3]';
  const statusLabel = awaitingReview ? 'Awaiting review' : issue.status.replace(/_/g, ' ');
  const currentAssignment = issue.assignments?.[0];

  const refreshLogs = async () => {
    try {
      const res = await fetch(`/api/issues/${issue.id}/log`);
      if (res.ok) {
        const data = await res.json();
        setLogs(data.logs || []);
      }
    } catch {
      // ignore
    }
  };

  const executeAction = async (
    action: IssueAction,
    extraPayload: Record<string, unknown> = {}
  ) => {
    setActionError(null);
    setActionSuccess(null);
    startTransition(async () => {
      try {
        const res = await fetch(`/api/issues/${issue.id}/actions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            note: note.trim() || undefined,
            ...extraPayload,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || data.error || `Action ${action} failed`);
        }

        setActiveForm(null);
        setNote('');
        setShowFixCamera(false);
        setCapturedFixEvidence(null);
        setActionSuccess(`Action ${ACTION_LABELS[action] || action} applied.`);
        await refreshLogs();
        notifyIssueUpdated(issue.id);
        onActionComplete(data.issue);
      } catch (err: unknown) {
        setActionError(err instanceof Error ? err.message : 'Something went wrong');
      }
    });
  };

  const handleAssignPersonnel = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (issue.status === Status.OPEN || issue.status === Status.REJECTED) {
      setActionError('Confirm this report as a real issue before assigning field personnel.');
      return;
    }
    if (!selectedPersonnelId) {
      setActionError('Please select an active field personnel member.');
      return;
    }
    setAssigningPersonnel(true);
    setActionError(null);
    setActionSuccess(null);
    setPersonnelNotice(null);
    try {
      const res = await fetch(`/api/issues/${issue.id}/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personnelId: selectedPersonnelId,
          note: personnelNote.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Failed to assign field personnel');
      }
      setPersonnelNotice(`Assigned to ${data.assignment?.personnel?.name || 'field personnel'}.`);
      setPersonnelNote('');
      await refreshLogs();
      notifyIssueUpdated(issue.id);
      onActionComplete(data.issue);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to assign personnel');
    } finally {
      setAssigningPersonnel(false);
    }
  };

  const handleActionClick = (action: IssueAction) => {
    setActionError(null);
    setActionSuccess(null);
    setClaimConfirmStep(false);
    if (action === 'CONFIRM' || action === 'START_WORK') {
      setPendingQuick({ action, issueId: issue.id });
      return;
    }
    setPendingQuick(null);
    if (action === 'ASSIGN_AGENCY' || action === 'REASSIGN_AGENCY') {
      const fallbackAgency = agencies.find((a) => a.id !== issue.agencyId)?.id || agencies[0]?.id || '';
      setSelectedAgencyId(action === 'REASSIGN_AGENCY' ? fallbackAgency : (issue.agencyId || fallbackAgency));
      setAgencySearch('');
      setReassignReason('Repair quality unsatisfactory');
      setReassignOtherReason('');
    }
    if (action === 'OVERRIDE_BAND') {
      setSelectedBand(effectiveBand);
    }
    if (action === 'CLAIM_FIX') {
      setContractorName(issue.contractorName || issue.agency?.name || '');
      setTenderId(issue.tenderId || '');
    }
    setActiveTab('Overview');
    setActiveForm(action);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeForm) return;

    if (activeForm === 'ASSIGN_AGENCY') {
      if (!selectedAgencyId) {
        setActionError('Please select an agency');
        return;
      }
      await executeAction('ASSIGN_AGENCY', { agencyId: selectedAgencyId });
      return;
    }

    if (activeForm === 'REASSIGN_AGENCY') {
      if (!selectedAgencyId) {
        setActionError('Please select a new agency or contractor.');
        return;
      }
      if (!reassignReason.trim() || (reassignReason === 'Other' && !reassignOtherReason.trim())) {
        setActionError('A reassignment reason is required.');
        return;
      }
      setActionError(null);
      setActionSuccess(null);
      startTransition(async () => {
        try {
          const res = await fetch(`/api/issues/${issue.id}/reassign`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              agencyId: selectedAgencyId,
              reason: reassignReason,
              otherReason: reassignReason === 'Other' ? reassignOtherReason.trim() : undefined,
              note: note.trim() || undefined,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.message || data.error || 'Failed to reassign agency');
          }
          setActiveForm(null);
          setNote('');
          setReassignOtherReason('');
          setActionSuccess(`Work order reassigned to ${data.issue?.agency?.name || 'selected agency'}.`);
          await refreshLogs();
          notifyIssueUpdated(issue.id);
          onActionComplete(data.issue);
        } catch (err: unknown) {
          setActionError(err instanceof Error ? err.message : 'Failed to reassign agency');
        }
      });
      return;
    }

    if (activeForm === 'OVERRIDE_BAND') {
      if (!note.trim()) {
        setActionError('A written explanation is required to override the priority band.');
        return;
      }
      await executeAction('OVERRIDE_BAND', { overrideBand: selectedBand });
      return;
    }

    if (activeForm === 'REJECT' || activeForm === 'REOPEN' || activeForm === 'REOPEN_IN_WARRANTY') {
      if (!note.trim()) {
        setActionError(`A written reason note is required for ${ACTION_LABELS[activeForm] || activeForm}.`);
        return;
      }
      await executeAction(activeForm);
      return;
    }

    if (activeForm === 'CLAIM_FIX') {
      if (!capturedFixEvidence) {
        setActionError('Claiming a repair requires capturing or uploading a signed repair photograph first.');
        return;
      }
      const claimDistM = Math.round(
        haversineDistanceM(
          issue.lat,
          issue.lng,
          capturedFixEvidence.payload.lat,
          capturedFixEvidence.payload.lng
        )
      );
      if (!isValidGpsAccuracy(capturedFixEvidence.payload.accuracy)) {
        setActionError(
          `GPS accuracy (± ${Math.round(capturedFixEvidence.payload.accuracy)}m) exceeds the ${MAX_GPS_ACCURACY_METERS}m limit. Retake the repair photo in an open area.`
        );
        return;
      }
      if (!isWithinEvidenceDistance(claimDistM)) {
        setActionError(
          `Repair photo was captured ${claimDistM}m from the issue location (maximum ${MAX_EVIDENCE_DISTANCE_METERS}m). Move closer and retake.`
        );
        return;
      }
      if (!claimConfirmStep) {
        setActionError(null);
        setClaimConfirmStep(true);
        return;
      }
      const photoBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(capturedFixEvidence.blob);
        reader.onloadend = () => {
          const res = (reader.result as string).split(',')[1];
          resolve(res);
        };
        reader.onerror = reject;
      });
      setClaimConfirmStep(false);
      await executeAction('CLAIM_FIX', {
        evidence: {
          photoBase64,
          payload: capturedFixEvidence.payload,
          signature: capturedFixEvidence.signature,
          mimeType: 'image/jpeg',
        },
        contractorName: contractorName.trim() || undefined,
        tenderId: tenderId.trim() || undefined,
        liabilityClauseRef: liabilityClauseRef.trim() || undefined,
        warrantyUntil: warrantyUntil ? new Date(warrantyUntil).toISOString() : undefined,
      });
      return;
    }

    await executeAction(activeForm);
  };

  const tabs: DrawerTab[] = [
    'Overview',
    'Evidence',
    'Location',
    'Assignment',
    'SLA',
    'AI Analysis',
    'Priority & Conditions',
    'Action History',
  ];

  return createPortal((
    <div
      className="fixed inset-0 z-[60] overflow-hidden bg-black/40 backdrop-blur-[2px] flex justify-end animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-[#F3F2EB] border-l border-[#DDDCD3] flex flex-col h-full shadow-[0_20px_50px_rgba(0,0,0,0.25)] animate-in slide-in-from-right duration-200"
        data-testid="issue-drawer"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="p-5 px-6 border-b border-[#DDDCD3] flex items-center justify-between bg-[#FFFFFF] shadow-sm">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-xl font-mono font-bold text-[#293732] tracking-tight">
              {displayId}
            </h2>
            {issue.isSeed && (
              <span data-testid="seed-tag" className="px-2 py-0.5 rounded-md bg-[#F3F2EB] border border-[#DDDCD3] text-[10px] font-semibold uppercase tracking-wide text-[#65736B]">
                Seed data
              </span>
            )}
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-[#E9ECE6] text-[#293732] border border-[#DDDCD3]">
                {categoryLabel}
              </span>
              <span
                data-testid="drawer-band-chip"
                title={awaitingReview ? 'Provisional until the desk confirms the report' : undefined}
                className={`text-xs font-semibold px-2.5 py-0.5 rounded-md border ${bandChipClass}`}
              >
                {awaitingReview ? 'Provisional · ' : ''}{effectiveBand} Priority
              </span>
              {isRejected && (
                <span data-testid="rejected-chip" className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-[#FCEBE6] text-[#B76F60] border border-[#F5C7BD]">
                  Rejected
                </span>
              )}
              {awaitingReview && (
                <span data-testid="awaiting-review-chip" className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-[#FBF1E3] text-[#9A6A2E] border border-[#EED9B8]">
                  Awaiting review
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#E9ECE6] hover:bg-[#DDDCD3] text-[#65736B] hover:text-[#293732] flex items-center justify-center transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.05)] cursor-pointer"
            data-testid="close-drawer-button"
            aria-label="Close drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Layout: Left Nav + Main Content */}
        <div className="flex-1 flex overflow-hidden">
          {/* Left Vertical Tabs */}
          <div className="w-40 border-r border-[#DDDCD3] bg-[#E9ECE6]/60 p-3 space-y-1 shrink-0 overflow-y-auto">
            {tabs.map((tab) => {
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab);
                    if (tab !== 'Overview') setActiveForm(null);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 cursor-pointer ${
                    isActive
                      ? 'bg-[#FFFFFF] text-[#293732] font-semibold shadow-[0_2px_6px_rgba(41,55,50,0.06)] border border-[#DDDCD3]'
                      : 'text-[#65736B] hover:bg-[#FFFFFF]/50 hover:text-[#293732]'
                  }`}
                >
                  {tab}
                </button>
              );
            })}
          </div>

          {/* Right Main Content Panel */}
          <div className="flex-1 p-6 overflow-y-auto space-y-5 bg-[#F3F2EB]">
            {/* Error / Success banners */}
            {actionError && (
              <div className="p-3.5 rounded-xl bg-[#FCEBE6] border border-[#F5C7BD] text-[#B76F60] text-xs flex items-center gap-2 animate-in fade-in duration-150">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}
            {(actionSuccess || personnelNotice) && (
              <div className="p-3.5 rounded-xl bg-[#EBF3ED] border border-[#CDE3D2] text-[#537C60] text-xs flex items-center gap-2 animate-in fade-in duration-150">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{actionSuccess || personnelNotice}</span>
              </div>
            )}

            {/* TAB: Overview */}
            {activeTab === 'Overview' && (
              <div className="space-y-5 animate-in fade-in duration-150">
                {awaitingReview && (
                  <section
                    data-testid="review-gate-banner"
                    className="bg-[#FBF1E3] rounded-2xl p-4 border border-[#EED9B8] space-y-2 text-xs text-[#293732]"
                  >
                    <p className="font-semibold text-[#9A6A2E] uppercase tracking-wider text-[11px]">Awaiting desk review</p>
                    <p>
                      This citizen report is not yet a recognised issue. Confirm it only if the evidence shows a real problem:
                      confirming makes it visible on public maps, starts the {repairSlaHours}-hour repair SLA and allows field
                      assignment. Until then it stays private, no SLA runs and its priority is provisional.
                    </p>
                    {((issue.photoFlags?.length ?? 0) > 0 || issue.needsDuplicateReview) && (
                      <ul className="space-y-1">
                        {(issue.photoFlags ?? []).map((flag) => (
                          <li key={flag} className="flex items-start gap-1.5 text-[#B76F60]">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> {flag}
                          </li>
                        ))}
                        {issue.needsDuplicateReview && (
                          <li className="flex items-start gap-1.5 text-[#B76F60]">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> Flagged for duplicate or evidence review
                          </li>
                        )}
                      </ul>
                    )}
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        data-testid="review-confirm"
                        onClick={() => handleActionClick('CONFIRM')}
                        className="px-3 py-1.5 rounded-lg bg-[#355858] hover:bg-[#293732] text-white font-semibold cursor-pointer"
                      >
                        Confirm as real issue
                      </button>
                      <button
                        type="button"
                        data-testid="review-reject"
                        onClick={() => handleActionClick('REJECT')}
                        className="px-3 py-1.5 rounded-lg border border-[#F5C7BD] bg-white text-[#B76F60] hover:bg-[#FCEBE6] font-semibold cursor-pointer"
                      >
                        Reject report
                      </button>
                    </div>
                  </section>
                )}
                {!awaitingReview && <CommuterImpactCard issueId={issue.id} />}
                <div className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#DDDCD3] shadow-[0_4px_16px_rgba(41,55,50,0.04)] space-y-4">
                  <div className={claimPhotoUrl ? 'grid grid-cols-2 gap-2' : ''}>
                    <div className="relative w-full h-48 rounded-xl overflow-hidden border border-[#DDDCD3] bg-[#E9ECE6]">
                      {photoUrl ? (
                        <Image src={photoUrl} alt="Citizen defect evidence" fill className="object-cover" />
                      ) : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-[#65736B]" role="status">
                          <ImageOff className="w-6 h-6" aria-hidden="true" />
                          <span>No evidence photo submitted</span>
                        </div>
                      )}
                      <div className="absolute top-2.5 right-2.5 bg-black/60 backdrop-blur-md px-2.5 py-1 rounded-md text-[10px] font-mono text-white flex items-center gap-1.5">
                        <Shield className="w-3 h-3 text-[#527B7A]" />
                        {claimPhotoUrl ? 'Report' : formatEvidenceCount(issue)}
                      </div>
                    </div>
                    {claimPhotoUrl && (
                      <div className="relative w-full h-48 rounded-xl overflow-hidden border border-[#DDDCD3] bg-[#E9ECE6]">
                        <Image src={claimPhotoUrl} alt="Crew repair claim photo" fill className="object-cover" />
                        <div className="absolute top-2.5 right-2.5 bg-emerald-900/75 backdrop-blur-md px-2.5 py-1 rounded-md text-[10px] font-mono text-white">
                          Claimed Fix
                        </div>
                      </div>
                    )}
                  </div>

                  {(crewArrivedLog || crewBlockedLog) && (
                    <div className="rounded-xl border border-[#DDDCD3] bg-[#FAF9F5] p-3 text-xs space-y-1">
                      {crewArrivedLog && (
                        <div className="text-[#355858]">
                          <strong>Crew arrived:</strong> {formatDateIST(crewArrivedLog.createdAt)}
                        </div>
                      )}
                      {crewBlockedLog && (
                        <div className="text-[#92400E]">
                          <strong>Crew blocker:</strong> {crewBlockedLog.note || 'Reported blocked'}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Metadata key-value list */}
                  <div className="space-y-3 pt-1 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-[#DDDCD3]/60">
                      <span className="text-[#65736B] font-medium">Status</span>
                      <span className="rounded-lg bg-[#E9ECE6] border border-[#DDDCD3] px-2.5 py-1 text-xs font-semibold text-[#293732]">
                        {statusLabel}
                      </span>
                    </div>

                    <div className="flex items-center justify-between py-1.5 border-b border-[#DDDCD3]/60">
                      <span className="text-[#65736B] font-medium">Reported by</span>
                      <span className="font-medium text-[#293732]">{reporterDisplay}</span>
                    </div>

                    <div className="flex items-center justify-between py-1.5 border-b border-[#DDDCD3]/60">
                      <span className="text-[#65736B] font-medium">Assigned Personnel</span>
                      <span className="font-medium text-[#293732]">
                        {currentAssignment?.personnel
                          ? `${currentAssignment.personnel.name} (${currentAssignment.personnel.role})`
                          : 'Unassigned'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between py-1.5 border-b border-[#DDDCD3]/60">
                      <span className="text-[#65736B] font-medium">Reported on</span>
                      <span className="font-medium text-[#293732] font-mono">
                        {formatDateTimeIST(issue.createdAt)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between py-1.5">
                      <span className="text-[#65736B] font-medium">Location</span>
                      <span className="font-medium text-[#293732] text-right">
                        {issue.address || `${issue.lat.toFixed(4)}, ${issue.lng.toFixed(4)}`}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Inline Action Forms */}
                {activeForm && (
                  <form
                    onSubmit={handleFormSubmit}
                    className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#527B7A] shadow-md space-y-4 animate-in fade-in slide-in-from-bottom-2 duration-150"
                  >
                    <div className="flex items-center justify-between border-b border-[#DDDCD3] pb-2">
                      <span className="text-xs font-semibold text-[#293732] uppercase tracking-wider">
                        Action: {ACTION_LABELS[activeForm] || activeForm.replace(/_/g, ' ')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveForm(null)}
                        className="text-xs text-[#65736B] hover:text-[#293732] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    {activeForm === 'ASSIGN_AGENCY' && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-[#293732] block">Select Agency</label>
                        {agencies.length === 0 ? (
                          <p className="text-xs text-[#B76F60]">No agencies available in directory.</p>
                        ) : (
                          <select
                            value={selectedAgencyId}
                            onChange={(e) => setSelectedAgencyId(e.target.value)}
                            className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl px-3 py-2 text-xs font-medium text-[#293732] shadow-inner focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                          >
                            <option value="">-- Choose Agency --</option>
                            {agencies.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name} ({a.code})
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}

                    {activeForm === 'REASSIGN_AGENCY' && (
                      <div className="space-y-3">
                        <div className="p-2.5 rounded-xl bg-[#FAF9F5] border border-[#DDDCD3] text-[11px] flex items-center justify-between">
                          <span className="text-[#65736B]">Current Agency / Contractor</span>
                          <span className="font-semibold text-[#293732]">
                            {issue.agency ? `${issue.agency.name} (${issue.agency.code})` : 'Unassigned'}
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-[#293732] block">Search &amp; Select New Agency</label>
                          <input
                            type="text"
                            value={agencySearch}
                            onChange={(e) => setAgencySearch(e.target.value)}
                            placeholder="Filter agencies by name or code..."
                            className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl px-3 py-1.5 text-xs text-[#293732] focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                          />
                          <select
                            value={selectedAgencyId}
                            onChange={(e) => setSelectedAgencyId(e.target.value)}
                            data-testid="reassign-agency-select"
                            className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl px-3 py-2 text-xs font-medium text-[#293732] shadow-inner focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                          >
                            <option value="">-- Choose New Agency --</option>
                            {agencies
                              .filter((a) => {
                                const q = agencySearch.trim().toLowerCase();
                                return !q || a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q);
                              })
                              .map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name} ({a.code})
                                </option>
                              ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-[#293732] block">Reassignment Reason (Required)</label>
                          <select
                            value={reassignReason}
                            onChange={(e) => setReassignReason(e.target.value)}
                            data-testid="reassign-reason-select"
                            className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl px-3 py-2 text-xs font-medium text-[#293732] focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                          >
                            <option value="Repair quality unsatisfactory">Repair quality unsatisfactory</option>
                            <option value="Contractor failed to meet requirements">Contractor failed to meet requirements</option>
                            <option value="SLA breach">SLA breach</option>
                            <option value="Insufficient repair evidence">Insufficient repair evidence</option>
                            <option value="Original agency unavailable">Original agency unavailable</option>
                            <option value="Repeated repair failure">Repeated repair failure</option>
                            <option value="Incorrect original assignment">Incorrect original assignment</option>
                            <option value="Other">Other</option>
                          </select>
                          {reassignReason === 'Other' && (
                            <input
                              type="text"
                              value={reassignOtherReason}
                              onChange={(e) => setReassignOtherReason(e.target.value)}
                              placeholder="Specify reassignment reason..."
                              className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl px-3 py-2 text-xs text-[#293732] focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                            />
                          )}
                        </div>
                      </div>
                    )}

                    {activeForm === 'OVERRIDE_BAND' && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[11px] p-2 rounded-lg bg-[#FAF9F5] border border-[#DDDCD3]">
                          <span className="text-[#65736B]">Current Effective Band</span>
                          <span className="font-bold text-[#293732]">{effectiveBand}</span>
                        </div>
                        <label className="text-xs font-medium text-[#293732] block">Target Priority Band</label>
                        <div className="grid grid-cols-4 gap-2">
                          {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as Band[]).map((b) => (
                            <button
                              key={b}
                              type="button"
                              onClick={() => setSelectedBand(b)}
                              className={`py-2 text-xs font-semibold rounded-xl border transition-all cursor-pointer ${
                                selectedBand === b
                                  ? 'bg-[#355858] text-white border-[#355858] shadow-sm'
                                  : 'bg-[#E9ECE6] text-[#293732] border-[#DDDCD3]'
                              }`}
                            >
                              {b}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {activeForm === 'CLAIM_FIX' && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                          <div>
                            <label className="text-xs font-medium text-[#65736B] block mb-1">
                              Contractor / Agency {issue.contractorName ? '(Assigned)' : ''}
                            </label>
                            <input
                              type="text"
                              value={contractorName}
                              readOnly={Boolean(issue.contractorName)}
                              onChange={(e) => setContractorName(e.target.value)}
                              placeholder={issue.agency?.name || 'Assigned agency or contractor'}
                              className={`w-full px-3 py-2 rounded-xl border border-[#DDDCD3] text-[#293732] text-xs focus:outline-none focus:ring-1 focus:ring-[#527B7A] ${
                                issue.contractorName ? 'bg-[#FAF9F5] text-[#65736B]' : 'bg-[#E9ECE6]'
                              }`}
                            />
                          </div>
                          <div>
                            <label className="text-xs font-medium text-[#65736B] block mb-1">
                              Work Order / Tender ID {issue.tenderId ? '(Assigned)' : ''}
                            </label>
                            <input
                              type="text"
                              value={tenderId}
                              readOnly={Boolean(issue.tenderId)}
                              onChange={(e) => setTenderId(e.target.value)}
                              placeholder="Optional work order reference"
                              className={`w-full px-3 py-2 rounded-xl border border-[#DDDCD3] text-[#293732] text-xs focus:outline-none focus:ring-1 focus:ring-[#527B7A] ${
                                issue.tenderId ? 'bg-[#FAF9F5] text-[#65736B]' : 'bg-[#E9ECE6]'
                              }`}
                            />
                          </div>
                          <div>
                            <label className="text-xs font-medium text-[#65736B] block mb-1">
                              Liability Clause Ref (Optional)
                            </label>
                            <input
                              type="text"
                              value={liabilityClauseRef}
                              onChange={(e) => setLiabilityClauseRef(e.target.value)}
                              placeholder="e.g. Tender §14.2 DLP"
                              className="w-full px-3 py-2 rounded-xl border border-[#DDDCD3] bg-[#E9ECE6] text-[#293732] text-xs focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                            />
                          </div>
                          <div>
                            <label className="text-xs font-medium text-[#65736B] block mb-1">
                              Warranty Until (Optional)
                            </label>
                            <input
                              type="date"
                              value={warrantyUntil}
                              onChange={(e) => setWarrantyUntil(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-[#DDDCD3] bg-[#E9ECE6] text-[#293732] text-xs focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                            />
                          </div>
                        </div>

                        {showFixCamera ? (
                          <div className="border border-[#DDDCD3] rounded-xl overflow-hidden p-2 bg-[#E9ECE6]">
                            <CaptureCamera
                              role="CLAIM_FIX"
                              targetCoords={{ lat: issue.lat, lng: issue.lng }}
                              onCapture={(ev) => {
                                setCapturedFixEvidence(ev);
                                setShowFixCamera(false);
                                setClaimConfirmStep(false);
                              }}
                              onCancel={() => setShowFixCamera(false)}
                            />
                          </div>
                        ) : capturedFixEvidence ? (
                          <div className="rounded-xl border border-[#527B7A]/40 bg-[#FAF9F5] p-3 space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-[#537C60] flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4" />
                                Repair Evidence Attached (ECDSA Signed)
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowFixCamera(true);
                                  setClaimConfirmStep(false);
                                }}
                                className="text-[11px] font-semibold text-[#527B7A] hover:underline cursor-pointer"
                              >
                                Retake / Replace
                              </button>
                            </div>
                            <div className="relative w-full h-36 rounded-lg overflow-hidden border border-[#DDDCD3]">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={capturedFixEvidence.previewUrl}
                                alt="Repair completion preview"
                                className="w-full h-full object-cover"
                              />
                            </div>
                            {(() => {
                              const claimDistM = Math.round(
                                haversineDistanceM(
                                  issue.lat,
                                  issue.lng,
                                  capturedFixEvidence.payload.lat,
                                  capturedFixEvidence.payload.lng
                                )
                              );
                              const accWarn = getGpsAccuracyWarning(capturedFixEvidence.payload.accuracy);
                              const distWarn = getEvidenceDistanceWarning(claimDistM);
                              const accValid = isValidGpsAccuracy(capturedFixEvidence.payload.accuracy);
                              const distValid = isWithinEvidenceDistance(claimDistM);
                              return (
                                <div className="space-y-1.5 text-[11px]">
                                  <div className="flex items-center justify-between text-[#65736B] font-mono">
                                    <span>GPS Accuracy: ± {capturedFixEvidence.payload.accuracy.toFixed(1)} m</span>
                                    <span>Distance: {claimDistM} m</span>
                                  </div>
                                  {(!accValid || !distValid) && (
                                    <div className="p-2 rounded-lg bg-[#FBF1EF] border border-[#EAC8C1] text-[#B76F60]">
                                      {!accValid
                                        ? `GPS accuracy (± ${Math.round(capturedFixEvidence.payload.accuracy)} m) exceeds ${MAX_GPS_ACCURACY_METERS} m. Retry location.`
                                        : `Captured ${claimDistM} m from issue (maximum ${MAX_EVIDENCE_DISTANCE_METERS} m). Move closer and retake.`}
                                    </div>
                                  )}
                                  {accValid && accWarn && (
                                    <div className="p-2 rounded-lg bg-[#FDF7F0] border border-[#F2DFCA] text-[#8A5A2B]">
                                      {accWarn}
                                    </div>
                                  )}
                                  {distValid && distWarn && (
                                    <div className="p-2 rounded-lg bg-[#FDF7F0] border border-[#F2DFCA] text-[#8A5A2B]">
                                      {distWarn}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setShowFixCamera(true)}
                            data-testid="claim-fix-capture-btn"
                            className="w-full py-2.5 px-3 rounded-xl border border-dashed border-[#527B7A] bg-[#D4E3DF]/30 text-[#355858] text-xs font-medium flex items-center justify-center gap-2 hover:bg-[#D4E3DF]/50 transition-colors cursor-pointer"
                          >
                            <Camera className="w-4 h-4" />
                            <span>Capture or Upload Repair Photo Proof (Required)</span>
                          </button>
                        )}

                        {claimConfirmStep && capturedFixEvidence && (
                          <div className="p-3.5 rounded-xl bg-[#FAF9F5] border border-[#527B7A] space-y-2 text-xs">
                            <div className="font-bold text-[#355858] uppercase tracking-wider text-[10px]">
                              Confirm Repair Claim Submission
                            </div>
                            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                              <span className="text-[#65736B]">Issue:</span>
                              <span className="font-mono font-semibold text-[#293732]">{displayId}</span>
                              <span className="text-[#65736B]">Location:</span>
                              <span className="text-[#293732] truncate">{issue.address || `${issue.lat.toFixed(4)}, ${issue.lng.toFixed(4)}`}</span>
                              <span className="text-[#65736B]">Agency / Contractor:</span>
                              <span className="text-[#293732]">{contractorName || issue.agency?.name || 'Municipal Crew'}</span>
                              <span className="text-[#65736B]">Work Order:</span>
                              <span className="font-mono text-[#293732]">{tenderId || '—'}</span>
                              <span className="text-[#65736B]">Next State:</span>
                              <span className="font-semibold text-[#527B7A]">Awaiting Citizen Verification</span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-[#293732] block">
                        {activeForm === 'CLAIM_FIX'
                          ? 'Resolution Notes (Optional)'
                          : activeForm === 'OVERRIDE_BAND' || activeForm === 'REJECT' || activeForm === 'REOPEN' || activeForm === 'REOPEN_IN_WARRANTY'
                          ? 'Reason Note (Required)'
                          : 'Officer Notes (Optional)'}
                      </label>
                      <textarea
                        rows={2}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Add operational notes..."
                        className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl p-2.5 text-xs text-[#293732] focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                      />
                    </div>

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setActiveForm(null)}
                        className="px-4 py-2 rounded-xl bg-[#E9ECE6] text-[#293732] hover:bg-[#DDDCD3] text-xs font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isPending}
                        data-testid="drawer-confirm-action-btn"
                        className="px-5 py-2 rounded-xl bg-[#355858] text-white font-medium text-xs shadow-md hover:bg-[#293732] transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        {activeForm === 'CLAIM_FIX' && !claimConfirmStep
                          ? 'Review & Confirm Claim'
                          : activeForm === 'CLAIM_FIX' && claimConfirmStep
                            ? 'Submit Repair Claim'
                            : 'Confirm Action'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {/* TAB: Evidence */}
            {activeTab === 'Evidence' && (
              <div className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#DDDCD3] space-y-4 animate-in fade-in duration-150">
                <h3 className="text-xs font-bold uppercase text-[#65736B] tracking-wider">
                  Cryptographic Proof &amp; Sensor Telemetry
                </h3>
                <div className="space-y-2 text-xs font-mono text-[#293732]">
                  <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                    <span>Evidence Count</span>
                    <span className="font-bold text-[#355858]">{formatEvidenceCount(issue)}</span>
                  </div>
                  <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                    <span>Algorithm</span>
                    <span className="font-bold text-[#527B7A]">ECDSA P-256 (SHA-256)</span>
                  </div>
                  <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                    <span>GPS Accuracy</span>
                    <span>
                      {typeof latestReport?.gpsAccuracyM === 'number'
                        ? `± ${latestReport.gpsAccuracyM.toFixed(1)} meters`
                        : '—'}
                    </span>
                  </div>
                  <div className="p-3 bg-[#E9ECE6] rounded-xl break-all">
                    <span className="block text-[#65736B] text-[10px] uppercase mb-1">Photo SHA-256 Digest</span>
                    <span>{latestReport?.photoSha256 || '—'}</span>
                  </div>
                </div>
              </div>
            )}

            {/* TAB: Location */}
            {activeTab === 'Location' && (
              <div className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#DDDCD3] space-y-3 text-xs animate-in fade-in duration-150">
                <h3 className="text-xs font-bold uppercase text-[#65736B] tracking-wider">
                  Cartographic Coordinates
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 bg-[#E9ECE6] rounded-xl">
                    <span className="text-[#65736B] block text-[10px] uppercase">Latitude</span>
                    <span className="font-mono font-bold text-sm">{issue.lat.toFixed(6)}° N</span>
                  </div>
                  <div className="p-3 bg-[#E9ECE6] rounded-xl">
                    <span className="text-[#65736B] block text-[10px] uppercase">Longitude</span>
                    <span className="font-mono font-bold text-sm">{issue.lng.toFixed(6)}° E</span>
                  </div>
                </div>
                <div className="p-3 bg-[#E9ECE6] rounded-xl space-y-1">
                  <span className="text-[#65736B] block text-[10px] uppercase">Ward &amp; Address</span>
                  <p className="font-semibold text-[#293732]">
                    {issue.ward ? `${issue.ward.name} (${issue.ward.code})` : 'Jurisdiction Pending'} — {issue.address || 'Coordinates recorded'}
                  </p>
                </div>
              </div>
            )}

            {/* TAB: Assignment (Agency + Personnel!) */}
            {activeTab === 'Assignment' && (
              <div className="space-y-4 animate-in fade-in duration-150">
                <div className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#DDDCD3] space-y-3 text-xs">
                  <h3 className="text-xs font-bold uppercase text-[#65736B] tracking-wider">
                    Agency &amp; Contractor Assignment
                  </h3>
                  <div className="space-y-2">
                    <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                      <span className="text-[#65736B]">Agency</span>
                      <span className="font-semibold text-[#293732]">
                        {issue.agency?.name || 'Unassigned'}
                      </span>
                    </div>
                    <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                      <span className="text-[#65736B]">Assigned Field Personnel</span>
                      <span className="font-semibold text-[#355858]">
                        {currentAssignment?.personnel
                          ? `${currentAssignment.personnel.name} — ${currentAssignment.personnel.role}`
                          : 'Unassigned'}
                      </span>
                    </div>
                    <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                      <span className="text-[#65736B]">Contractor</span>
                      <span className="font-semibold text-[#293732]">{issue.contractorName || '—'}</span>
                    </div>
                    <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                      <span className="text-[#65736B]">Tender / Work Order</span>
                      <span className="font-mono text-[#527B7A]">{issue.tenderId || '—'}</span>
                    </div>
                  </div>
                </div>

                {/* Assign Field Personnel Card */}
                <form
                  onSubmit={handleAssignPersonnel}
                  className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#DDDCD3] space-y-3 text-xs"
                >
                  <div className="flex items-center gap-2 text-[#293732]">
                    <Users className="w-4 h-4 text-[#527B7A]" />
                    <h3 className="text-xs font-bold uppercase tracking-wider">
                      Assign Field Personnel
                    </h3>
                  </div>

                  {personnels.length === 0 ? (
                    <p className="text-xs text-[#65736B]">
                      No active field personnel found. Add officers in Field Personnel directory.
                    </p>
                  ) : (
                    <>
                      <div className="p-2.5 rounded-xl bg-[#FAF9F5] border border-[#DDDCD3] text-[11px] flex items-center justify-between">
                        <span className="text-[#65736B]">Scope</span>
                        <span className="font-semibold text-[#293732]">
                          {issue.ward ? `${issue.ward.name} (${issue.ward.code})` : 'Municipal Jurisdiction'}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={personnelSearch}
                        onChange={(e) => setPersonnelSearch(e.target.value)}
                        placeholder="Search personnel by name or role..."
                        className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl px-3 py-2 text-xs text-[#293732] focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                      />
                      <select
                        value={selectedPersonnelId}
                        onChange={(e) => setSelectedPersonnelId(e.target.value)}
                        data-testid="assign-personnel-select"
                        className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl px-3 py-2.5 text-xs font-medium text-[#293732] focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                      >
                        <option value="">-- Select Field Officer --</option>
                        {personnels
                          .filter((p) => {
                            const q = personnelSearch.trim().toLowerCase();
                            return !q || p.name.toLowerCase().includes(q) || p.role.toLowerCase().includes(q);
                          })
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} — {p.role} ({p.contact})
                            </option>
                          ))}
                      </select>

                      <input
                        type="text"
                        value={personnelNote}
                        onChange={(e) => setPersonnelNote(e.target.value)}
                        placeholder="Assignment instructions (optional)..."
                        className="w-full bg-[#E9ECE6] border border-[#DDDCD3] rounded-xl px-3 py-2 text-xs text-[#293732] focus:outline-none focus:ring-1 focus:ring-[#527B7A]"
                      />

                      <button
                        type="submit"
                        disabled={assigningPersonnel || !selectedPersonnelId || awaitingReview || isRejected}
                        data-testid="assign-personnel-submit"
                        className="w-full py-2.5 px-4 rounded-xl bg-[#355858] hover:bg-[#293732] text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {assigningPersonnel && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{currentAssignment ? 'Reassign Field Personnel' : 'Assign Field Personnel'}</span>
                      </button>
                    </>
                  )}
                </form>
              </div>
            )}

            {/* TAB: SLA */}
            {activeTab === 'SLA' && (
              <div className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#DDDCD3] space-y-3 text-xs animate-in fade-in duration-150">
                <h3 className="text-xs font-bold uppercase text-[#65736B] tracking-wider">
                  SLA &amp; Warranty Telemetry
                </h3>
                <div className="space-y-2">
                  {awaitingReview || isRejected ? (
                    <div data-testid="sla-not-started" className="p-3 bg-[#FAF9F5] border border-dashed border-[#DDDCD3] rounded-xl text-[#293732] space-y-1">
                      <p className="font-semibold">{isRejected ? 'No repair SLA: the report was rejected.' : 'Repair SLA not started.'}</p>
                      {!isRejected && (
                        <p className="text-[#65736B]">
                          The {repairSlaHours}-hour repair SLA starts when the desk confirms this report. Reported {formatDateTimeIST(issue.createdAt)}.
                        </p>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                        <span className="text-[#65736B]">SLA Deadline ({repairSlaHours} h from confirmation)</span>
                        <span className="font-mono font-semibold">{formatDateTimeIST(issue.slaDueAt)}</span>
                      </div>
                      <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                        <span className="text-[#65736B]">SLA Compliance Status</span>
                        <span className={`font-semibold ${issue.slaBreached ? 'text-[#B76F60]' : 'text-[#537C60]'}`}>
                          {issue.slaBreached ? 'Breached' : 'Within SLA Window'}
                        </span>
                      </div>
                    </>
                  )}
                  <div className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between">
                    <span className="text-[#65736B]">Warranty Until</span>
                    <span className="font-medium text-[#293732]">
                      {issue.warrantyUntil ? formatDateIST(issue.warrantyUntil) : '—'}
                    </span>
                  </div>
                  {issue.escalations && issue.escalations.length > 0 && (
                    <div className="p-3 bg-[#FAF9F5] border border-[#DDDCD3] rounded-xl space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#65736B]">
                        Escalation Chain
                      </div>
                      {issue.escalations.map((esc) => (
                        <div key={esc.id} className="space-y-1.5 border-t border-[#E5E9E3] pt-2 first:border-t-0 first:pt-0">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[#293732]">
                              {esc.level} · {esc.contact?.title || 'Escalation contact'}
                              {esc.contact?.name ? ` (${esc.contact.name})` : ''}
                            </span>
                            <span className="text-[11px] text-[#65736B]">
                              {formatDateIST(esc.triggeredAt)}
                            </span>
                          </div>
                          {esc.acknowledgedAt ? (
                            <p className="text-[11px] text-[#537C60]">
                              Acknowledged ({formatDateIST(esc.acknowledgedAt)}): {esc.note}
                            </p>
                          ) : (
                            <div className="flex gap-1.5">
                              <input
                                type="text"
                                value={escAckNote}
                                onChange={(e) => setEscAckNote(e.target.value)}
                                placeholder="Acknowledge note (pauses 72h)..."
                                className="flex-1 rounded-lg border border-[#DDDCD3] bg-white px-2 py-1 text-[11px]"
                              />
                              <button
                                type="button"
                                disabled={escAckBusy === esc.id || !escAckNote.trim()}
                                onClick={async () => {
                                  setEscAckBusy(esc.id);
                                  setActionError(null);
                                  try {
                                    const res = await fetch(`/api/escalations/${esc.id}/acknowledge`, {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ note: escAckNote.trim() }),
                                    });
                                    if (!res.ok) {
                                      const errData = await res.json().catch(() => ({}));
                                      setActionError(errData?.error?.message || 'Failed to acknowledge escalation');
                                    } else {
                                      setEscAckNote('');
                                      setActionSuccess(`Escalation ${esc.level} acknowledged (72h pause).`);
                                      onActionComplete();
                                    }
                                  } catch {
                                    setActionError('Network error acknowledging escalation.');
                                  } finally {
                                    setEscAckBusy(null);
                                  }
                                }}
                                className="rounded-lg bg-[#355858] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                              >
                                {escAckBusy === esc.id ? 'Saving...' : 'Acknowledge'}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB: Priority & Conditions — score breakdown, traffic and rain the index is computed from */}
            {activeTab === 'Priority & Conditions' && <IssueConditionsPanel issueId={issue.id} />}

            {/* TAB: AI Analysis (Real API call) */}
            {activeTab === 'AI Analysis' && (
              <div className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#DDDCD3] space-y-3 text-xs animate-in fade-in duration-150">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[#527B7A]">
                    <Sparkles className="w-4 h-4" />
                    <h3 className="font-bold uppercase tracking-wider">AI Co-Pilot &amp; Photo Triage</h3>
                  </div>
                  {analystSummary?.engine && (
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[#E9ECE6] text-[#355858]">
                      {analystSummary.engine}
                    </span>
                  )}
                </div>

                {loadingAnalyst ? (
                  <div className="py-8 text-center text-[#65736B] flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading AI assessment...
                  </div>
                ) : analystSummary ? (
                  <div className="space-y-3">
                    <p className="text-[#293732] leading-relaxed bg-[#FAF9F5] p-3 rounded-xl border border-[#E5E9E3]">
                      {analystSummary.summary || 'Assessment recorded.'}
                    </p>
                    {analystSummary.dataContext && <div className="rounded-xl border border-[#DDDCD3] p-3 text-xs text-[#65736B]">
                      <p>Traffic source: {analystSummary.dataContext.traffic ?? 'unavailable'}</p>
                      <p>Deterioration: {analystSummary.dataContext.deterioration ?? 'unavailable'}</p>
                      <p>Planning profile: {analystSummary.dataContext.profileSources?.join(', ') || 'unavailable'}</p>
                      <p>Profile last fetched: {analystSummary.dataContext.profileFetchedAt ? formatDateTimeIST(analystSummary.dataContext.profileFetchedAt) : 'unavailable'}</p>
                    </div>}
                    {analystSummary.reasoning && (
                      <div className="text-[#65736B] text-[11px]">
                        <strong className="text-[#293732]">Reasoning:</strong> {analystSummary.reasoning}
                      </div>
                    )}
                    {analystSummary.triage && (
                      <div className="p-3 bg-[#E9ECE6] rounded-xl space-y-1.5" data-testid="ai-triage-panel">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-[#293732]">Photo Triage (G1)</span>
                          <span className="font-mono text-[#527B7A]">{analystSummary.triage.engine}</span>
                        </div>
                        <div className="text-[#293732]">{analystSummary.triage.result}</div>
                        {analystSummary.triage.flags?.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {analystSummary.triage.flags.map((flag) => (
                              <span
                                key={flag}
                                className="px-2 py-0.5 rounded bg-[#FCEBE6] text-[#B76F60] border border-[#F5C7BD] text-[10px] font-semibold"
                              >
                                {flag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-[#65736B]">AI assessment unavailable for this issue yet.</p>
                )}
              </div>
            )}

            {/* TAB: Action History */}
            {activeTab === 'Action History' && (
              <div className="bg-[#FFFFFF] rounded-2xl p-5 border border-[#DDDCD3] space-y-3 text-xs animate-in fade-in duration-150">
                <h3 className="text-xs font-bold uppercase text-[#65736B] tracking-wider">
                  Audit Log &amp; State Transitions
                </h3>
                {loadingLogs ? (
                  <div className="py-8 text-center text-[#65736B] flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading audit logs...
                  </div>
                ) : logs.length === 0 ? (
                  <div className="py-6 text-center text-[#65736B]">
                    No state transitions or officer actions recorded yet.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {logs.map((log) => (
                      <div key={log.id} className="p-3 bg-[#E9ECE6] rounded-xl flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="font-semibold text-[#293732] block">
                            {historyTitle(log)}
                          </span>
                          <span className="text-[#65736B] text-[11px]">by {log.actorName}</span>
                          {statusChange(log) && (
                            <span data-testid="history-status-change" className="block text-[11px] font-mono text-[#355858]">
                              {statusChange(log)}
                            </span>
                          )}
                          {log.note && (
                            <p className="text-[#293732] italic text-[11px] mt-0.5">&quot;{log.note}&quot;</p>
                          )}
                        </div>
                        <span className="font-mono text-[#65736B] text-[10px] shrink-0">
                          {formatDateTimeIST(log.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Drawer Bottom Action Bar (State-Machine Driven!) */}
        {pendingQuickAction && (
          <div
            data-testid="quick-action-confirm"
            role="alertdialog"
            aria-label={`Confirm ${ACTION_LABELS[pendingQuickAction] || pendingQuickAction}`}
            className="px-6 py-3 border-t border-[#DDDCD3] bg-[#FAF9F5] flex flex-wrap items-center justify-between gap-2 text-xs text-[#293732]"
          >
            <span>
              {pendingQuickAction === 'CONFIRM'
                ? 'Mark this issue as confirmed by the desk? This is recorded in the audit log under your account.'
                : 'Mark field work as started? This is recorded in the audit log under your account.'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPendingQuick(null)}
                className="px-3 py-1.5 rounded-lg border border-[#DDDCD3] bg-white hover:bg-[#F3F2EB] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="quick-action-confirm-yes"
                disabled={isPending}
                onClick={() => {
                  const action = pendingQuickAction;
                  setPendingQuick(null);
                  executeAction(action);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#355858] hover:bg-[#293732] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                Yes, {(ACTION_LABELS[pendingQuickAction] || pendingQuickAction).toLowerCase()}
              </button>
            </div>
          </div>
        )}
        <div className="p-4 px-6 border-t border-[#DDDCD3] bg-[#FFFFFF] shadow-[0_-4px_12px_rgba(0,0,0,0.03)] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={awaitingReview || isRejected}
            title={awaitingReview ? 'Confirm the report before assigning field personnel' : isRejected ? 'Rejected reports cannot be assigned' : undefined}
            onClick={() => {
              setActiveTab('Assignment');
              setActiveForm(null);
            }}
            className="px-3.5 py-2 rounded-xl bg-[#FAF9F5] border border-[#DDDCD3] text-[#355858] hover:border-[#527B7A] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Users className="w-3.5 h-3.5" />
            <span>Assign Personnel</span>
          </button>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {(
              allowedActions.includes('REASSIGN_AGENCY') ||
              !(issue.status === Status.CLAIMED_FIXED || issue.status === Status.DISPUTED || issue.status === Status.REOPENED_IN_WARRANTY)
                ? allowedActions
                : [...allowedActions, 'REASSIGN_AGENCY' as IssueAction]
            ).map((action) => {
              const isPrimary = action === 'CLAIM_FIX' || action === 'CONFIRM' || action === 'START_WORK';
              const isDanger = action === 'REJECT';
              return (
                <button
                  key={action}
                  type="button"
                  disabled={isPending}
                  onClick={() => handleActionClick(action)}
                  data-testid={`action-btn-${action}`}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold active:translate-y-[1px] transition-all cursor-pointer disabled:opacity-50 ${
                    isDanger
                      ? 'bg-[#FCEBE6] border border-[#F5C7BD] text-[#B76F60] hover:bg-[#F5C7BD]/40'
                      : isPrimary
                      ? 'bg-[#355858] hover:bg-[#293732] text-white shadow-[0_2px_6px_rgba(53,88,88,0.25)]'
                      : 'bg-[#FFFFFF] border border-[#DDDCD3] text-[#293732] hover:bg-[#F3F2EB] hover:border-[#527B7A]'
                  }`}
                >
                  {ACTION_LABELS[action] || action.replace(/_/g, ' ')}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  ), portalRoot);
}
