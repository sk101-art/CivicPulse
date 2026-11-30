"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, ArrowLeft } from "lucide-react";
import { scorecardToCsv, type ScorecardRow } from "@/lib/accountability/csv";

interface AccountabilityViewProps {
  agencies: ScorecardRow[];
  contractors: ScorecardRow[];
  periodDays: number;
  includeSeed: boolean;
}

function MetricTable({ title, rows }: { title: string; rows: ScorecardRow[] }) {
  return (
    <section className="rounded-2xl border border-[#DDDCD3] bg-white p-5 shadow-sm space-y-3">
      <h2 className="text-lg font-bold text-[#293732]">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-[#65736B]">No records in this period.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#DDDCD3] text-[#65736B] uppercase">
              <tr>
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 px-3">Claimed Fixes</th>
                <th className="py-2 px-3">Disputed Share</th>
                <th className="py-2 px-3">Warranty Reopen Rate</th>
                <th className="py-2 px-3">Median Days to Verified</th>
                <th className="py-2 pl-3">Open SLA Breaches</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDDCD3]/60">
              {rows.map((r) => (
                <tr key={`${r.groupType}-${r.name}`}>
                  <td className="py-2.5 pr-3 font-semibold text-[#293732]">{r.name}</td>
                  <td className="py-2.5 px-3 font-mono">{r.claimedFixes}</td>
                  <td className="py-2.5 px-3 font-mono">
                    {r.disputedSharePct !== null
                      ? `${r.disputedSharePct}%`
                      : `not enough data (${r.disputedCount + r.reopenedCount}/${r.verifiedCount + r.disputedCount + r.reopenedCount})`}
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    {r.warrantyReopenRatePct !== null
                      ? `${r.warrantyReopenRatePct}%`
                      : `not enough data (${r.reopenedCount}/${r.claimedFixes})`}
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    {r.medianDaysToVerified !== null
                      ? `${r.medianDaysToVerified} d`
                      : `not enough data (${r.verifiedCount} verified)`}
                  </td>
                  <td className="py-2.5 pl-3 font-mono">{r.openSlaBreaches}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AccountabilityView({
  agencies,
  contractors,
  periodDays,
  includeSeed,
}: AccountabilityViewProps) {
  const router = useRouter();

  const updateParams = (nextPeriod: number, nextSeed: boolean) => {
    router.push(`/accountability?period=${nextPeriod}&seed=${nextSeed ? "1" : "0"}`);
  };

  const handleDownloadCsv = () => {
    const csv = scorecardToCsv([...agencies, ...contractors]);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `civicpulse-accountability-${periodDays}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl space-y-6 bg-[#F3F2EB] p-6 text-[#293732]">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#DDDCD3] pb-4">
        <div>
          <Link
            href="/claim-gap"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#527B7A] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Claim Gap
          </Link>
          <h1 className="mt-1 text-2xl font-bold">Public Accountability Scorecard</h1>
          <p className="text-xs text-[#65736B]">
            Agency and contractor performance metrics (rates shown only when sample size n &ge; 5).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {[30, 90, 365].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => updateParams(d, includeSeed)}
              className={`rounded-xl border px-3 py-1.5 font-semibold ${
                periodDays === d
                  ? "border-[#355858] bg-[#355858] text-white"
                  : "border-[#DDDCD3] bg-white text-[#293732]"
              }`}
            >
              {d}d
            </button>
          ))}

          <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#DDDCD3] bg-white px-3 py-1.5">
            <input
              type="checkbox"
              checked={includeSeed}
              onChange={(e) => updateParams(periodDays, e.target.checked)}
            />
            <span>Include demo/seed data</span>
          </label>

          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#355858] px-3 py-1.5 font-semibold text-white"
          >
            <Download className="h-3.5 w-3.5" /> Download CSV
          </button>
        </div>
      </div>

      <MetricTable title="By Municipal Agency" rows={agencies} />
      <MetricTable title="By Contractor" rows={contractors} />

      <section className="rounded-2xl border border-[#DDDCD3] bg-white p-5 text-xs text-[#65736B] space-y-1">
        <h3 className="font-bold text-[#293732]">Metric Definitions</h3>
        <p><strong>Claimed Fixes:</strong> Issues marked repaired by desk or field crew in the selected period.</p>
        <p><strong>Disputed Share:</strong> Share of audited repairs disputed or reopened within warranty (requires n &ge; 5).</p>
        <p><strong>Warranty Reopen Rate:</strong> Share of claimed repairs that failed durability checks during warranty (requires n &ge; 5).</p>
        <p><strong>Median Days to Verified:</strong> Median calendar days from citizen report to independent citizen verification (requires n &ge; 5).</p>
        <p><strong>Open SLA Breaches:</strong> Active non-terminal issues currently past their SLA deadline.</p>
      </section>
    </main>
  );
}
