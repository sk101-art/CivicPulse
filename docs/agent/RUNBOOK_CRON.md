# Runbook: Supabase Cron (`pg_cron` + `pg_net`) & Uptime Monitoring

## 1. Enable `pg_cron` and `pg_net` in Supabase
1. Open the Supabase Dashboard for the production project.
2. Go to **Database → Extensions**.
3. Enable `pg_cron` and `pg_net`.

## 2. Add Vault Secrets
In the Supabase SQL Editor, store the app URL and job secret in Supabase Vault (never commit secrets into SQL migrations):

```sql
SELECT vault.create_secret('https://civic-pulse-cyan-ten.vercel.app', 'civicpulse_app_url');
SELECT vault.create_secret('<YOUR_JOB_SECRET>', 'civicpulse_job_secret');
```

*(If you enabled `pg_cron` / `pg_net` or added Vault secrets after the migration already ran, re-run the `DO $$ ... $$` block from `prisma/migrations/<g01-supabase-cron>/migration.sql` in the SQL Editor once to register the jobs.)*

## 3. Verify Cron Jobs
```sql
SELECT jobid, jobname, schedule, active FROM cron.job ORDER BY jobname;
SELECT jobid, status, return_message, start_time, end_time
FROM cron.job_run_details
ORDER BY start_time DESC
LIMIT 20;
```

## 4. Why Supabase `pg_cron` (not Vercel Cron) & Keep-Alive
- **Do not use Vercel Cron:** Vercel Hobby allows only 2 cron jobs at once-a-day precision with up to 1 hour of jitter, which cannot run a 2-minute `notifications` job or frequent SLA/traffic jobs.
- **Keep-alive:** Regular `pg_cron` activity also prevents the Supabase free-tier project from pausing after 7 days of inactivity, so the cron jobs are load-bearing for uptime, not just for features.
- `.github/workflows/jobs.yml` remains active as a backup running every 6 hours (`0 */6 * * *`) and supports manual `workflow_dispatch` runs for individual jobs.

## 5. Uptime Monitoring (`[USER INPUT]`)
Set up a free external monitor (UptimeRobot or Better Stack):
- **URL:** `https://civic-pulse-cyan-ten.vercel.app/api/health`
- **Method:** `GET`
- **Interval:** 5 minutes
- **Keyword / Assertion:** response body contains `"status":"ok"` (HTTP 200).
