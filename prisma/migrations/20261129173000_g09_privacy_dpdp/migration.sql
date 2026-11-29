-- AlterTable User
ALTER TABLE "User" ADD COLUMN "consentVersion" TEXT;
ALTER TABLE "User" ADD COLUMN "consentAcceptedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);

-- AlterTable Report
ALTER TABLE "Report" ADD COLUMN "originalPath" TEXT;
ALTER TABLE "Report" ADD COLUMN "derivativeUrl" TEXT;
ALTER TABLE "Report" ADD COLUMN "derivativePath" TEXT;
ALTER TABLE "Report" ADD COLUMN "sourcePhotoSha256" TEXT;
ALTER TABLE "Report" ADD COLUMN "exifStripped" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Report" ADD COLUMN "blurRegions" JSONB;
ALTER TABLE "Report" ADD COLUMN "blurredAt" TIMESTAMP(3);
ALTER TABLE "Report" ADD COLUMN "originalDeletedAt" TIMESTAMP(3);
ALTER TABLE "Report" ADD COLUMN "sizeBytes" INTEGER;

-- CreateTable StorageUsageSnapshot
CREATE TABLE "StorageUsageSnapshot" (
    "id" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "totalBytes" BIGINT NOT NULL,
    "fileCount" INTEGER NOT NULL,
    "limitBytes" BIGINT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StorageUsageSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StorageUsageSnapshot_bucket_recordedAt_idx" ON "StorageUsageSnapshot"("bucket", "recordedAt");

-- Schedule G09 blur, retention, and storage jobs in Supabase pg_cron when available
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.schedule(
      'civicpulse_blur',
      '*/15 * * * *',
      $cron$SELECT public.civicpulse_trigger_job('blur');$cron$
    );
    PERFORM cron.schedule(
      'civicpulse_retention',
      '0 3 * * *',
      $cron$SELECT public.civicpulse_trigger_job('retention');$cron$
    );
    PERFORM cron.schedule(
      'civicpulse_storage',
      '0 */6 * * *',
      $cron$SELECT public.civicpulse_trigger_job('storage');$cron$
    );
  END IF;
EXCEPTION
  WHEN undefined_function OR insufficient_privilege OR undefined_table THEN
    NULL;
END $$;
