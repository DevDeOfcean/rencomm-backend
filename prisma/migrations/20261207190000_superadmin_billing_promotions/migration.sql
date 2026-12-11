ALTER TABLE "subscription_plans"
ADD COLUMN IF NOT EXISTS "discountPercent" DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE "app_subscriptions"
ADD COLUMN IF NOT EXISTS "planId" TEXT,
ADD COLUMN IF NOT EXISTS "originalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "discountAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "promoCodeId" TEXT,
ADD COLUMN IF NOT EXISTS "promoCode" TEXT;

CREATE TABLE IF NOT EXISTS "promo_codes" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "campaignName" TEXT NOT NULL,
  "description" TEXT,
  "discountPercent" DOUBLE PRECISION NOT NULL,
  "planId" TEXT,
  "startsAt" TEXT,
  "endsAt" TEXT,
  "maxRedemptions" INTEGER,
  "redemptionCount" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'Active',
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL,
  CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "promo_codes_code_key" ON "promo_codes"("code");
CREATE INDEX IF NOT EXISTS "app_subscriptions_planId_idx" ON "app_subscriptions"("planId");
CREATE INDEX IF NOT EXISTS "app_subscriptions_promoCodeId_idx" ON "app_subscriptions"("promoCodeId");
CREATE INDEX IF NOT EXISTS "promo_codes_planId_idx" ON "promo_codes"("planId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_subscriptions_planId_fkey') THEN
    ALTER TABLE "app_subscriptions"
    ADD CONSTRAINT "app_subscriptions_planId_fkey"
    FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_subscriptions_promoCodeId_fkey') THEN
    ALTER TABLE "app_subscriptions"
    ADD CONSTRAINT "app_subscriptions_promoCodeId_fkey"
    FOREIGN KEY ("promoCodeId") REFERENCES "promo_codes"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'promo_codes_planId_fkey') THEN
    ALTER TABLE "promo_codes"
    ADD CONSTRAINT "promo_codes_planId_fkey"
    FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
