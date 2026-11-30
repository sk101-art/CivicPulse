-- G05: Schedule notifications delivery job every 2 minutes on Supabase pg_cron + pg_net.
-- Safe no-op when pg_cron, pg_net, or Vault secrets are absent (e.g. test DB).
DO $$
DECLARE
  v_app_url text;
  v_job_secret text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'pg_cron or pg_net not enabled; skipping notifications cron registration.';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.views
    WHERE table_schema = 'vault' AND table_name = 'decrypted_secrets'
  ) THEN
    RAISE NOTICE 'vault.decrypted_secrets not available; skipping notifications cron registration.';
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
    RAISE NOTICE 'Vault secrets not set; skipping notifications cron registration.';
    RETURN;
  END IF;

  v_app_url := rtrim(v_app_url, '/');

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'civicpulse-notifications') THEN
    PERFORM cron.unschedule('civicpulse-notifications');
  END IF;

  PERFORM cron.schedule(
    'civicpulse-notifications',
    '*/2 * * * *',
    format(
      $cmd$SELECT net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-secret', %L), body := '{}'::jsonb);$cmd$,
      v_app_url || '/api/jobs/notifications',
      v_job_secret
    )
  );
END $$;
