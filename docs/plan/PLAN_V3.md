# CivicPulse v3 — closing the accountability loop

Read with `.agents/rules/civicpulse.md` (v2 rules, still binding), `.agents/rules/civicpulse-v3.md` (v3 additions) and `docs/plan/KEYS_LATER.md` (keys-later mode still applies to every new key). Progress goes in `docs/agent/PROGRESS.md` under a new heading `# v3`, using the same entry template as v2 (PLAN.md Section 12).

## 1. Mission and definition of done

v2 lets citizens report, the desk confirm and dispatch, and citizens verify. v3 turns it into an accountability system:

1. Field crews act in the app themselves (arrive, start, claim fixed with signed after-photo).
2. Citizens are told about every change to their report, and asked to verify a claimed fix.
3. SLA breaches escalate up a named chain, publicly logged.
4. Agencies and contractors get a public scorecard; warranty re-opens are attributed to the contractor.
5. Evidence exports are ready for RTI requests and councillors.
6. Privacy meets India's DPDP Act 2023 basics.
7. Citizen screens work in Kannada, with voice input.
8. The desk can split work across several crews, see materials, respect work windows and act before the monsoon.
9. Production is observable and its jobs run reliably.
10. Impact is measured.

**Done** = every card G00–G14 is DONE in PROGRESS.md with pasted evidence, every row in Section 4 is ticked with its proof re-run in G14, and CI is green on `feat/v3-gaps`.

## 2. Repo facts at the start of v3 (verify in G00, correct here if wrong)

