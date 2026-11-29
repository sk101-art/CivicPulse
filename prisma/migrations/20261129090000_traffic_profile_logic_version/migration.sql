-- Profiles built before probe validation and unit-consistent blending are version 1 and are not
-- reused; the application rebuilds them as version 2 on demand and in the scheduled job.
ALTER TABLE "PlaceTrafficProfile" ADD COLUMN IF NOT EXISTS "logicVersion" INTEGER NOT NULL DEFAULT 1;
