-- Migration additive : Module Canal+ (Abonnés, Abonnements, Rappels WhatsApp, Messages)
CREATE TABLE IF NOT EXISTS "CanalSubscriber" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "realPhone" TEXT,
    "whatsappLid" TEXT,
    "fullName" TEXT NOT NULL,
    "preferredPaymentMethod" TEXT,
    "notes" TEXT,
    "optOut" BOOLEAN NOT NULL DEFAULT false,
    "optOutAt" TIMESTAMP(3),
    "lastInboundAt" TIMESTAMP(3),
    "lastOutboundAt" TIMESTAMP(3),
    "assignedAgentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanalSubscriber_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CanalSubscriber_assignedAgentId_fkey" FOREIGN KEY ("assignedAgentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "CanalSubscriber_phone_key" ON "CanalSubscriber"("phone");
CREATE INDEX IF NOT EXISTS "CanalSubscriber_assignedAgentId_idx" ON "CanalSubscriber"("assignedAgentId");

CREATE TABLE IF NOT EXISTS "CanalSubscription" (
    "id" TEXT NOT NULL,
    "subscriberId" TEXT NOT NULL,
    "decoderNumber" TEXT NOT NULL,
    "bouquet" TEXT NOT NULL,
    "durationMonths" INTEGER NOT NULL DEFAULT 1,
    "amountFcfa" INTEGER NOT NULL DEFAULT 5000,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "renewalIntent" TEXT NOT NULL DEFAULT 'NONE',
    "intentDetectedAt" TIMESTAMP(3),
    "intentSummary" TEXT,
    "requestedBouquet" TEXT,
    "promisedPayDate" TIMESTAMP(3),
    "paymentManagerId" TEXT,
    "forwardedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "paidAmountFcfa" INTEGER,
    "paymentMethod" TEXT,
    "paymentReference" TEXT,
    "lastReminderType" TEXT,
    "lastRemindedAt" TIMESTAMP(3),
    "reminderCount" INTEGER NOT NULL DEFAULT 0,
    "renewedFromId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanalSubscription_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CanalSubscription_subscriberId_fkey" FOREIGN KEY ("subscriberId") REFERENCES "CanalSubscriber"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CanalSubscription_paymentManagerId_fkey" FOREIGN KEY ("paymentManagerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "CanalSubscription_endDate_status_idx" ON "CanalSubscription"("endDate", "status");
CREATE INDEX IF NOT EXISTS "CanalSubscription_renewalIntent_paymentManagerId_idx" ON "CanalSubscription"("renewalIntent", "paymentManagerId");
CREATE INDEX IF NOT EXISTS "CanalSubscription_subscriberId_createdAt_idx" ON "CanalSubscription"("subscriberId", "createdAt");
CREATE INDEX IF NOT EXISTS "CanalSubscription_decoderNumber_idx" ON "CanalSubscription"("decoderNumber");

CREATE TABLE IF NOT EXISTS "CanalReminder" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "subscriberId" TEXT NOT NULL,
    "reminderType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "message" TEXT NOT NULL,
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CanalReminder_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CanalReminder_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "CanalSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CanalReminder_subscriberId_fkey" FOREIGN KEY ("subscriberId") REFERENCES "CanalSubscriber"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "CanalReminder_subscriptionId_reminderType_idx" ON "CanalReminder"("subscriptionId", "reminderType");
CREATE INDEX IF NOT EXISTS "CanalReminder_status_scheduledAt_idx" ON "CanalReminder"("status", "scheduledAt");

CREATE TABLE IF NOT EXISTS "CanalMessage" (
    "id" TEXT NOT NULL,
    "subscriberId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "direction" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "messageType" TEXT NOT NULL DEFAULT 'text',
    "whatsappMessageId" TEXT,
    "detectedIntent" TEXT,
    "sentByAgentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CanalMessage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CanalMessage_subscriberId_fkey" FOREIGN KEY ("subscriberId") REFERENCES "CanalSubscriber"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "CanalMessage_whatsappMessageId_key" ON "CanalMessage"("whatsappMessageId");
CREATE INDEX IF NOT EXISTS "CanalMessage_subscriberId_createdAt_idx" ON "CanalMessage"("subscriberId", "createdAt");
