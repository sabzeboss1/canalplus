-- Migration additive : Onboarding client, vérification WhatsApp & récupération des dates inconnues Canal+
ALTER TABLE "CanalSubscriber" ADD COLUMN IF NOT EXISTS "onboardingStatus" TEXT NOT NULL DEFAULT 'NOT_SENT';
ALTER TABLE "CanalSubscriber" ADD COLUMN IF NOT EXISTS "onboardingSentAt" TIMESTAMP(3);
ALTER TABLE "CanalSubscriber" ADD COLUMN IF NOT EXISTS "whatsappVerified" BOOLEAN;
CREATE INDEX IF NOT EXISTS "CanalSubscriber_onboardingStatus_idx" ON "CanalSubscriber"("onboardingStatus");

ALTER TABLE "CanalSubscription" ALTER COLUMN "startDate" DROP NOT NULL;
ALTER TABLE "CanalSubscription" ALTER COLUMN "endDate" DROP NOT NULL;
ALTER TABLE "CanalSubscription" ADD COLUMN IF NOT EXISTS "datesConfirmed" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "CanalSubscription" ADD COLUMN IF NOT EXISTS "lastManagerAlertAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "CanalSubscription_datesConfirmed_status_idx" ON "CanalSubscription"("datesConfirmed", "status");
