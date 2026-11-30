-- CreateEnum
CREATE TYPE "EscalationLevel" AS ENUM ('L1', 'L2', 'L3');

-- CreateTable
CREATE TABLE "EscalationContact" (
    "id" TEXT NOT NULL,
    "wardId" TEXT,
    "zone" TEXT,
    "level" "EscalationLevel" NOT NULL,
    "title" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "whatsapp" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EscalationContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Escalation" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "level" "EscalationLevel" NOT NULL,
    "contactId" TEXT NOT NULL,
    "triggeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedBy" TEXT,
    "note" TEXT,

    CONSTRAINT "Escalation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EscalationContact_wardId_level_active_idx" ON "EscalationContact"("wardId", "level", "active");

-- CreateIndex
CREATE INDEX "EscalationContact_zone_level_active_idx" ON "EscalationContact"("zone", "level", "active");

-- CreateIndex
CREATE INDEX "Escalation_issueId_level_idx" ON "Escalation"("issueId", "level");

-- CreateIndex
CREATE INDEX "Escalation_issueId_triggeredAt_idx" ON "Escalation"("issueId", "triggeredAt");

-- AddForeignKey
ALTER TABLE "EscalationContact" ADD CONSTRAINT "EscalationContact_wardId_fkey" FOREIGN KEY ("wardId") REFERENCES "Ward"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "EscalationContact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Schedule hourly escalations job in Supabase pg_cron when available
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.schedule(
      'civicpulse_escalations',
      '0 * * * *',
      $cron$SELECT public.civicpulse_trigger_job('escalations');$cron$
    );
  END IF;
EXCEPTION
  WHEN undefined_function OR insufficient_privilege OR undefined_table THEN
    NULL;
END $$;
