-- Commuter impact aggregates (additive only). No user or trip data is stored.
CREATE TABLE IF NOT EXISTS "HazardImpactDaily" (
  "id" TEXT NOT NULL,
  "issueId" TEXT NOT NULL,
  "day" DATE NOT NULL,
  "tripsRerouted" INTEGER NOT NULL DEFAULT 0,
  "secondsAdded" INTEGER NOT NULL DEFAULT 0,
  "tripsPassed" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HazardImpactDaily_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "HazardImpactDaily_issueId_day_key" ON "HazardImpactDaily"("issueId", "day");
CREATE INDEX IF NOT EXISTS "HazardImpactDaily_day_idx" ON "HazardImpactDaily"("day");

-- Guard is schema-qualified: another schema in the same database (e.g. `test`) must not make
-- this skip the constraint here.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'HazardImpactDaily_issueId_fkey' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "HazardImpactDaily"
      ADD CONSTRAINT "HazardImpactDaily_issueId_fkey"
      FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
