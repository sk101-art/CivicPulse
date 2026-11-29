-- G01: Schedule CivicPulse background jobs on Supabase pg_cron + pg_net.
-- Safe no-op when pg_cron, pg_net, or Vault secrets are not present (e.g. test DB).
DO $$
DECLARE
  v_app_url text;
  v_job_secret text;
  v_job record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'pg_cron or pg_net not enabled; skipping cron registration.';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.views
    WHERE table_schema = 'vault' AND table_name = 'decrypted_secrets'
  ) THEN
    RAISE NOTICE 'vault.decrypted_secrets not available; skipping cron registration.';
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_app_url
  FROM vault.decrypted_secrets
  WHERE name = 'civicpulse_app_url'
  LIMIT 1;

  SELECT decrypted_secret INTO v_job_secret
  FROM vault.decrypted_secrets
  WHERE name = 'civicpulse_job_secret'
  LIMIT 1;

  IF v_app_url IS NULL OR length(trim(v_app_url)) = 0
     OR v_job_secret IS NULL OR length(trim(v_job_secret)) = 0 THEN
    RAISE NOTICE 'Vault secrets civicpulse_app_url / civicpulse_job_secret not set; skipping cron registration.';
    RETURN;
  END IF;

  v_app_url := rtrim(v_app_url, '/');

  FOR v_job IN
    SELECT * FROM (VALUES
      ('civicpulse-sla-check',          '*/30 * * * *', 'sla-check'),
      ('civicpulse-ai-queue',           '*/30 * * * *', 'ai-queue'),
      ('civicpulse-weather',            '15 * * * *',   'weather'),
      ('civicpulse-priority-recompute', '15 * * * *',   'priority-recompute'),
      ('civicpulse-durability',         '15 * * * *',   'durability'),
      ('civicpulse-traffic-sample',     '0 */2 * * *',  'traffic-sample'),
      ('civicpulse-traffic-profile',    '30 */2 * * *', 'traffic-profile'),
      ('civicpulse-repair-windows',     '40 */2 * * *', 'repair-windows'),
      ('civicpulse-insights',           '45 0 * * *',   'insights'),
      ('civicpulse-ai-assess',          '50 */6 * * *', 'ai-assess')
    ) AS t(job_name, cron_expr, endpoint_name)
  LOOP
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = v_job.job_name) THEN
      PERFORM cron.unschedule(v_job.job_name);
    END IF;

    PERFORM cron.schedule(
      v_job.job_name,
      v_job.cron_expr,
      format(
        $cmd$SELECT net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-secret', %L), body := '{}'::jsonb);$cmd$,
        v_app_url || '/api/jobs/' || v_job.endpoint_name,
        v_job_secret
      )
    );
  END LOOP;
END $$;
