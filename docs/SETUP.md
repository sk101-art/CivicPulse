# CivicPulse: setup and configuration

## Getting Started

### Prerequisites
- Node.js 20+ and npm
- PostgreSQL 16+ with the `postgis` extension enabled
- Environment file (`.env` and `.env.local`)

### Installation & Database Setup

1. **Clone and install dependencies:**
   ```bash
   git clone https://github.com/your-org/civicpulse.git
   cd civicpulse/miniproject
   npm install
   ```

2. **Configure environment:**
   Create a `.env.local` file (see the [Environment Variables](#5-environment-variables) table below).

3. **Run database migrations and seed:**
   ```bash
   npx prisma migrate deploy
   npm run db:seed
   ```

4. **Start the local development server:**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Environment Variables

CivicPulse operates in **Keys-Later Mode** (`docs/plan/KEYS_LATER.md`): any external API without an active key gracefully falls back to synthetic fixtures or displays `"disabled — key not set"` without breaking core application functionality.

| Variable | Required? | Default | Description |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Optional | `development` | Node environment (`development`, `test`, `production`). |
| `APP_DATABASE_URL` | **Required** | - | PostgreSQL connection URL with pooled connection for app queries. |
| `DIRECT_DATABASE_URL` | Optional | - | Direct PostgreSQL connection URL for Prisma migrations. |
| `NEXTAUTH_URL` | **Required** | `http://localhost:3000` | Canonical root URL of the application. |
| `NEXTAUTH_SECRET` | **Required** | - | Cryptographic secret for signing session JWT tokens. |
| `SEED_DESK_PASSWORD` | Optional | - | Baseline password used by `npm run db:seed` for seeded desk officers. |
| `SUPABASE_URL` | Optional | - | Supabase project URL for remote PostgreSQL / storage. |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional | - | Supabase service role key for administrative storage tasks. |
| `SUPABASE_EVIDENCE_BUCKET` | Optional | `evidence` | S3-compatible evidence storage bucket name. |
| `TOMTOM_API_KEY` | Optional | - | TomTom API key for routing & traffic. When unset, routing falls back to synthetic safe routes. |
| `GEMINI_API_KEY` | Optional | - | Google Gemini API key for photo triage (G1) and sentence explainers (G7). |
| `GEMINI_MODEL` | Optional | `gemini-2.5-flash` | Gemini model name used in the primary provider chain. |
| `GROQ_API_KEY` | Optional | - | Groq API key for vision comparisons (G2) and text backup. |
| `GROQ_MODEL_VISION` | Optional | `qwen/qwen3.8-27b` | Groq vision model identifier. |
| `GROQ_MODEL_TEXT` | Optional | `openai/gpt-oss-120b` | Groq text model identifier. |
| `AI_DAILY_CALL_CAP` | Optional | `400` | Maximum combined external LLM calls per day across all users. |
| `AI_FEATURES` | Optional | `G1,G2,G7` | Comma-separated list of active AI features. |
| `REDDIT_CLIENT_ID` | Optional | - | Reddit API client ID for social civic signal radar (G5). |
| `REDDIT_CLIENT_SECRET` | Optional | - | Reddit API client secret. |
| `REDDIT_USER_AGENT` | Optional | - | Reddit API user agent string. |
| `APP_REGION` | Optional | `IN` | Operating country code (defaults to India). |
| `VAPID_PRIVATE_KEY` | Optional | - | VAPID private key for web push notifications. |
| `VAPID_SUBJECT` | Optional | `mailto:you@example.com` | Contact email associated with VAPID web push. |
| `JOB_SECRET` | Optional | - | Secret bearer token required to invoke scheduled `/api/jobs/*` cron endpoints. |
| `APP_TIMEZONE` | Optional | `Asia/Kolkata` | Local timezone for SLA calculations and timestamps. |

---

## Testing & Quality Gate

Every task and pull request must strictly pass the full quality gate (Rule 7):

```bash
# 1. Static Analysis & Linting
npm run lint

# 2. Strict TypeScript Compilation
npm run typecheck

# 3. Unit & Contract Test Suite (34+ suites, 190+ tests)
npm test

# 4. Production Webpack Build
npm run build

# 5. Playwright End-to-End Suite
npm run e2e
```

---

## Data Sources & Attributions

CivicPulse is built upon open municipal data and civic services:
- **OpenStreetMap (OSM):** Road networks and geometry extracted via the Overpass API under the Open Database License (ODbL).
- **Open-Meteo:** Meteorological historical and forecast rainfall data for road flood memory.
- **TomTom Maps:** Routing algorithms and real-time traffic flow index (fallback to synthetic routing when key not configured).
- **OpenCity Bengaluru:** Greater Bengaluru Authority (GBA) ward boundary polygon datasets.
- **DULT Karnataka:** Bengaluru Metropolitan Transport Corporation (BMTC) public GTFS transit feeds.

---

## Municipal Public Record & Non-Commercial Notice

CivicPulse is an independent, non-commercial civic technology initiative designed to enhance municipal accountability, road safety, and citizen-authority collaboration across Greater Bengaluru. All public truth ledger entries and inspection histories are cryptographically verifiable records.
