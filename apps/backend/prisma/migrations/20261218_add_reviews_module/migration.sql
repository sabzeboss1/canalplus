-- Migration additive : Module Avis Clients (Google & Trustpilot)
CREATE TABLE IF NOT EXISTS "ReviewCampaign" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "platformMode" TEXT NOT NULL DEFAULT 'ROTATION',
    "flowMode" TEXT NOT NULL DEFAULT 'TWO_STEP',
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "maxPerDay" INTEGER NOT NULL DEFAULT 12,
    "totalTargets" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewCampaign_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ReviewRequest" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "sourceEntityId" TEXT,
    "customerName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "realPhone" TEXT,
    "whatsappLid" TEXT,
    "platform" TEXT NOT NULL DEFAULT 'GOOGLE',
    "flowMode" TEXT NOT NULL DEFAULT 'TWO_STEP',
    "shortCode" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "satisfactionScore" INTEGER,
    "feedbackText" TEXT,
    "clickCount" INTEGER NOT NULL DEFAULT 0,
    "scheduledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "linkSentAt" TIMESTAMP(3),
    "clickedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ReviewRequest_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "ReviewCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ReviewRequest_shortCode_key" ON "ReviewRequest"("shortCode");
CREATE INDEX IF NOT EXISTS "ReviewRequest_phone_idx" ON "ReviewRequest"("phone");
CREATE INDEX IF NOT EXISTS "ReviewRequest_status_scheduledAt_idx" ON "ReviewRequest"("status", "scheduledAt");
CREATE INDEX IF NOT EXISTS "ReviewRequest_campaignId_idx" ON "ReviewRequest"("campaignId");
