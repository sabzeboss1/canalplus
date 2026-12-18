-- Migration additive : Module Fiche Contact & Audience Statuts WhatsApp
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "contactCardSentAt" TIMESTAMP(3);
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "savedInPhone" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "savedInPhoneAt" TIMESTAMP(3);

ALTER TABLE "CanalSubscriber" ADD COLUMN IF NOT EXISTS "contactCardSentAt" TIMESTAMP(3);
ALTER TABLE "CanalSubscriber" ADD COLUMN IF NOT EXISTS "savedInPhone" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CanalSubscriber" ADD COLUMN IF NOT EXISTS "savedInPhoneAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "StatusContact" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "realPhone" TEXT,
    "whatsappLid" TEXT,
    "fullName" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "contactCardSentAt" TIMESTAMP(3),
    "savedInPhone" BOOLEAN NOT NULL DEFAULT false,
    "savedInPhoneAt" TIMESTAMP(3),
    "optOut" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StatusContact_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StatusContact_phone_key" ON "StatusContact"("phone");
CREATE INDEX IF NOT EXISTS "StatusContact_savedInPhone_contactCardSentAt_idx" ON "StatusContact"("savedInPhone", "contactCardSentAt");
