# CivicPulse reliability checklist

Started 2026-11-28. Base: merged v2 (044bf142). Working branch: codex/civicpulse-reliability.
Status means verified evidence, not an assurance about untested production behavior.

Live release gate: [PR #2 checks](https://github.com/sk101-art/CivicPulse/pull/2/checks). The linked checks show the current commit result; the log below preserves earlier findings and their corrections.

| Order | Work | Status | Acceptance evidence |
| --- | --- | --- | --- |
| 1 | Remove invented analyst inputs and contractor names; preserve unknowns and provenance | Implemented; focused tests passed | Missing vs measured-zero regression tests passed; full-suite release gate is linked above |
| 2 | Verify deployment and feed freshness; expose meaningful health failures | Implemented monitor; production verification blocked | Weather and 32 traffic observations verified fresh; product quotas reconciled; automatic deployed refresh still pending |
| 3 | Refresh across separate browsers/devices; make status next steps clear | Verified in two browser sessions | Staff CONFIRM returned 200; separate citizen view updated to Confirmed with next step and demonstration label |
| 4 | Shared login protection, access revocation, recovery guidance and accessibility | Implemented; focused checks passed | Atomic concurrency test passed; test and public migration status verified; automated recovery email unavailable |
| 5 | Jury evidence and reproducible rehearsal | Runbook added; browser rehearsal partly verified | Cross-session status and mobile security form passed; field outcomes and restore drill unavailable |
| 6 | Priority reflects photo evidence (screen/non-matching photos no longer CRITICAL) | Implemented; CI passed (run 46237690392, 569/569) | AI triage verdict now feeds confidence; no photo showing the defect → no age floor, held at 49 (MEDIUM) pending desk review; regression tests added |
| 7 | No status change without an explicit desk decision | Implemented; CI passed (run 46237690392, 569/569) | Assign/route dispatch no longer move OPEN → ASSIGNED; Confirm/Start Work need a second click; citizen duplicates logged as DUPLICATE_MERGED; history shows each status change |
| 8 | Timeline dates come only from recorded events | Implemented; CI passed (run 46237690392, 569/569) | issue.updatedAt fallbacks removed ("Time not recorded" instead); citizen entries no longer labelled Municipal Desk |
| 9 | Traffic and rain behind the score are visible | Implemented; CI passed (run 46237690392, 569/569) | New Priority & Conditions tab: formula with this issue's numbers, 14-day TomTom samples, 24h profile (estimates outlined), 72h ward rain forecast; traffic-live no longer invents speeds |
| 10 | Review gate: desk confirmation decides credibility | Implemented; CI passed | Assign/dispatch refuse OPEN (409); repair SLA starts at CONFIRM; SLA check, overdue minimum and deterioration only for confirmed issues; unconfirmed/rejected reports hidden from public maps, ward pages, issue pages and safe routing except to their reporter and staff |
| 11 | No analysis of a photo that does not show the issue | Implemented; CI passed | AI assessment returns "Not assessed" (no traffic/weather/deterioration modelling) when triage says the photo does not show the defect; deterioration cleared |
| 12 | Traffic profile describes the issue's own road | Implemented; CI passed | Probe routes must pass within 30 m and not detour >1.8×; local roads use the local baseline (isArterial was always true); samples blended in travel-time units; all charts in % slower; old (v1) profiles rebuilt |
| 13 | Records changed by the old bypass | Applied in production 2026-11-29 | scripts/repair-review-gate.ts (dry run by default) moves unconfirmed ASSIGNED/IN_PROGRESS issues back to OPEN with an audit entry; owner runs it with --apply, then the priority-recompute job |

## Verification log (implementation history)

- No changes deployed from this branch yet.
- Existing local CI changes were preserved in Git stash; their functional changes are already merged into v2.
- At the start of this work, fresh production readings had not yet been verified; later dated checks below supersede that initial state.

## Production evidence (2026-11-28)

- GitHub marks merged commit 044bf142 as deployed by Vercel; production-domain release identity still needs independent verification.
- Public health endpoint returned HTTP 200 and database Healthy.
- Authorized weather refresh reported 279 processed, 0 failed. Traffic refresh reported 0 processed. These HTTP results are not proof of a successful source refresh.
- Subsequent configured-public-database snapshot: weather 2026-11-28T11:26:18.271Z; traffic 2026-11-22T09:00:29.576Z; 33 non-seed issues, 37 seed issues, 0 non-seed verified fixes, no recorded job history. This discrepancy must be resolved before claiming production freshness.
- Login-protection migration applied successfully to schema=test only.
- Isolated test credentials re-seeded after the prior CI run had changed their password; seed-auth checks pass again.
- Typecheck passed after the recovery and monitoring additions.

## Updated verification

- Snapshot timestamps are parsed explicitly as UTC; earlier local-time interpretation was corrected.
- A real provider diagnostic returned TomTom HTTP 200, currentSpeed 28, freeFlowSpeed 28, confidence 1 at 2026-11-28T11:40:41Z. This is a single diagnostic observation, not evidence of sustained production refresh.
- The application monthly counter is 20,001 against 20,000. A manual refresh using normal app limits processed 0 and recorded 32 failures. No counter was reset. Provider allowance requested from the owner before raising the cap.
- New TOMTOM_MONTHLY_CALL_CAP configuration retains the 20,000 default. Exhaustion is now explicitly reported as a skipped budget-limited refresh.
- Independent sessions passed the staff-to-citizen status update check using an explicitly labelled isolated test fixture. Mobile account security form labels and recovery page checked; no browser runtime errors were observed in those journeys.
- Optimized Next build passed. Typecheck passed after source labels and allowance configuration; final timestamp guard recheck pending.
- Repository lint: 0 errors, 61 pre-existing warnings. New recovery, monitoring, refresh and regression-test files passed lint with 0 warnings.
- First full suite: 540 passed, 1 obsolete fallback-expectation assertion failed. That assertion now requires honest staff-review messaging.
- Second full suite while edits were still in progress: 547 passed, 1 budget-configuration test failed. Added a conservative default when the optional cap field is absent; the affected test now passes. The full frozen-source run will be verified by PR CI.
- Later focused checks: 42 tests passed, plus 25 fallback/profile tests, 14 traffic-budget tests and 44 combined final changed-area tests passed.

## External requirements still open

- TomTom allowance confirmed by owner dashboard and reconciled per product; no shared-cap increase is needed. Continue checking provider dashboard against local reservations.
- Open risk (unverified): CI run 46143877253 showed a connection opened without a search_path option reporting current_schema `test` through the Supabase transaction pooler, so pooled backends may carry another client's search_path. App raw SQL uses unqualified tables ("Issue", "Ward", "ApiUsage", "LoginAttemptBucket"). If production and test share that pooler and role, schema-qualify raw SQL or give test its own role/project. Not yet confirmed either way.
- Deploy this branch and independently confirm the production database target. Login-protection migration status is now up-to-date on the configured public and test schemas.
- Confirm production-domain release SHA and scheduled job history; /api/health now exposes release identity after deployment.
- Automated email recovery and notification delivery require a configured delivery service/account. The implemented recovery path is administrator-assisted; it does not promise an email or OTP.
- Verify provider backups and rehearse restoration into a separate database. No destructive restore was attempted, and no recovery-time guarantee is claimed.

## TomTom dashboard reconciliation and live refresh

- The owner confirmed the free tier and supplied a provider-dashboard screenshot showing **separate** product allowances. The previous shared 20,001 counter was not proof that Traffic Flow was exhausted. That diagnosis is superseded.
- Dated, manually supplied November baselines were recorded separately: Routing 11,331/20,000; Traffic Flow 1,652/20,000; Incidents 608/2,500; Reverse Geocoding 53/20,000. These are dashboard snapshot figures, not live billing telemetry. The lower usage chart in the screenshot has its own custom date range; future reconciliation must use the current monthly summary.
- The old aggregate counter remains untouched. New outbound requests reserve product/day/month budgets atomically and exactly once. Unknown historical usage requires reconciliation instead of silently starting at zero.
- A real refresh using the corrected accounting processed **32** operational traffic locations with **0 failures**. Recorded SUCCEEDED at 2026-11-28T11:55:29Z, latest observation 2026-11-28T11:55:19Z. Weather latest fetched 2026-11-28T11:26:18Z.
- Five focused quota tests plus routing/flow/profile checks passed: **42 tests**, including concurrent monthly-cap enforcement and rollback when daily allowance is exhausted.
- Scheduled historic profiling now excludes demonstration issues to conserve real operational capacity. Production quota reset helpers are disabled.
- CI workflow YAML was parsed successfully after correcting a multiline curl command. Test migrations now use a validated session connection when the only supplied Supabase secret is a transaction-pool URL. Three URL/isolation regression tests passed.
- Public migration status reports no pending migrations. Automatic production deployment and its subsequent scheduled refresh still require verification after merge.

The earlier "20,000 shared quota exhausted" blocker is resolved by product accounting and reconciliation. The application caps have not been raised above the supplied product allowances.

- Production routing no longer emits synthetic route fixtures when its key is missing; those fixtures are restricted to isolated tests. An empty route response no longer claims a direct route was computed.

- Feed monitoring reports partial bounded batches explicitly; a partial batch with fresh readings and no failures is a warning, not a fabricated outage. Stale data and actual failures still return 503. Per-location completeness remains visible in the desk panel.

- Analyst numeric grounding now uses the complete actual input snapshot plus only output-schema constants. A regression check accepts the recorded score, its /100 denominator and zero adjustment while rejecting an invented score of 97; 12 analyst checks passed. This also removes a swallowed-error assertion from the earlier test.

- CI run 46143877253 on 869a376: lint, typecheck, test migration and seeding passed; 556 of 557 tests passed. The one failure was the seed guard's refusal check, which assumed a bare pooled connection always lands in `public`; it received `test` instead. The guard code was correct. The refusal check now uses connections that report public/missing-table/valid states, and the real-database acceptance check is kept. Full-suite result for the fix is the linked release gate.

- 2026-11-28 16:49 UTC: scheduled GitHub job (APP_URL secret, v2 code) reported weather processed 254, remaining 123, failed 0; traffic-sample at 14:43 UTC processed 0 (v2 still has the shared TomTom cap). At 16:52 UTC the branch's feed panel showed weather last stored 11:26 UTC, 0/280 fresh, no refresh history, and traffic 32/36 from the 11:55 UTC manual refresh. Location totals differ (280 vs 377), so the panel and the scheduled jobs are reading different databases. Unresolved: confirm which database is production and point both at it before deploying.

- 2026-11-29: owner review of CP-1086 (screen photo, AI: "photo doesn't show the reported issue") showing CRITICAL 76 traced to priority ignoring Report.aiTriage plus the 2×SLA floor; 53 of 55 open issues HIGH/CRITICAL is consistent with that floor. Stored priorities change only when priority-recompute next runs on the deployed branch. Seed demo issues are created already claimed/verified with backdated times; they are flagged isSeed and are not evidence of automatic fixing.

- 2026-11-29 owner review of CP-1086 screenshots: IN PROGRESS without confirmation came from a pre-fix route dispatch (Desk B, 25 Nov, OPEN→ASSIGNED) plus a one-click Start Work (Desk A, 29 Nov 12:35). SLA "breached" was measured from the unverified upload. Deterioration 57→40/100 was modelled for a screen photo. Traffic profile peaks came from unvalidated probe routes and a travel-time scale shown as congestion; TomTom live flow correctly reports FRC6 (local road). Reporter showed as "Citizen Reporter" because the queue never sent the name.
