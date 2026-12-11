ALTER TABLE "enquiries" ADD COLUMN IF NOT EXISTS "customerId" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'enquiries_customerId_fkey'
      AND conrelid = '"enquiries"'::regclass
  ) THEN
    ALTER TABLE "enquiries"
    ADD CONSTRAINT "enquiries_customerId_fkey"
    FOREIGN KEY ("customerId") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "enquiries_customerId_idx" ON "enquiries"("customerId");
