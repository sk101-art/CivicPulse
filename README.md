<div align="center">

<img src="public/icons/icon-192x192.png" width="72" alt="CivicPulse logo"/>

# CivicPulse

### Bengaluru's road truth ledger: did the pothole really get fixed?

Citizens sign photo evidence on their phones, AI checks every "repair" against the original photo,<br/>and an append-only public ledger shows which agencies close the gap and which don't.

[![Live app](https://img.shields.io/badge/▶_live_app-civic--pulse--cyan--ten.vercel.app-2F5D57?style=for-the-badge)](https://civic-pulse-cyan-ten.vercel.app)
[![Public scorecard](https://img.shields.io/badge/public_scorecard-accountability-8A5A44?style=for-the-badge)](https://civic-pulse-cyan-ten.vercel.app/accountability)

[![CI](https://github.com/sk101-art/CivicPulse/actions/workflows/ci.yml/badge.svg)](https://github.com/sk101-art/CivicPulse/actions/workflows/ci.yml)
[![Scheduled jobs](https://github.com/sk101-art/CivicPulse/actions/workflows/jobs.yml/badge.svg)](https://github.com/sk101-art/CivicPulse/actions/workflows/jobs.yml)
![Next.js](https://img.shields.io/badge/Next.js-App_Router-000?logo=next.js)
![PostGIS](https://img.shields.io/badge/PostgreSQL-PostGIS-336791?logo=postgresql&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)

<img src="docs/screenshots/dashboard.jpg" alt="CivicPulse citizen dashboard (live)" width="100%"/>

<sub>The live citizen dashboard: your reports and verifications, plus the Outer Ring Road pilot corridor with 66 tracked issues and 14 verified fixes. English and ಕನ್ನಡ.</sub>

</div>

---

## The problem: the "claim gap"

A road defect gets reported. Weeks later the agency marks it **"fixed"**, and the ticket closes. Nobody checks. The pothole is still there.

CivicPulse closes that gap. **A repair only counts once an independent citizen standing within 50 m verifies it**, and every claim, dispute and verification is written to a ledger that nobody can edit after the fact, not even an administrator.

---

## By the numbers

<table>
<tr>
<td align="center" width="25%"><h2>686 / 686</h2><b>tests passing in CI</b><br/><sub>126 test files: unit, contract, end-to-end</sub></td>
<td align="center" width="25%"><h2>67</h2><b>API routes</b><br/><sub>38 pages · 40 database models</sub></td>
<td align="center" width="25%"><h2>≤ 15 m</h2><b>GPS accuracy gate</b><br/><sub>reports within 15 m merge into one issue (PostGIS)</sub></td>
<td align="center" width="25%"><h2>5 min</h2><b>evidence nonce expiry</b><br/><sub>ECDSA P-256 device signatures block replayed reports</sub></td>
</tr>
<tr>
<td align="center"><h2>7</h2><b>Bengaluru agencies on one desk</b><br/><sub>GBA · BWSSB · BESCOM · BTP · BMRCL · BDA · others</sub></td>
<td align="center"><h2>4 → 1</h2><b>AI provider chain</b><br/><sub>Gemini → Groq → Ollama → deterministic rules</sub></td>
<td align="center"><h2>11</h2><b>scheduled jobs</b><br/><sub>SLA checks, AI queue, weather, traffic, durability, every 6 h</sub></td>
<td align="center"><h2>62k</h2><b>lines of TypeScript</b><br/><sub>English + ಕನ್ನಡ (Kannada) UI</sub></td>
</tr>
</table>

---

## Use-case scenarios

### 1. A citizen reports a pothole on Outer Ring Road

1. Opens the PWA and takes a photo. The phone **signs it with a device key** (WebCrypto ECDSA P-256, stored in IndexedDB) using a server nonce that expires in 5 minutes, so a captured request can't be replayed later.
2. The **GPS gate** rejects anything outside the Bengaluru region or with accuracy worse than 15 m.
3. **PostGIS** finds an open pothole 9 m away: instead of a duplicate ticket, the report joins that issue and raises its community confidence.
4. The location snaps to the real OSM road segment, and the **Priority Index** ranks the issue using traffic, weather and severity.
5. **AI photo triage (G1)** classifies the defect and suggests a severity, but it **cannot change the issue's status**. That rule is enforced in code and tested.

### 2. The agency claims it's fixed

1. A BWSSB crew marks the issue `CLAIMED_FIXED` and uploads an "after" photo.
2. **AI fix-check (G2)** compares the before and after photos and flags a suspicious claim.
3. Nearby citizens are asked to verify, and the verifier rules are strict: **not the original reporter, not the officer who claimed the fix, an account at least 24 h old, and physically within 50 m of the defect**. Verified becomes `VERIFIED_FIXED`; a dispute becomes `DISPUTED`, which **automatically escalates the SLA**.

### 3. Holding agencies accountable, in public

The **[public scorecard](https://civic-pulse-cyan-ten.vercel.app/accountability)** ranks every agency and contractor by claimed fixes, disputed share, warranty reopen rate, median days to verification and open SLA breaches. **Rates are only shown when there are at least 5 samples**, so a single bad week can't smear an agency. Downloadable as CSV.

<img src="docs/screenshots/accountability.jpg" alt="Public accountability scorecard (live)" width="100%"/>

### 4. A municipal desk officer starts their shift

A cross-agency operations desk with a morning briefing, ticket queues sorted by Priority Index, escalations, a live map, claim-gap tracking and a safe-route planner that steers around open hazards. Every action lands in an **append-only audit log** enforced by a database trigger.

<img src="docs/screenshots/portals.jpg" alt="Citizen and municipal staff portals (live)" width="100%"/>

---

## AI that can't hallucinate its way into the record

| Feature | What it does | Guardrail |
| :--- | :--- | :--- |
| **G1 Photo triage** | Classifies the defect category and severity from the citizen's photo | Strict Zod schema; minimum confidence; **may not mutate status** |
| **G2 Fix check** | Compares before and after photos when an agency claims a repair | Advisory only: humans and citizens decide; invariant check throws if status changes |
| **G7 Explainer** | Writes plain-language explanations of an issue's history | **Verbatim check**: quotes must exist in the source; **numbers must be grounded** in the facts given |

All AI calls go through one runner: **Gemini → Groq → Ollama → rules fallback**, with per-feature prompt versions, response caching by input hash, a daily call cap (`AI_DAILY_CALL_CAP`), and every run recorded in an `AiRun` table for audit. With no API keys, the app still works fully on deterministic rules.

---

## Architecture

```mermaid
flowchart LR
    subgraph Phone["Citizen PWA"]
        A[Camera] --> B[WebCrypto P-256 signature]
        B --> C[GPS ≤15 m + nonce gate]
    end
    C --> D["/api/reports"]
    D --> E[PostGIS 15 m dedup<br/>+ OSM road snapping]
    E --> F[Priority Index<br/>traffic · weather · severity]
    F --> G[AI queue<br/>G1 triage · G2 fix check · G7 explain]
    G --> H[Multi-agency desk]
    H --> I[Agency claims fix]
    I --> J[Citizen verification]
    J -->|independent, ≤50 m| K[(VERIFIED_FIXED)]
    J -->|dispute| L[(DISPUTED → SLA escalation)]
    H & I & J --> M[(Append-only ActionLog<br/>DB trigger)]
    M --> N[Public claim gap + scorecard]
```

**Lifecycle (a deterministic state machine):** `OPEN → CONFIRMED → ASSIGNED → IN_PROGRESS → CLAIMED_FIXED → VERIFIED_FIXED`, with `DISPUTED` and warranty `REOPENED` branches.

---

## Engineering highlights

- **Evidence integrity:** device keypairs, SHA-256 evidence hashing, server nonces, non-repudiable reports.
- **Spatial correctness:** PostGIS deduplication radius, road-segment snapping, ward and corridor geometry.
- **Reliability:** idempotent scheduled jobs (Supabase `pg_cron`, with GitHub Actions as a 6-hourly fallback), Sentry on client, server and edge, rate limits, and a "keys-later" mode where every external API degrades gracefully.
- **Privacy:** location precision reduction for public views, a privacy page, and account recovery and security controls.
- **Quality:** strict TypeScript, ESLint, 686 tests (Vitest + Playwright) and CI on every pull request: lint → typecheck → test → build.

## Tech stack

`Next.js (App Router)` · `TypeScript` · `PostgreSQL + PostGIS` · `Prisma` · `Supabase` · `WebCrypto` · `Gemini` · `Groq` · `Ollama` · `TomTom` · `Tailwind` · `Vitest` · `Playwright` · `Sentry` · `Vercel` · `GitHub Actions`

## Run it locally

```bash
git clone https://github.com/sk101-art/CivicPulse && cd CivicPulse
npm install
cp .env.example .env.local      # works without any API keys (keys-later mode)
npx prisma migrate deploy && npm run db:seed
npm run dev                     # http://localhost:3000
npm test                        # needs DATABASE_URL_TEST (a separate test database)
```

Full configuration, environment variables and deployment: **[docs/SETUP.md](docs/SETUP.md)** · Operations runbook and checklists: **[docs/ops/](docs/ops/)**

---

<div align="center">
<sub>Independent, non-commercial civic-tech project for Greater Bengaluru · built by <a href="https://github.com/sk101-art">Sujay K</a></sub>
</div>
