import Link from "next/link";
import { GlobalHeader } from "@/components/layout/GlobalHeader";
import {
  PRIVACY_CONSENT_VERSION,
  RETENTION_DRAFT_DAYS,
  RETENTION_REJECTED_DAYS,
} from "../../../../config/privacy";

export const revalidate = 0;

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#F3F2EB] text-[#293732] font-body flex flex-col">
      <GlobalHeader />
      <main className="max-w-3xl mx-auto w-full px-5 py-10 space-y-6">
        <div className="space-y-2">
          <p className="text-xs font-mono uppercase tracking-wider text-[#527B7A]">
            DPDP Act 2023 Notice · Version {PRIVACY_CONSENT_VERSION}
          </p>
          <h1 className="text-3xl font-display font-bold text-[#293732]">
            CivicPulse Privacy &amp; Data Rights
          </h1>
          <p className="text-sm text-[#65736B]">
            Plain-English summary of what CivicPulse collects, why we collect it, who sees it, and how you can download or delete your data.
          </p>
        </div>

        <section className="bg-white rounded-2xl border border-[#DDDCD3] p-6 space-y-3 text-sm leading-relaxed">
          <h2 className="font-bold text-base text-[#293732]">1. What we collect</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-[#3F4E47]">
            <li><strong>Account details:</strong> Name, email address, and encrypted password hash (plus optional notification preferences or WhatsApp number if you opt in).</li>
            <li><strong>Road &amp; civic issue reports:</strong> Photos, GPS coordinates, timestamps, category, and optional description.</li>
            <li><strong>Device signing key:</strong> An ECDSA P-256 public key generated in your browser to prove report integrity.</li>
          </ul>
        </section>

        <section className="bg-white rounded-2xl border border-[#DDDCD3] p-6 space-y-3 text-sm leading-relaxed">
          <h2 className="font-bold text-base text-[#293732]">2. Photos, EXIF stripping &amp; public visibility</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-[#3F4E47]">
            <li><strong>Originals stay private:</strong> Original high-resolution photos are kept private for municipal desk verification and cryptographic hash integrity.</li>
            <li><strong>Public derivatives:</strong> Public issue pages display a resized, compressed derivative (max 1280 px wide, ~150 KB) with EXIF metadata stripped and any desk-marked sensitive regions blurred.</li>
            <li><strong>Your identity is never published:</strong> Public issue pages, RTI exports, and accountability scorecards never show your name, email, phone number, user ID, or device key ID.</li>
          </ul>
        </section>

        <section className="bg-white rounded-2xl border border-[#DDDCD3] p-6 space-y-3 text-sm leading-relaxed">
          <h2 className="font-bold text-base text-[#293732]">3. Retention periods</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-[#3F4E47]">
            <li>Original photo files for <strong>rejected</strong> issues are deleted after <strong>{RETENTION_REJECTED_DAYS} days</strong> (cryptographic SHA-256 hashes and audit metadata are retained).</li>
            <li>Original photo files for unconfirmed <strong>draft/open</strong> reports are deleted after <strong>{RETENTION_DRAFT_DAYS} days</strong> if not confirmed.</li>
          </ul>
        </section>

        <section className="bg-white rounded-2xl border border-[#DDDCD3] p-6 space-y-3 text-sm leading-relaxed">
          <h2 className="font-bold text-base text-[#293732]">4. Your rights (Export &amp; Deletion)</h2>
          <p className="text-[#3F4E47]">
            Under India&apos;s Digital Personal Data Protection (DPDP) Act 2023, you can download a JSON copy of your reports, verification votes, and preferences, or permanently delete your personal account details at any time (with password confirmation). Public road-issue records remain anonymised so civic accountability history stays intact.
          </p>
          <div className="pt-2 flex flex-wrap gap-3">
            <Link
              href="/account/privacy"
              className="rounded-xl bg-[#355858] text-white px-4 py-2 text-xs font-semibold hover:bg-[#293732]"
            >
              Manage Data Export &amp; Account Deletion
            </Link>
            <Link
              href="/login/citizen"
              className="rounded-xl border border-[#DDDCD3] bg-[#FAF9F5] text-[#293732] px-4 py-2 text-xs font-semibold"
            >
              Back to Citizen Sign In
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
