-- G02: Field crew logins (additive only)
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'FIELD';

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Personnel"
  ADD COLUMN IF NOT EXISTS "userId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Personnel_userId_key" ON "Personnel"("userId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Personnel_userId_fkey'
  ) THEN
    ALTER TABLE "Personnel"
      ADD CONSTRAINT "Personnel_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