- Branch base: `v2` at `2c7031e` (Merge PR #6). Work on `feat/v3-gaps`.
- Stack: Next.js 16 (app router), Prisma 7 with `prisma.config.ts`, NextAuth 4, react-leaflet, Vitest, Playwright, Supabase Postgres + Storage, Vercel.
- `npm run build` runs `prisma migrate deploy`: **every merge to v2 migrates production.**
- Test DB: `PRISMA_TARGET=test` switches Prisma to `DIRECT_DATABASE_URL_TEST` / `DATABASE_URL_TEST`. CI migrates and seeds it.
- Roles: `enum Role { CITIZEN AUTHORITY }`. Field staff are `Personnel` rows with no login.
- Issue status only changes through `src/lib/issues/stateMachine.ts` (`transition(...)`).
- Evidence roles: `REPORT CONFIRM CLAIM_FIX VERIFY AUDIT`.
- Existing pieces to reuse, not rebuild:
  - `PushSubscription` model exists (no sender yet).
  - `/api/notifications` builds an in-app list on the fly; `NotificationCenter` component renders it.
  - Public claim-gap dashboard: `src/app/(public)/claim-gap`, `src/lib/issues/claimGapData.ts`, `ClaimGapDashboard.tsx`.
  - `Issue` has `warrantyUntil`, `contractorName`, `tenderId`, `liabilityClauseRef`; `SegmentEvent` has `agency`, `contractor`, `workOrder`.
  - Route planner: `src/lib/routing/fieldPlan.ts`, `src/app/api/desk/route-plan/route.ts`, `src/components/desk/RouteOptimizerView.tsx`; dispatch writes a citizen-readable "Planned visit:" note (`PLANNED_VISIT_PREFIX` in `src/lib/issues/timeline.ts`).
  - Jobs: `src/app/api/jobs/[name]/route.ts`, triggered by `.github/workflows/jobs.yml`.
  - Citizen photo capture with ECDSA signing, offline outbox.
- Known lint warning to clear in G07: unused `setLiabilityClauseRef`.

## 3. Order and gates

| Order | Card | Gate after it |
| --- | --- | --- |
| 1 | G00 Sync and baseline | — |
| 2 | G01 Reliability: monitoring, pooling, cron | — |
| 3 | G02 Field crew logins | — |
| 4 | G03 Crew screen | **Gate A**: crew e2e passes; push, PR, Sujay merges |
| 5 | G04 Notification core | — |
| 6 | G05 Delivery channels | — |
| 7 | G06 Escalation chain | — |
| 8 | G07 Scorecard and warranty liability | **Gate B**: PR, merge |
| 9 | G08 RTI / evidence export | — |
| 10 | G09 Privacy (DPDP) | — |
| 11 | G10 Kannada and voice | — |
| 12 | G11 Multi-crew planning, materials, work windows | **Gate C**: PR, merge |
| 13 | G12 Pre-monsoon drain suggestions | — |
| 14 | G13 Impact metrics and pilot kit | — |
| 15 | G14 Final verification | **Gate D**: PR, merge |

At a gate: run the full check (`npm run lint && npm run typecheck && npm test && npm run build`), push `feat/v3-gaps`, and stop. Tell Sujay to open the PR and merge. After he says "merged", run `git pull origin v2` on `feat/v3-gaps` and continue.

## 4. Traceability (tick each in G14 after re-running its proof)

| # | Capability | Card | Proof |
| --- | --- | --- | --- |
| 1 | Crew can log in and see only their jobs | G02, G03 | e2e `crew-flow.spec.ts` [DONE] |
| 2 | Arrival checked against issue GPS | G03 | unit `crew-arrival.test.ts` [DONE] |
| 3 | Claim fixed needs a signed on-site after-photo | G03 | unit + e2e [DONE] |
| 4 | Citizen notified on every status change | G04 | unit `notification-events.test.ts` [DONE] |
| 5 | Reporter asked to verify a claimed fix | G04 | unit [DONE] |
| 6 | Web push and email delivery; WhatsApp behind a flag | G05 | contract tests with fixtures [DONE] |
| 7 | SLA breach escalates L1 → L2 → L3, logged publicly | G06 | unit `escalation.test.ts` [DONE] |
| 8 | Public scorecard by agency and contractor | G07 | unit + page test [DONE] |
| 9 | Warranty re-open attributed to contractor | G07 | unit [DONE] |
| 10 | RTI-ready evidence export, no personal data | G08 | unit `export-redaction.test.ts` [DONE] |
| 11 | Faces/plates blurred on public images; EXIF stripped | G09 | unit + fixture images [DONE] |
| 12 | Account deletion and data export | G09 | e2e [DONE] |
| 13 | Kannada citizen UI; voice input where supported | G10 | unit (dictionary completeness) + e2e [DONE] |
| 14 | Plan for several crews at once | G11 | unit `multi-crew.test.ts` [DONE] |
| 15 | Materials estimate and work-window warnings | G11 | unit [DONE] |
| 16 | Pre-monsoon drain suggestions | G12 | unit |
| 17 | Impact metrics page | G13 | unit `impact-metrics.test.ts` |
| 18 | Errors reported to Sentry; jobs on Supabase Cron | G01 | `check:keys` + job log |

## 5. Task cards

Each card: **Depends on**, **Files**, **Steps**, **Accept**, **Pitfalls**. Files not listed need a DECISIONS.md entry.

---

### G00 · Sync and baseline

**Depends on:** nothing.

**Files:** `docs/agent/PROGRESS.md`, `docs/agent/DECISIONS.md`, this file (Section 2 corrections only).

**Steps:**

1. Confirm the branch is `feat/v3-gaps` and `git merge-base --is-ancestor 2c7031e HEAD` succeeds.
2. Record Node, npm, and installed versions of next, prisma, @prisma/client, next-auth, react-leaflet, vitest, @playwright/test.
3. Run `npx prisma migrate status` (default target, read-only) and `PRISMA_TARGET=test npx prisma migrate status`. Record both. If the **test** DB has pending migrations, apply them with `npx prisma migrate deploy` under `PRISMA_TARGET=test`. Never apply to the default target.
4. Determine the production DB host from `.env.local` **without printing the value**: print only whether `DIRECT_DATABASE_URL` and `DIRECT_DATABASE_URL_TEST` share a host (yes/no). If yes, stop: `[USER INPUT]` Sujay must create a separate test DB (00_START_HERE Step 4).
5. Run the full check. Record results verbatim.
6. Verify every fact in Section 2 against the code; fix wrong ones in Section 2 and log in DECISIONS.md.

**Accept:** PROGRESS.md has the baseline; test DB is migrated; prod/test hosts are different.

**Pitfalls:** don't fix anything here.

---

### G01 · Reliability: monitoring, pooling, cron

**Depends on:** G00.

**Files:** `package.json`, `src/lib/env.ts`, `src/lib/db/prisma.ts`, `instrumentation.ts` / Sentry config files the Sentry docs require, `next.config.ts`, `src/app/global-error.tsx`, `prisma/migrations/<new>/migration.sql`, `docs/agent/RUNBOOK_CRON.md` (new), `scripts/check-keys.ts`, `.github/workflows/jobs.yml`, `.env.example`.

**Steps:**

1. **Sentry.** Read the current `@sentry/nextjs` docs for Next.js 16 app router. Install it and add config per those docs, initialised only when `SENTRY_DSN` is set (keys-later: no DSN = no-op, app works). Capture server route errors and `global-error.tsx`. Scrub request bodies, cookies and auth headers (`beforeSend`). Add `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` to `env.ts` (optional), `.env.example` and `check:keys`.
2. **Uptime.** `/api/health` already exists. Write in RUNBOOK_CRON.md how Sujay adds a free uptime monitor (e.g. UptimeRobot or Better Stack) on `/api/health` checking for `"status":"ok"`. `[USER INPUT]` Sujay sets it up.
3. **Pooling.** In `prisma.ts`, when the URL uses port 6543, ensure `pgbouncer=true` (exists) **and** `connection_limit=1` if not set (serverless). Add a unit test for the URL builder. Do the same for the test URL so CI stops hitting "max client connections reached".
4. **Cron on Supabase.** Write a `--create-only` migration (rule 15) that:
    - Does nothing if `pg_cron` or `pg_net` are missing (wrap in `DO $$ ... IF EXISTS (select 1 from pg_extension where extname='pg_cron') ...`). Never `CREATE EXTENSION` (Sujay enables them in the dashboard).
    - Schedules each job that `jobs.yml` runs today, at the same cadence, calling `https://civic-pulse-cyan-ten.vercel.app/api/jobs/<name>` with `net.http_post` and the job secret header the jobs route already checks. Read the header name from the route.
    - Reads the secret and base URL from Supabase Vault (`vault.decrypted_secrets`), never from the SQL file.
    - Is idempotent (unschedule by name before scheduling).
5. RUNBOOK_CRON.md: how to enable `pg_cron` + `pg_net`, add the two Vault secrets, verify with `select * from cron.job` and `cron.job_run_details`. Keep `jobs.yml` as a backup but reduce it to once every 6 hours.

**Accept:** build passes with and without `SENTRY_DSN`; pooling unit test passes; migration SQL is reviewed in PROGRESS.md and applies cleanly on the test DB (where pg_cron is absent, it must be a no-op).

**Pitfalls:** Sentry wizard edits many files — do it by hand per the docs instead. Never put the job secret in SQL.

---

### G02 · Field crew logins

**Depends on:** G00.

**Files:** `prisma/schema.prisma`, new migration, `src/lib/auth.ts`, `src/lib/api/auth.ts` (`withAuth`), `middleware.ts` / proxy file the repo uses for route protection, `src/app/api/personnels/**`, `src/components/authority/PersonnelManager.tsx`, `src/app/(auth)/**` (first-login password change only), tests.

**Steps:**

1. Schema: add `FIELD` to `enum Role`; add `userId String? @unique` + relation on `Personnel`. Migration via `migrate dev --create-only` on the **test** target, review SQL, apply to test.
2. Desk action "Create crew login" on a personnel row: creates a `User` with role `FIELD`, links `Personnel.userId`, generates a one-time 12-character password shown **once** in the UI, and sets a `mustChangePassword` flag (add the column if none exists). Log `CREW_LOGIN_CREATED` in an audit table that already exists (no new append-only log needed; use ActionLog only if it allows non-issue actions — check).
3. "Disable crew login" sets `Personnel.active=false` and blocks sign-in for that user.
4. Auth: FIELD users land on `/crew`; they cannot reach `/desk/**`, desk APIs or citizen-only APIs. AUTHORITY cannot use `/crew` APIs unless also needed (desk may view `/crew` read-only for support — decide and log).
5. First login forces password change before anything else.

**Accept:** unit tests for role guards (FIELD blocked from 3 desk routes, allowed on crew routes); e2e: desk creates a crew login, crew logs in, changes password, sees `/crew`.

**Pitfalls:** adding an enum value touches every `switch` on Role — `typecheck` finds them; handle each explicitly.

---

### G03 · Crew screen (phone-first)

**Depends on:** G02.

**Files:** `src/app/crew/**` (new), `src/app/api/crew/**` (new), `src/lib/issues/stateMachine.ts` (new actions only), `src/lib/issues/timeline.ts`, reuse of citizen capture components, `src/lib/crew/arrival.ts` (new), tests, `tests/e2e/crew-flow.spec.ts`.

**Steps:**

1. `/crew` (mobile layout, PWA-friendly): today's jobs for the logged-in crew in **dispatch order** (latest `SavedRoute` with `CONFIRMED_DISPATCH` for this personnel, else open assignments by priority), with the planned arrival time from the route plan.
2. Each job card: category, ward, address, SLA left, citizen photo, **Navigate** (Google Maps deep link), and the action buttons below.
3. **I'm here:** browser geolocation; allowed when distance to the issue ≤ 75 m and reported accuracy ≤ 50 m (constants in `config/crew.ts`). Otherwise show the distance and accuracy and refuse. Record action `CREW_ARRIVED` (state-machine action that does not change status) with distance and accuracy in the note. Arrival is idempotent.
4. **Start work:** requires arrival; transitions `ASSIGNED → IN_PROGRESS` through `transition(...)`, actor role FIELD (extend `ActorRole`).
5. **Claim fixed:** requires `IN_PROGRESS`, then an after-photo taken **in the app** with the same signed-capture flow citizens use (ECDSA, SHA-256, GPS within 75 m, captured after arrival). Saved as evidence role `CLAIM_FIX`. Transitions to `CLAIMED_FIXED`. Optional note.
6. **Can't fix:** reason from a list (needs other trade, needs materials, blocked access, not found, other + text). Status stays; action `CREW_BLOCKED`; desk sees a badge in the queue.
7. Offline: actions queue in the existing outbox and replay in order; the server re-validates everything (time, GPS, order).
8. Citizen timeline (`timeline.ts`): show "Crew arrived" and "Work started" with recorded times; no crew phone numbers ever.
9. Desk queue + Issue Drawer: show arrival, blocked reason, and claim photo next to the citizen's report photo.

**Accept:** unit `crew-arrival.test.ts` (inside/outside radius, bad accuracy, idempotent); state-machine tests for FIELD transitions and that FIELD cannot verify or confirm; e2e `crew-flow.spec.ts` (dispatch → crew arrives with mocked geolocation → start → claim with fixture photo → citizen sees CLAIMED_FIXED and is asked to verify after G04). Then **Gate A**.

**Pitfalls:** never trust client GPS alone — re-check distance on the server. Never let FIELD claim without a photo.

---

### G04 · Notification core

**Depends on:** G03.

**Files:** `prisma/schema.prisma` + migration, `src/lib/notifications/**` (new), `src/app/api/notifications/route.ts`, `src/components/layout/NotificationCenter.tsx`, the routes/state-machine hook where transitions are committed, tests.

**Steps:**

1. Models:
    - `Notification { id, userId, issueId?, kind, title, body, link, createdAt, readAt? }`.
    - `NotificationDelivery { id, notificationId, channel (IN_APP|WEB_PUSH|EMAIL|WHATSAPP), status (PENDING|SENT|FAILED|SKIPPED), attempts, lastError?, providerMessageId?, sentAt? }`.
    - `NotificationPreference { userId @id, webPush Boolean, email Boolean, whatsapp Boolean, whatsappNumber String?, language String, quietHours Boolean default true }`.
2. One function `emitIssueEvent(tx, event)` called **inside the same transaction** as the state change (outbox pattern). It decides recipients and writes `Notification` + `PENDING` deliveries. No sending in the request path (rule 21).
3. Events → recipients:
    - CONFIRMED, ASSIGNED (include the planned visit), CREW_ARRIVED, IN_PROGRESS, REJECTED (with reason) → reporter + every citizen who confirmed.
    - CLAIMED_FIXED → reporter and confirmers: "Crew says it's fixed — check and verify", linking to the verify screen. **This is the key loop.**
    - VERIFIED_FIXED, DISPUTED, REOPENED_IN_WARRANTY → same citizens.
    - SLA breached, CREW_BLOCKED, new DISPUTED → desk users.
    - New assignment → the crew user.
4. Text: templates in `src/lib/notifications/templates.ts`, English now with keys ready for G10. No LLM. No personal data of other people in any message.
5. Replace the on-the-fly list in `/api/notifications` with the stored `Notification` rows (keep the old computed items only if something has no stored equivalent; log). Add mark-read and mark-all-read.
6. De-duplicate: one notification per (user, issue, kind) per 10 minutes.

**Accept:** `notification-events.test.ts` covers each event's recipients and that a rolled-back transition writes no notification; NotificationCenter shows stored items and read state.

**Pitfalls:** emitting after commit loses events on crash; emitting outside the transaction breaks atomicity — keep it inside.

---

### G05 · Delivery channels

**Depends on:** G04.

**Files:** `src/lib/external/webpush.ts`, `src/lib/external/email.ts`, `src/lib/external/whatsapp.ts` (all new adapters), `src/app/api/jobs/[name]/route.ts` (add `notifications` job), `src/app/account/**` (preferences page), `public/sw.js` or the existing service worker, `src/lib/env.ts`, `.env.example`, `scripts/check-keys.ts`, fixtures + contract tests.

**Steps:**

1. Job `notifications`: drains `PENDING` deliveries in batches of 100, respects quiet hours (21:00–08:00 Asia/Kolkata, except for the crew and for escalations), retries with backoff up to 5 attempts, marks `SKIPPED` when the channel isn't configured or the user opted out. Schedule it every 2 minutes in the G01 cron migration (new migration, not an edit).
2. **Web push:** `web-push` library; verify its API from installed types. VAPID keys via env (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`). Subscribe/unsubscribe endpoints using the existing `PushSubscription` model; delete subscriptions on 404/410. Service worker shows the notification and opens `link`.
3. **Email:** adapter for one provider chosen at `[DECISION]` (suggest Resend; verify its current free tier and API from its docs). Plain, short emails; unsubscribe link sets the preference off.
4. **WhatsApp:** `[DECISION]` provider (Meta WhatsApp Cloud API directly, or an Indian BSP such as Gupshup). Build the adapter against the chosen provider's docs with synthetic fixtures. Business-initiated messages need **approved templates**: write the template texts in `docs/agent/WHATSAPP_TEMPLATES.md` for Sujay to submit. Feature flag `WHATSAPP_ENABLED`; off by default. Opt-in only, with the consent text stored and the time it was given.
5. SMS is out of scope (India DLT registration). Log in DECISIONS.md.
6. Preferences page: toggles per channel, WhatsApp number with explicit consent checkbox, language (wired in G10), test-notification button.

**Accept:** contract tests for each adapter against fixtures; job test with mixed channels, quiet hours and retries; with no keys set, the job marks deliveries `SKIPPED` and nothing crashes.

**Pitfalls:** never log push endpoints, emails or phone numbers in plain text (mask them).

---

### G06 · Escalation chain

**Depends on:** G05.

**Files:** `config/escalation.ts` (new), `prisma/schema.prisma` + migration, `src/lib/escalation/**` (new), jobs route (add `escalations`), desk UI (Issue Drawer, a new "Escalations" panel), `src/lib/issues/timeline.ts`, seed, tests.

**Steps:**

1. Models: `EscalationContact { id, wardId?, zone?, level (L1|L2|L3), title, name, email?, whatsapp?, active, isSeed }` and `Escalation { id, issueId, level, contactId, triggeredAt, notifiedAt?, acknowledgedAt?, acknowledgedBy?, note? }`.
2. Policy in config: L1 ward engineer at SLA breach; L2 zonal officer 48 h after L1 with no progress; L3 corporator 7 days after L2. "Progress" = a status change or crew arrival after the previous level fired.
3. Job `escalations` (hourly via cron) creates the next due level, writes ActionLog `ESCALATED` (no status change — rule 17), and emits notifications to that contact through G05 channels.
4. Desk can acknowledge with a note; it stops further levels until 72 h pass without progress.
5. Public timeline line: "Escalated to Zonal officer (L2) on <date>". Titles are public; names and contact details are not.
6. Seed: placeholder contacts marked `isSeed` for demo wards. `[USER INPUT]` Sujay provides real contacts for his pilot ward; desk page to manage contacts.

**Accept:** `escalation.test.ts` with a simulated clock: breach → L1, no progress 48 h → L2, progress resets, acknowledgement pauses, terminal statuses stop everything.

---

### G07 · Public scorecard and warranty liability

**Depends on:** G04.

**Files:** `src/lib/issues/claimGapData.ts`, `src/lib/accountability/**` (new), `src/app/(public)/accountability/page.tsx` (new), `src/components/public/ClaimGapDashboard.tsx`, Issue Drawer / desk claim form, the file holding unused `setLiabilityClauseRef`, tests.

**Steps:**

1. Metrics per agency and per contractor (from `SegmentEvent` and assignments), for a chosen period: claimed fixes, share disputed by citizens, re-open rate within warranty, median days from report to **verified** fix, open SLA breaches. Definitions written on the page.
2. Show a rate only when n ≥ 5; otherwise show counts and "not enough data". Seed rows excluded by default with a toggle.
3. Warranty: when an issue is re-opened (`REOPENED_IN_WARRANTY`) or a new issue is confirmed within 25 m of a segment repaired by a contractor whose `warrantyUntil` is in the future, flag **"Contractor liable"** with contractor name, work order and `liabilityClauseRef`. Wire the desk form so `liabilityClauseRef`, `contractorName` and `warrantyUntil` are captured when a repair is claimed (this clears the unused-variable warning).
4. CSV download of the table.
5. Link the page from the public navigation and from ward pages.

**Accept:** unit tests for each metric on fixed fixtures (including n < 5); warranty attribution test; page renders with seed off and on. Then **Gate B**.

**Pitfalls:** never rank people (crew members); rank agencies and contractors only.

---

### G08 · RTI / evidence export

**Depends on:** G07.

**Files:** `src/lib/export/**` (new), `src/app/api/issues/[id]/export/route.ts`, `src/app/api/ward/[id]/export/route.ts` (or the repo's ward route shape), UI buttons on public issue and ward pages, tests.

**Steps:**

1. Issue export (PDF via a library already in the repo if any, else verify and add one that runs on Vercel serverless; otherwise HTML print view + ZIP): timeline with recorded times, evidence hashes and signature-verified flags, verification votes (counts), SLA, escalations (titles only), warranty/contractor info, links to public photos (blurred, G09 runs after — leave a hook).
2. Ward export: the scorecard table + list of breached issues.
3. RTI draft: a fixed template (no LLM) addressed to the Public Information Officer under section 6(1) of the RTI Act 2005, asking for the work order, measurement book entry and completion certificate for the issue's segment, with the evidence summary attached. Sujay must review the template text: `[USER INPUT]`.
4. Redaction: no citizen names, emails, phones, user IDs, or reporter device data.

**Accept:** `export-redaction.test.ts` (fixture issue with personal data → none in output); export works for an issue with no evidence.

---

### G09 · Privacy (DPDP Act 2023 basics)

**Depends on:** G08.

**Files:** storage/evidence pipeline files, `src/lib/privacy/**` (new), jobs route (`blur`, `retention`), `src/app/account/**` (delete + export), `src/app/(public)/privacy/page.tsx`, signup/report consent UI, tests, fixture images.

**Steps:**

1. Originals stay private (signed URLs, desk only). Public pages show a **derivative**: EXIF removed, resized to a maximum of 1280 px wide and compressed to roughly 150 KB (for the 1 GB Supabase storage limit), and faces + number plates blurred. `[DECISION]` detector: verify a model that runs in a Node job on Vercel or in the GitHub Actions job (e.g. an ONNX face detector via `onnxruntime-node`); plates via a small ONNX plate detector. If no reliable free option fits, fallback: blur nothing automatically, but strip EXIF and let the desk mark regions to blur before an issue becomes public. Log the choice.
2. The signature and hash always refer to the original; the derivative records its source hash.
3. Consent: clear notice at signup and at first report (what is collected, why, retention, who sees it); store consent version and time.
4. Retention job: genuinely delete original files of `REJECTED` issues after 90 days and of non-public drafts after 30 days (keeping hashes and metadata); add a `storage` job that records total bytes used per bucket and surface a storage-usage line on `/api/health` so we can see the 1 GB ceiling approaching. Constants in config.
5. Account: "Download my data" (JSON of the user's reports, votes, preferences) and "Delete my account" (remove personal fields, push subscriptions, preferences, sessions; keep reports anonymised so public history stays intact). Confirm with password.
6. Privacy page in plain English (and Kannada after G10). `[USER INPUT]` Sujay reviews.

**Accept:** unit tests for EXIF stripping and derivative creation on fixtures; deletion test proves no personal fields remain and public issue pages still render; e2e for download and delete.

---

### G10 · Kannada and voice input

**Depends on:** G09.

**Files:** i18n setup (verify `next-intl` or the approach Next 16 docs recommend; log the choice), `src/messages/en.json`, `src/messages/kn.json`, citizen-facing pages and components, notification templates, a language switcher, tests.

**Steps:**

1. Scope: everything a citizen sees (landing, sign up/in, report flow, my reports, report detail, verify flow, notifications, privacy, account). Desk stays English.
2. Language from preference → cookie → `Accept-Language`; switcher in the header.
3. Kannada strings: draft them, mark the file `"_needs_review": true`, and list every string in `docs/agent/KANNADA_REVIEW.md` for a native speaker. `[USER INPUT]`.
4. Voice input on the report description: Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) with `lang` `kn-IN` or `en-IN`; hide the button where unsupported. Text is editable before submit. Never send audio to the server.
5. Notification templates use the recipient's language.

**Accept:** test that `kn.json` has every key in `en.json`; e2e switches to Kannada and completes a report; voice button hidden in the Playwright browser if unsupported.

---

### G11 · Multi-crew planning, materials, work windows

**Depends on:** G03.

**Files:** `src/lib/routing/fieldPlan.ts`, `src/lib/routing/multiCrew.ts` (new), `src/app/api/desk/route-plan/route.ts`, `RouteOptimizerView.tsx`, `config/materials.ts` (new), `config/workWindows.ts` (new), tests.

**Steps:**

1. Multi-crew: the planner accepts several personnel. Assign stops to crews by: skill match first (`src/lib/desk/skills.ts`), then geographic clusters (k-means seeded from crews' start points), then balance by total estimated minutes within each shift. Urgent stops spread across crews before others. Then each crew's order and schedule use the existing single-crew planner. Output = one plan per crew + unassigned stops with reasons.
2. UI: choose several crews; tabs or colours per crew on the map; dispatch all in one confirm.
3. Materials: per category typical materials and quantities in `config/materials.ts`, labelled "estimate — edit to your standards" (e.g. pothole → cold-mix kg by size band). Per stop and per crew totals in the plan and in the WhatsApp message. `[USER INPUT]` Sujay or a BBMP engineer checks the numbers.
4. Work windows: road classes with no-work hours (default arterial roads 08:00–11:00 and 17:00–21:00 IST, config-editable). Stops falling inside a window are moved later if possible, otherwise flagged.
5. Keep TomTom calls within the existing quota guard.

**Accept:** `multi-crew.test.ts` (skills respected, balance within 20%, urgent spread, unassignable reported); work-window and materials tests. Then **Gate C**.

---

### G12 · Pre-monsoon drain suggestions

**Depends on:** G06.

**Files:** `src/lib/intelligence/monsoon.ts` (new), jobs route (`monsoon-prep`), Ward Intelligence page/components, tests.

**Steps:**

1. Daily job: for each ward, take the weather adapter's forecast; if heavy rain is forecast in the next 72 h (threshold in config, e.g. ≥ 30 mm/24 h), list past `WATERLOGGING`/`DRAINAGE` issue locations (clustered within 200 m) ranked by how often they recurred.
2. Show "Clear before rain" suggestions on Ward Intelligence with a one-click "Create work order" that the desk must confirm (never auto-create).
3. No forecast key → disabled state.

**Accept:** unit test with fixture forecast and historical issues.

---

### G13 · Impact metrics and pilot kit

**Depends on:** G07.

**Files:** `src/lib/impact/**` (new), `src/app/(public)/impact/page.tsx` (new), `scripts/impact-snapshot.ts` (new), `docs/PILOT_RUNBOOK.md` (new), tests.

**Steps:**

1. Metrics, with definitions on the page: median days report → confirmed, → first crew arrival, → verified fix; share of claimed fixes verified vs disputed; re-open rate; reports per 1,000 residents if ward population exists (else omit). Weekly trend lines. Seed excluded.
2. `impact-snapshot.ts` writes a dated JSON baseline for a ward, to compare before/after a pilot.
3. PILOT_RUNBOOK.md: choosing a ward/RWA, onboarding crews and residents, the 6-week schedule, what to measure, and how to present results.

**Accept:** `impact-metrics.test.ts` on fixtures.

---

### G14 · Final verification

**Depends on:** all.

**Steps:**

1. Re-run every proof in Section 4 and tick rows with pasted output.
2. Full check + full e2e suite.
3. Update `README.md` (features, roles, env vars) and `CIVICPULSE_OPERATIONS_RUNBOOK.md` (new jobs, cron, notifications, escalation contacts).
4. List remaining `[USER INPUT]`, `[DECISION]` and synthetic fixtures for Sujay.
5. **Gate D.**

## 6. Human-only items (never do these yourself — list them under Blocked)

- Whether `CP-2025-xxxx` issues are demo or real data.
- Desk review of `CP-2025-0191` (CLAIMED_FIXED) and the disputed `cmvroycu4…` issue.
- Enabling `pg_cron` / `pg_net`, adding Vault secrets, uptime monitor.
- All API keys (Sentry, VAPID, email, WhatsApp) in `.env.local` and Vercel.
- WhatsApp template approval, real escalation contacts, materials numbers, Kannada review, privacy and RTI text review, pilot partner.
