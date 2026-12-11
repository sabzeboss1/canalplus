import ExcelJS from 'exceljs';
import { prisma } from '../../plugins/prisma.js';
import { emitCanalIntentAlert, emitCanalUpdated } from '../../plugins/socketio.js';
import { isWithinSendingHours } from '../followups/followups.service.js';
import { whatsAppService } from '../whatsapp/whatsapp.service.js';
import { analyzeCanalPaymentIntent } from './subscriptions.intent.js';
import { CanalSettings, getCanalSettings } from './subscriptions.settings.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const randInt = (min: number, max: number) => Math.floor(min + Math.random() * (max - min + 1));

export function normalizeCanalPhone(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('@lid')) return trimmed;
  let digits = trimmed.split('@')[0].replace(/\D/g, '');
  if ((digits.startsWith('06') || digits.startsWith('07')) && digits.length === 10) {
    digits = '33' + digits.substring(1);
  }
  if (digits.startsWith('6') && digits.length === 9) {
    digits = '237' + digits;
  }
  return digits ? `+${digits}` : '';
}

export function addMonthsToDate(baseDate: Date, months: number): Date {
  const d = new Date(baseDate.getTime());
  const targetDay = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < targetDay) {
    d.setDate(0);
  }
  return d;
}

export function startOfDayInTimezone(date: Date, timezone: string): Date {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    return new Date(`${parts}T00:00:00.000Z`);
  } catch {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }
}

export function computeDaysRemaining(endDate: Date, now = new Date(), timezone = 'Africa/Douala'): number {
  const today = startOfDayInTimezone(now, timezone);
  const target = startOfDayInTimezone(endDate, timezone);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export function formatDateFr(date: Date, timezone = 'Africa/Douala'): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      timeZone: timezone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatFcfa(amount: number): string {
  return `${Math.round(amount).toLocaleString('fr-FR')} FCFA`;
}

export function renderCanalTemplate(
  template: string,
  vars: {
    fullName?: string | null;
    decoderNumber: string;
    bouquet: string;
    endDate: Date;
    amountFcfa: number;
    daysRemaining: number;
    timezone?: string;
  }
): string {
  const firstName = (vars.fullName || '').trim().split(/\s+/)[0] || '';
  const daysLabel =
    vars.daysRemaining > 1
      ? `${vars.daysRemaining} jours`
      : vars.daysRemaining === 1
      ? '1 jour'
      : vars.daysRemaining === 0
      ? "aujourd'hui"
      : `${Math.abs(vars.daysRemaining)} jour(s) de retard`;

  return template
    .replace(/\{prenom\}/gi, firstName)
    .replace(/\{nom\}/gi, (vars.fullName || '').trim())
    .replace(/\{decodeur\}/gi, vars.decoderNumber)
    .replace(/\{formule\}/gi, vars.bouquet)
    .replace(/\{date_fin\}/gi, formatDateFr(vars.endDate, vars.timezone))
    .replace(/\{jours_restants\}/gi, daysLabel)
    .replace(/\{montant\}/gi, formatFcfa(vars.amountFcfa))
    .replace(/[ \t]+([,.])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function resolveReminderTypeForDays(
  daysRemaining: number,
  settings: Pick<CanalSettings, 'reminderDaysBefore' | 'postExpiryDays'>
): string | null {
  if (daysRemaining >= 0 && settings.reminderDaysBefore.includes(daysRemaining)) {
    return `J_MINUS_${daysRemaining}`;
  }
  if (daysRemaining < 0) {
    const daysAfter = Math.abs(daysRemaining);
    if (settings.postExpiryDays.includes(daysAfter)) {
      return `J_PLUS_${daysAfter}`;
    }
  }
  return null;
}

export function computeLiveStatus(sub: { status: string; endDate: Date }, now = new Date()): string {
  if (sub.status === 'RENEWED' || sub.status === 'CANCELLED') return sub.status;
  const days = computeDaysRemaining(new Date(sub.endDate), now);
  if (days < 0) return 'EXPIRED';
  if (days <= 4) return 'EXPIRING_SOON';
  return 'ACTIVE';
}

export class SubscriptionsService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  public start(intervalMs = 5 * 60_000) {
    if (this.timer) return;
    console.log('✓ [Canal+] Planificateur de rappels abonnements démarré (tick 5 min)');
    this.timer = setInterval(() => {
      this.tick().catch((e) => console.error('[Canal+] Erreur tick rappels:', e?.message || e));
    }, intervalMs);
  }

  public stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async pickPaymentManagerId(
    preferredManagerId?: string | null,
    settings?: CanalSettings
  ): Promise<string | null> {
    if (preferredManagerId) return preferredManagerId;
    const cfg = settings || (await getCanalSettings());
    if (cfg.defaultPaymentManagerId) return cfg.defaultPaymentManagerId;

    const agents = await prisma.user.findMany({
      where: { role: 'agent', isActive: true },
      orderBy: [{ lastAssignedAt: 'asc' }, { createdAt: 'asc' }],
      take: 1,
    });
    if (agents.length > 0) {
      await prisma.user
        .update({ where: { id: agents[0].id }, data: { lastAssignedAt: new Date() } })
        .catch(() => undefined);
      return agents[0].id;
    }

    const admin = await prisma.user.findFirst({ where: { role: 'admin' }, select: { id: true } });
    return admin?.id || null;
  }

  /**
   * Crée ou met à jour un abonné par téléphone et enregistre un nouvel abonnement Canal+.
   */
  public async createSubscription(input: {
    fullName: string;
    phone: string;
    decoderNumber: string;
    bouquet: string;
    durationMonths?: number;
    amountFcfa?: number;
    startDate: string | Date;
    endDate?: string | Date;
    preferredPaymentMethod?: string | null;
    paymentManagerId?: string | null;
    notes?: string | null;
  }) {
    const phone = normalizeCanalPhone(input.phone);
    if (!phone) {
      throw new Error('Numéro de téléphone invalide');
    }

    const decoderNumber = input.decoderNumber.trim().replace(/\s+/g, '');
    if (!decoderNumber) {
      throw new Error('Numéro de décodeur / carte Canal+ requis');
    }

    const startDate = new Date(input.startDate);
    if (isNaN(startDate.getTime())) {
      throw new Error("Date d'abonnement (début) invalide");
    }

    const durationMonths = Math.max(1, Math.min(24, Number(input.durationMonths || 1)));
    const endDate = input.endDate ? new Date(input.endDate) : addMonthsToDate(startDate, durationMonths);
    if (isNaN(endDate.getTime())) {
      throw new Error("Date de fin d'abonnement invalide");
    }

    const settings = await getCanalSettings();
    const matchedBouquet = settings.bouquetCatalog.find(
      (b) => b.code.toLowerCase() === input.bouquet.trim().toLowerCase() || b.label.toLowerCase() === input.bouquet.trim().toLowerCase()
    );
    const amountFcfa =
      typeof input.amountFcfa === 'number' && !isNaN(input.amountFcfa) && input.amountFcfa >= 0
        ? Math.round(input.amountFcfa)
        : (matchedBouquet?.monthlyPriceFcfa || 5000) * durationMonths;

    const subscriber = await prisma.canalSubscriber.upsert({
      where: { phone },
      create: {
        phone,
        realPhone: phone.includes('@lid') ? null : phone,
        fullName: input.fullName.trim(),
        preferredPaymentMethod: input.preferredPaymentMethod || null,
        notes: input.notes || null,
        assignedAgentId: input.paymentManagerId || null,
      },
      update: {
        fullName: input.fullName.trim(),
        ...(input.preferredPaymentMethod !== undefined ? { preferredPaymentMethod: input.preferredPaymentMethod } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.paymentManagerId ? { assignedAgentId: input.paymentManagerId } : {}),
      },
    });

    const liveStatus = computeLiveStatus({ status: 'ACTIVE', endDate });

    const subscription = await prisma.canalSubscription.create({
      data: {
        subscriberId: subscriber.id,
        decoderNumber,
        bouquet: matchedBouquet?.label || input.bouquet.trim(),
        durationMonths,
        amountFcfa,
        startDate,
        endDate,
        status: liveStatus,
        paymentManagerId: input.paymentManagerId || subscriber.assignedAgentId || null,
      },
      include: {
        subscriber: true,
        paymentManager: { select: { id: true, name: true, email: true } },
      },
    });

    emitCanalUpdated(subscription);
    return this.enrichSubscription(subscription);
  }

  public enrichSubscription(sub: any) {
    const daysRemaining = computeDaysRemaining(new Date(sub.endDate));
    const computedStatus = computeLiveStatus(sub);
    return {
      ...sub,
      daysRemaining,
      computedStatus,
    };
  }

  public async listSubscriptions(params: {
    filter?: string; // all | expiring | ready_to_pay | expired | renewed
    search?: string;
    paymentManagerId?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 25));
    const now = new Date();
    const todayStart = startOfDayInTimezone(now, 'Africa/Douala');
    const inFourDays = new Date(todayStart.getTime() + 5 * 86_400_000 - 1);

    const where: any = {};

    if (params.paymentManagerId) {
      where.OR = [{ paymentManagerId: params.paymentManagerId }, { subscriber: { assignedAgentId: params.paymentManagerId } }];
    }

    if (params.search) {
      const q = params.search.trim();
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { decoderNumber: { contains: q, mode: 'insensitive' } },
            { bouquet: { contains: q, mode: 'insensitive' } },
            { subscriber: { fullName: { contains: q, mode: 'insensitive' } } },
            { subscriber: { phone: { contains: q } } },
          ],
        },
      ];
    }

    if (params.filter === 'expiring') {
      where.status = { notIn: ['RENEWED', 'CANCELLED'] };
      where.endDate = { gte: todayStart, lte: inFourDays };
    } else if (params.filter === 'ready_to_pay') {
      where.status = { notIn: ['RENEWED', 'CANCELLED'] };
      where.renewalIntent = { in: ['WILL_PAY', 'CHANGE_BOUQUET'] };
    } else if (params.filter === 'expired') {
      where.status = { notIn: ['RENEWED', 'CANCELLED'] };
      where.endDate = { lt: todayStart };
    } else if (params.filter === 'renewed') {
      where.status = 'RENEWED';
    }

    const [total, items] = await Promise.all([
      prisma.canalSubscription.count({ where }),
      prisma.canalSubscription.findMany({
        where,
        include: {
          subscriber: true,
          paymentManager: { select: { id: true, name: true, email: true } },
          reminders: { orderBy: { createdAt: 'desc' }, take: 5 },
        },
        orderBy:
          params.filter === 'renewed'
            ? [{ paidAt: 'desc' }, { updatedAt: 'desc' }]
            : [{ endDate: 'asc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: items.map((s) => this.enrichSubscription(s)),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  public async getSubscriptionDetail(id: string) {
    const sub = await prisma.canalSubscription.findUnique({
      where: { id },
      include: {
        subscriber: {
          include: {
            messages: { orderBy: { createdAt: 'asc' }, take: 100 },
          },
        },
        paymentManager: { select: { id: true, name: true, email: true } },
        reminders: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!sub) return null;
    return this.enrichSubscription(sub);
  }

  public async updateSubscription(
    id: string,
    data: Partial<{
      fullName: string;
      phone: string;
      decoderNumber: string;
      bouquet: string;
      amountFcfa: number;
      durationMonths: number;
      startDate: string;
      endDate: string;
      status: string;
      renewalIntent: string;
      paymentManagerId: string | null;
      notes: string | null;
    }>
  ) {
    const existing = await prisma.canalSubscription.findUnique({
      where: { id },
      include: { subscriber: true },
    });
    if (!existing) throw new Error('Abonnement introuvable');

    if (data.fullName !== undefined || data.phone !== undefined || data.notes !== undefined) {
      const nextPhone = data.phone ? normalizeCanalPhone(data.phone) : existing.subscriber.phone;
      await prisma.canalSubscriber.update({
        where: { id: existing.subscriberId },
        data: {
          ...(data.fullName !== undefined ? { fullName: data.fullName.trim() } : {}),
          ...(nextPhone ? { phone: nextPhone } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
        },
      });
    }

    const nextEndDate = data.endDate ? new Date(data.endDate) : existing.endDate;
    const nextStatus =
      data.status ||
      (existing.status === 'RENEWED' || existing.status === 'CANCELLED'
        ? existing.status
        : computeLiveStatus({ status: 'ACTIVE', endDate: nextEndDate }));

    const updated = await prisma.canalSubscription.update({
      where: { id },
      data: {
        ...(data.decoderNumber !== undefined ? { decoderNumber: data.decoderNumber.trim() } : {}),
        ...(data.bouquet !== undefined ? { bouquet: data.bouquet.trim() } : {}),
        ...(data.amountFcfa !== undefined ? { amountFcfa: Math.round(data.amountFcfa) } : {}),
        ...(data.durationMonths !== undefined ? { durationMonths: data.durationMonths } : {}),
        ...(data.startDate ? { startDate: new Date(data.startDate) } : {}),
        ...(data.endDate ? { endDate: nextEndDate } : {}),
        status: nextStatus,
        ...(data.renewalIntent !== undefined ? { renewalIntent: data.renewalIntent } : {}),
        ...(data.paymentManagerId !== undefined ? { paymentManagerId: data.paymentManagerId } : {}),
      },
      include: {
        subscriber: true,
        paymentManager: { select: { id: true, name: true, email: true } },
      },
    });

    emitCanalUpdated(updated);
    return this.enrichSubscription(updated);
  }

  public async deleteSubscription(id: string) {
    await prisma.canalSubscription.delete({ where: { id } });
    return { deleted: true };
  }

  /**
   * Transmet un abonnement à un gestionnaire pour encaissement et réabonnement.
   */
  public async forwardToManager(subscriptionId: string, managerId?: string | null, actorId?: string) {
    const sub = await prisma.canalSubscription.findUnique({
      where: { id: subscriptionId },
      include: { subscriber: true },
    });
    if (!sub) throw new Error('Abonnement introuvable');

    const settings = await getCanalSettings();
    const resolvedManagerId = await this.pickPaymentManagerId(managerId || sub.paymentManagerId, settings);
    if (!resolvedManagerId) {
      throw new Error('Aucun gestionnaire actif disponible');
    }

    const updated = await prisma.canalSubscription.update({
      where: { id: subscriptionId },
      data: {
        paymentManagerId: resolvedManagerId,
        forwardedAt: new Date(),
        renewalIntent: sub.renewalIntent === 'NONE' || sub.renewalIntent === 'PENDING_REPLY' ? 'WILL_PAY' : sub.renewalIntent,
      },
      include: {
        subscriber: true,
        paymentManager: { select: { id: true, name: true, email: true } },
      },
    });

    await prisma.auditLog
      .create({
        data: {
          actorId: actorId || 'system',
          action: 'canal.forwarded_to_manager',
          entityId: subscriptionId,
          metadata: { paymentManagerId: resolvedManagerId },
        },
      })
      .catch(() => undefined);

    emitCanalIntentAlert({
      subscriptionId: updated.id,
      subscriberId: updated.subscriberId,
      intent: updated.renewalIntent,
      paymentManagerId: resolvedManagerId,
      message: `💳 ${updated.subscriber.fullName} (${updated.bouquet}) transmis pour encaissement & réabonnement`,
      subscription: this.enrichSubscription(updated),
    });

    return this.enrichSubscription(updated);
  }

  /**
   * Valide le paiement et crée le nouveau cycle d'abonnement (+N mois) avec confirmation WhatsApp optionnelle.
   */
  public async renewSubscription(
    subscriptionId: string,
    params: {
      paidAmountFcfa?: number;
      paymentMethod?: string;
      paymentReference?: string;
      bouquet?: string;
      durationMonths?: number;
      startDate?: string;
      endDate?: string;
      sendConfirmationWhatsApp?: boolean;
      actorId?: string;
    }
  ) {
    const current = await prisma.canalSubscription.findUnique({
      where: { id: subscriptionId },
      include: { subscriber: true },
    });
    if (!current) throw new Error('Abonnement introuvable');

    const now = new Date();
    const durationMonths = Math.max(1, Math.min(24, Number(params.durationMonths || current.durationMonths || 1)));
    const paidAmountFcfa =
      typeof params.paidAmountFcfa === 'number' && !isNaN(params.paidAmountFcfa)
        ? Math.round(params.paidAmountFcfa)
        : current.amountFcfa;
    const nextBouquet = (params.bouquet || current.requestedBouquet || current.bouquet).trim();

    // Si l'abonnement n'est pas encore expiré, la nouvelle période repart à la date de fin actuelle ; sinon à aujourd'hui
    const baseStart = params.startDate
      ? new Date(params.startDate)
      : current.endDate > now
      ? new Date(current.endDate)
      : now;
    const nextEnd = params.endDate ? new Date(params.endDate) : addMonthsToDate(baseStart, durationMonths);

    const [archivedOld, nextCycle] = await prisma.$transaction([
      prisma.canalSubscription.update({
        where: { id: current.id },
        data: {
          status: 'RENEWED',
          renewalIntent: 'PAID_CONFIRMED',
          paidAt: now,
          paidAmountFcfa,
          paymentMethod: params.paymentMethod || current.paymentMethod || 'ORANGE_MONEY',
          paymentReference: params.paymentReference || null,
        },
      }),
      prisma.canalSubscription.create({
        data: {
          subscriberId: current.subscriberId,
          decoderNumber: current.decoderNumber,
          bouquet: nextBouquet,
          durationMonths,
          amountFcfa: paidAmountFcfa,
          startDate: baseStart,
          endDate: nextEnd,
          status: computeLiveStatus({ status: 'ACTIVE', endDate: nextEnd }, now),
          renewalIntent: 'NONE',
          paymentManagerId: current.paymentManagerId || params.actorId || null,
          renewedFromId: current.id,
        },
        include: {
          subscriber: true,
          paymentManager: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);

    if (params.sendConfirmationWhatsApp !== false && !current.subscriber.optOut) {
      const settings = await getCanalSettings();
      const confirmationMsg = renderCanalTemplate(settings.confirmationTemplate, {
        fullName: current.subscriber.fullName,
        decoderNumber: nextCycle.decoderNumber,
        bouquet: nextCycle.bouquet,
        endDate: nextCycle.endDate,
        amountFcfa: paidAmountFcfa,
        daysRemaining: computeDaysRemaining(nextCycle.endDate, now, settings.timezone),
        timezone: settings.timezone,
      });

      const sendRes = await whatsAppService.sendWhatsAppMessage(current.subscriber.phone, confirmationMsg);
      await prisma.canalMessage.create({
        data: {
          subscriberId: current.subscriberId,
          subscriptionId: nextCycle.id,
          direction: 'outbound',
          content: confirmationMsg,
          sentByAgentId: params.actorId || null,
        },
      });
      await prisma.canalReminder.create({
        data: {
          subscriptionId: current.id,
          subscriberId: current.subscriberId,
          reminderType: 'CONFIRMATION',
          status: sendRes?.simulated ? 'failed' : 'sent',
          scheduledAt: now,
          sentAt: sendRes?.simulated ? null : now,
          message: confirmationMsg,
          error: sendRes?.simulated ? String(sendRes.error || sendRes.message || 'WhatsApp déconnecté') : null,
          createdById: params.actorId || null,
        },
      });
    }

    await prisma.auditLog
      .create({
        data: {
          actorId: params.actorId || 'system',
          action: 'canal.subscription_renewed',
          entityId: nextCycle.id,
          metadata: {
            previousId: archivedOld.id,
            paidAmountFcfa,
            paymentMethod: params.paymentMethod,
            nextEndDate: nextEnd.toISOString(),
          },
        },
      })
      .catch(() => undefined);

    emitCanalUpdated(nextCycle);
    return {
      archived: archivedOld,
      renewedSubscription: this.enrichSubscription(nextCycle),
    };
  }

  /**
   * Envoie une notification WhatsApp pour un abonnement donné (automatique ou manuel).
   */
  public async sendSubscriptionReminder(
    subscriptionId: string,
    opts?: { reminderType?: string; customMessage?: string; actorId?: string; force?: boolean }
  ) {
    const sub = await prisma.canalSubscription.findUnique({
      where: { id: subscriptionId },
      include: { subscriber: true },
    });
    if (!sub) throw new Error('Abonnement introuvable');
    if (sub.subscriber.optOut) {
      return { sent: false, reason: 'Abonné désinscrit (STOP)' };
    }

    const settings = await getCanalSettings();
    const daysRemaining = computeDaysRemaining(sub.endDate, new Date(), settings.timezone);
    const reminderType =
      opts?.reminderType || resolveReminderTypeForDays(daysRemaining, settings) || 'MANUAL';

    if (!opts?.force && reminderType !== 'MANUAL') {
      const alreadySent = await prisma.canalReminder.findFirst({
        where: { subscriptionId: sub.id, reminderType, status: 'sent' },
      });
      if (alreadySent) {
        return { sent: false, reason: `Rappel ${reminderType} déjà envoyé` };
      }
    }

    let message = opts?.customMessage?.trim();
    if (!message) {
      const pool =
        daysRemaining < 0
          ? settings.templatesPostExpiry
          : daysRemaining <= 1
          ? settings.templatesLastDay
          : settings.templatesBeforeExpiry;
      const picked = pool[sub.reminderCount % pool.length];
      message = renderCanalTemplate(picked, {
        fullName: sub.subscriber.fullName,
        decoderNumber: sub.decoderNumber,
        bouquet: sub.bouquet,
        endDate: sub.endDate,
        amountFcfa: sub.amountFcfa,
        daysRemaining,
        timezone: settings.timezone,
      });
      if (settings.includeStopFooter && settings.stopFooter) {
        message = `${message}\n\n${settings.stopFooter}`;
      }
    }

    const now = new Date();
    const typingDelayMs = Math.min(Math.max(message.length * 25, 1200), 4500);
    const result = await whatsAppService.sendWhatsAppMessage(sub.subscriber.phone, message, { typingDelayMs });

    const sentOk = !result?.simulated;
    await prisma.canalReminder.create({
      data: {
        subscriptionId: sub.id,
        subscriberId: sub.subscriberId,
        reminderType,
        status: sentOk ? 'sent' : 'failed',
        scheduledAt: now,
        sentAt: sentOk ? now : null,
        message,
        error: sentOk ? null : String(result?.error || result?.message || 'Envoi WhatsApp non actif'),
        createdById: opts?.actorId || null,
      },
    });

    if (sentOk) {
      await prisma.canalMessage.create({
        data: {
          subscriberId: sub.subscriberId,
          subscriptionId: sub.id,
          direction: 'outbound',
          content: message,
          sentByAgentId: opts?.actorId || null,
        },
      });
      await prisma.canalSubscriber.update({
        where: { id: sub.subscriberId },
        data: { lastOutboundAt: now },
      });
      const updated = await prisma.canalSubscription.update({
        where: { id: sub.id },
        data: {
          lastReminderType: reminderType,
          lastRemindedAt: now,
          reminderCount: { increment: 1 },
          renewalIntent: sub.renewalIntent === 'NONE' ? 'PENDING_REPLY' : sub.renewalIntent,
          status: computeLiveStatus(sub, now),
        },
        include: {
          subscriber: true,
          paymentManager: { select: { id: true, name: true, email: true } },
        },
      });
      emitCanalUpdated(updated);
    }

    return {
      sent: sentOk,
      reminderType,
      message,
      error: sentOk ? null : String(result?.error || result?.message || 'WhatsApp déconnecté'),
    };
  }

  /**
   * Planificateur automatique : envoie les rappels J-4 / J-3 / J-1 / J+1 avec sécurité anti-ban.
   */
  public async tick(options?: { ignoreQuietHours?: boolean }) {
    if (this.running) return { processed: 0, sent: 0, skipped: 0, reason: 'Déjà en cours' };
    this.running = true;
    let processed = 0;
    let sent = 0;
    let skipped = 0;

    try {
      const settings = await getCanalSettings();
      if (!settings.autoRemindersEnabled) {
        return { processed: 0, sent: 0, skipped: 0, reason: 'Rappels automatiques désactivés' };
      }

      const now = new Date();
      if (!options?.ignoreQuietHours && !isWithinSendingHours(now, settings)) {
        return { processed: 0, sent: 0, skipped: 0, reason: 'Hors plage horaire autorisée' };
      }

      const sentLast24h = await prisma.canalReminder.count({
        where: { status: 'sent', sentAt: { gte: new Date(Date.now() - 86_400_000) } },
      });
      let remainingQuota = settings.maxPerDay - sentLast24h;
      if (remainingQuota <= 0) {
        return { processed: 0, sent: 0, skipped: 0, reason: 'Plafond journalier atteint' };
      }

      const status = await whatsAppService.getInstanceStatus();
      if (!status.connected) {
        return { processed: 0, sent: 0, skipped: 0, reason: 'WhatsApp déconnecté' };
      }

      const candidates = await prisma.canalSubscription.findMany({
        where: {
          status: { in: ['ACTIVE', 'EXPIRING_SOON', 'EXPIRED'] },
          renewalIntent: { notIn: ['PAID_CONFIRMED', 'REFUSED', 'WILL_PAY'] },
          subscriber: { optOut: false },
        },
        include: { subscriber: true },
        orderBy: { endDate: 'asc' },
        take: 250,
      });

      for (const sub of candidates) {
        if (remainingQuota <= 0) break;
        const daysRemaining = computeDaysRemaining(sub.endDate, now, settings.timezone);
        const reminderType = resolveReminderTypeForDays(daysRemaining, settings);
        if (!reminderType) continue;

        // Mise à jour préventive du statut live (ACTIVE -> EXPIRING_SOON / EXPIRED)
        const liveStatus = computeLiveStatus(sub, now);
        if (liveStatus !== sub.status) {
          await prisma.canalSubscription.update({ where: { id: sub.id }, data: { status: liveStatus } });
        }

        const alreadySent = await prisma.canalReminder.findFirst({
          where: { subscriptionId: sub.id, reminderType, status: 'sent' },
        });
        if (alreadySent) continue;

        // Si le client a reporté à une date précise future, attendre cette date
        if (sub.renewalIntent === 'POSTPONED' && sub.promisedPayDate && sub.promisedPayDate > now) {
          skipped++;
          continue;
        }

        if (sent > 0) {
          await sleep(randInt(settings.minGapSeconds, settings.maxGapSeconds) * 1000);
        }
        if (!options?.ignoreQuietHours && !isWithinSendingHours(new Date(), settings)) break;

        processed++;
        const res = await this.sendSubscriptionReminder(sub.id, { reminderType });
        if (res.sent) {
          sent++;
          remainingQuota--;
        } else {
          skipped++;
        }
      }

      return { processed, sent, skipped };
    } finally {
      this.running = false;
    }
  }

  /**
   * Traite un message WhatsApp entrant si l'expéditeur est un abonné Canal+ suivi.
   * Retourne `{ handled: true }` si le message a été pris en charge par le module Canal+,
   * ou `{ handled: false }` pour laisser le workflow standard continuer.
   */
  public async handleSubscriberInbound(params: {
    phone: string;
    text: string;
    whatsappMessageId?: string;
  }): Promise<{ handled: boolean; intent?: string; subscriptionId?: string }> {
    const normalizedPhone = normalizeCanalPhone(params.phone);
    if (!normalizedPhone) return { handled: false };

    const subscriber = await prisma.canalSubscriber.findFirst({
      where: {
        OR: [{ phone: normalizedPhone }, { realPhone: normalizedPhone }, { whatsappLid: params.phone }],
      },
      include: {
        subscriptions: {
          where: { status: { in: ['ACTIVE', 'EXPIRING_SOON', 'EXPIRED'] } },
          orderBy: { endDate: 'asc' },
          take: 1,
        },
      },
    });

    if (!subscriber || subscriber.subscriptions.length === 0) {
      return { handled: false };
    }

    const activeSub = subscriber.subscriptions[0];
    // Ne capturer automatiquement la réponse que si l'abonnement expire bientôt / a reçu un rappel / est expiré récemment
    const daysRemaining = computeDaysRemaining(activeSub.endDate);
    const isInRenewalWindow =
      daysRemaining <= 7 ||
      activeSub.reminderCount > 0 ||
      activeSub.renewalIntent === 'PENDING_REPLY' ||
      activeSub.renewalIntent === 'WILL_PAY' ||
      activeSub.renewalIntent === 'CHANGE_BOUQUET';

    if (!isInRenewalWindow) {
      return { handled: false };
    }

    // Anti-doublon strict
    if (params.whatsappMessageId) {
      const dup = await prisma.canalMessage.findUnique({
        where: { whatsappMessageId: params.whatsappMessageId },
      });
      if (dup) return { handled: true, subscriptionId: activeSub.id };
    }

    const now = new Date();
    const optCmd = whatsAppService.detectOptCommand(params.text);
    if (optCmd) {
      const isStop = optCmd === 'stop';
      const reply = isStop
        ? "C'est noté ✅ Vous ne recevrez plus de rappels de renouvellement Canal+. Écrivez *START* à tout moment pour réactiver les rappels."
        : '✅ Vos rappels Canal+ sont réactivés !';

      await prisma.canalSubscriber.update({
        where: { id: subscriber.id },
        data: { optOut: isStop, optOutAt: isStop ? now : null, lastInboundAt: now, lastOutboundAt: now },
      });
      if (isStop) {
        await prisma.canalSubscription.update({
          where: { id: activeSub.id },
          data: { renewalIntent: 'REFUSED', intentSummary: 'Désinscription STOP' },
        });
      }
      await prisma.canalMessage.create({
        data: {
          subscriberId: subscriber.id,
          subscriptionId: activeSub.id,
          direction: 'inbound',
          content: params.text,
          whatsappMessageId: params.whatsappMessageId,
          detectedIntent: isStop ? 'REFUSED' : 'PENDING_REPLY',
        },
      });
      await whatsAppService.sendWhatsAppMessage(subscriber.phone, reply);
      await prisma.canalMessage.create({
        data: { subscriberId: subscriber.id, subscriptionId: activeSub.id, direction: 'outbound', content: reply },
      });
      return { handled: true, intent: isStop ? 'REFUSED' : 'START', subscriptionId: activeSub.id };
    }

    const detected = await analyzeCanalPaymentIntent({
      inboundText: params.text,
      bouquet: activeSub.bouquet,
      amountFcfa: activeSub.amountFcfa,
    });

    await prisma.canalMessage.create({
      data: {
        subscriberId: subscriber.id,
        subscriptionId: activeSub.id,
        direction: 'inbound',
        content: params.text,
        whatsappMessageId: params.whatsappMessageId,
        detectedIntent: detected.intent,
      },
    });

    await prisma.canalSubscriber.update({
      where: { id: subscriber.id },
      data: {
        lastInboundAt: now,
        ...(detected.paymentMethod ? { preferredPaymentMethod: detected.paymentMethod } : {}),
      },
    });

    const settings = await getCanalSettings();
    let paymentManagerId = activeSub.paymentManagerId;
    let forwardedAt = activeSub.forwardedAt;

    if ((detected.intent === 'WILL_PAY' || detected.intent === 'CHANGE_BOUQUET') && settings.autoForwardToManager) {
      paymentManagerId = await this.pickPaymentManagerId(activeSub.paymentManagerId || subscriber.assignedAgentId, settings);
      forwardedAt = now;
    }

    const updatedSub = await prisma.canalSubscription.update({
      where: { id: activeSub.id },
      data: {
        renewalIntent: detected.intent,
        intentDetectedAt: now,
        intentSummary: detected.summary,
        ...(detected.requestedBouquet ? { requestedBouquet: detected.requestedBouquet } : {}),
        ...(detected.paymentMethod ? { paymentMethod: detected.paymentMethod } : {}),
        ...(detected.promisedPayDateIso ? { promisedPayDate: new Date(detected.promisedPayDateIso) } : {}),
        paymentManagerId,
        forwardedAt,
      },
      include: {
        subscriber: true,
        paymentManager: { select: { id: true, name: true, email: true } },
      },
    });

    emitCanalUpdated(this.enrichSubscription(updatedSub));

    // Réponse automatique contextuelle + Alerte gestionnaire
    if (detected.intent === 'WILL_PAY' || detected.intent === 'CHANGE_BOUQUET') {
      emitCanalIntentAlert({
        subscriptionId: updatedSub.id,
        subscriberId: subscriber.id,
        intent: detected.intent,
        paymentManagerId,
        message: `💰 ${subscriber.fullName} souhaite ${
          detected.intent === 'CHANGE_BOUQUET' ? 'changer de formule / payer' : 'payer son réabonnement'
        } (${activeSub.bouquet} - ${formatFcfa(activeSub.amountFcfa)})`,
        subscription: this.enrichSubscription(updatedSub),
      });

      if (settings.autoSendPaymentInstructions && settings.paymentInstructions) {
        const reply =
          detected.intent === 'CHANGE_BOUQUET' && !detected.requestedBouquet
            ? `Bien reçu ${subscriber.fullName.split(' ')[0]} 👍 Quelle nouvelle formule Canal+ souhaitez-vous (Access, Access+, Évasion, Évasion+, Tout Canal+) ? Un conseiller prépare votre réabonnement dès réception.`
            : renderCanalTemplate(settings.paymentInstructions, {
                fullName: subscriber.fullName,
                decoderNumber: activeSub.decoderNumber,
                bouquet: detected.requestedBouquet || activeSub.bouquet,
                endDate: activeSub.endDate,
                amountFcfa: activeSub.amountFcfa,
                daysRemaining,
                timezone: settings.timezone,
              });
        await whatsAppService.sendWhatsAppMessage(subscriber.phone, reply);
        await prisma.canalMessage.create({
          data: {
            subscriberId: subscriber.id,
            subscriptionId: activeSub.id,
            direction: 'outbound',
            content: reply,
          },
        });
        await prisma.canalSubscriber.update({ where: { id: subscriber.id }, data: { lastOutboundAt: new Date() } });
      }
    } else if (detected.intent === 'POSTPONED') {
      const reply = `C'est bien noté ${subscriber.fullName.split(' ')[0]} 👍 Nous restons disponibles dès que vous serez prêt(e) pour réactiver le décodeur *${activeSub.decoderNumber}*.`;
      await whatsAppService.sendWhatsAppMessage(subscriber.phone, reply);
      await prisma.canalMessage.create({
        data: { subscriberId: subscriber.id, subscriptionId: activeSub.id, direction: 'outbound', content: reply },
      });
    }

    return { handled: true, intent: detected.intent, subscriptionId: activeSub.id };
  }

  public async sendManualSubscriberMessage(subscriptionId: string, content: string, agentId: string) {
    const sub = await prisma.canalSubscription.findUnique({
      where: { id: subscriptionId },
      include: { subscriber: true },
    });
    if (!sub) throw new Error('Abonnement introuvable');
    const clean = content.trim();
    if (!clean) throw new Error('Message vide');

    const res = await whatsAppService.sendWhatsAppMessage(sub.subscriber.phone, clean);
    const msg = await prisma.canalMessage.create({
      data: {
        subscriberId: sub.subscriberId,
        subscriptionId: sub.id,
        direction: 'outbound',
        content: clean,
        sentByAgentId: agentId,
      },
    });
    await prisma.canalSubscriber.update({ where: { id: sub.subscriberId }, data: { lastOutboundAt: new Date() } });
    return { message: msg, simulated: Boolean(res?.simulated) };
  }

  public async getDashboardStats(paymentManagerId?: string) {
    const now = new Date();
    const todayStart = startOfDayInTimezone(now, 'Africa/Douala');
    const inFourDays = new Date(todayStart.getTime() + 5 * 86_400_000 - 1);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const scopeWhere = paymentManagerId
      ? { OR: [{ paymentManagerId }, { subscriber: { assignedAgentId: paymentManagerId } }] }
      : {};

    const [activeCount, expiringSoonCount, readyToPayCount, expiredCount, renewedThisMonth] = await Promise.all([
      prisma.canalSubscription.count({
        where: { ...scopeWhere, status: { notIn: ['RENEWED', 'CANCELLED'] }, endDate: { gte: todayStart } },
      }),
      prisma.canalSubscription.count({
        where: {
          ...scopeWhere,
          status: { notIn: ['RENEWED', 'CANCELLED'] },
          endDate: { gte: todayStart, lte: inFourDays },
        },
      }),
      prisma.canalSubscription.count({
        where: {
          ...scopeWhere,
          status: { notIn: ['RENEWED', 'CANCELLED'] },
          renewalIntent: { in: ['WILL_PAY', 'CHANGE_BOUQUET'] },
        },
      }),
      prisma.canalSubscription.count({
        where: { ...scopeWhere, status: { notIn: ['RENEWED', 'CANCELLED'] }, endDate: { lt: todayStart } },
      }),
      prisma.canalSubscription.findMany({
        where: { ...scopeWhere, status: 'RENEWED', paidAt: { gte: monthStart } },
        select: { paidAmountFcfa: true, amountFcfa: true },
      }),
    ]);

    const revenueThisMonthFcfa = renewedThisMonth.reduce(
      (sum, s) => sum + (s.paidAmountFcfa ?? s.amountFcfa ?? 0),
      0
    );

    const totalCompletedOrDue = renewedThisMonth.length + expiredCount + expiringSoonCount;
    const renewalRatePercent =
      totalCompletedOrDue > 0 ? Math.round((renewedThisMonth.length / totalCompletedOrDue) * 100) : 0;

    return {
      activeCount,
      expiringSoonCount,
      readyToPayCount,
      expiredCount,
      renewedThisMonthCount: renewedThisMonth.length,
      revenueThisMonthFcfa,
      renewalRatePercent,
    };
  }

  /**
   * Import en masse depuis un fichier Excel (.xlsx) :
   * Colonnes supportées : Nom | Telephone | Decodeur | Formule | Montant | Date_Debut | Date_Fin
   */
  public async importFromExcelBuffer(buffer: Buffer, defaultManagerId?: string | null) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as any);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error('Feuille Excel vide');

    const headerRow = sheet.getRow(1);
    const headers: string[] = [];
    headerRow.eachCell((cell, colNumber) => {
      headers[colNumber] = String(cell.value || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    });

    const findCol = (patterns: string[]) =>
      headers.findIndex((h) => h && patterns.some((p) => h.includes(p)));

    const colName = findCol(['nom', 'client', 'name']);
    const colPhone = findCol(['tel', 'phone', 'whatsapp', 'numero']);
    const colDecoder = findCol(['decodeur', 'carte', 'decoder', 'abonnement']);
    const colBouquet = findCol(['formule', 'bouquet', 'offre']);
    const colAmount = findCol(['montant', 'prix', 'amount']);
    const colStart = findCol(['debut', 'start', 'jour']);
    const colEnd = findCol(['fin', 'end', 'echeance', 'expiration']);

    if (colPhone < 1 || colDecoder < 1) {
      throw new Error('Colonnes requises manquantes dans Excel : Telephone et Decodeur');
    }

    let created = 0;
    const errors: Array<{ row: number; error: string }> = [];

    for (let r = 2; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const rawPhone = String(row.getCell(colPhone).value || '').trim();
      const rawDecoder = String(row.getCell(colDecoder).value || '').trim();
      if (!rawPhone && !rawDecoder) continue;

      try {
        const fullName = colName >= 1 ? String(row.getCell(colName).value || 'Abonné Canal+').trim() : 'Abonné Canal+';
        const bouquet = colBouquet >= 1 ? String(row.getCell(colBouquet).value || 'Access').trim() : 'Access';
        const rawAmount = colAmount >= 1 ? Number(row.getCell(colAmount).value) : undefined;
        const rawStart = colStart >= 1 ? row.getCell(colStart).value : null;
        const rawEnd = colEnd >= 1 ? row.getCell(colEnd).value : null;

        const startDate = rawStart instanceof Date ? rawStart : rawStart ? new Date(String(rawStart)) : new Date();
        const endDate =
          rawEnd instanceof Date ? rawEnd : rawEnd ? new Date(String(rawEnd)) : addMonthsToDate(startDate, 1);

        await this.createSubscription({
          fullName: fullName || 'Abonné Canal+',
          phone: rawPhone,
          decoderNumber: rawDecoder,
          bouquet,
          amountFcfa: rawAmount && !isNaN(rawAmount) ? rawAmount : undefined,
          startDate,
          endDate,
          paymentManagerId: defaultManagerId || null,
        });
        created++;
      } catch (err: any) {
        errors.push({ row: r, error: err?.message || 'Ligne invalide' });
      }
    }

    return { created, errors };
  }

  public async exportSubscriptionsXlsx(filter?: string, paymentManagerId?: string): Promise<Buffer> {
    const res = await this.listSubscriptions({ filter, paymentManagerId, page: 1, limit: 5000 });
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Abonnés Canal+');

    sheet.columns = [
      { header: 'Client', key: 'fullName', width: 24 },
      { header: 'Téléphone WhatsApp', key: 'phone', width: 18 },
      { header: 'N° Décodeur', key: 'decoderNumber', width: 18 },
      { header: 'Formule', key: 'bouquet', width: 16 },
      { header: 'Montant (FCFA)', key: 'amountFcfa', width: 16 },
      { header: 'Date Début', key: 'startDate', width: 14 },
      { header: 'Date Fin', key: 'endDate', width: 14 },
      { header: 'Jours Restants', key: 'daysRemaining', width: 14 },
      { header: 'Statut', key: 'computedStatus', width: 16 },
      { header: 'Intention Paiement', key: 'renewalIntent', width: 18 },
      { header: 'Gestionnaire', key: 'manager', width: 22 },
      { header: 'Résumé Intention', key: 'intentSummary', width: 32 },
    ];

    for (const s of res.items) {
      sheet.addRow({
        fullName: s.subscriber?.fullName || '',
        phone: s.subscriber?.phone || '',
        decoderNumber: s.decoderNumber,
        bouquet: s.bouquet,
        amountFcfa: s.amountFcfa,
        startDate: formatDateFr(new Date(s.startDate)),
        endDate: formatDateFr(new Date(s.endDate)),
        daysRemaining: s.daysRemaining,
        computedStatus: s.computedStatus,
        renewalIntent: s.renewalIntent,
        manager: s.paymentManager?.name || 'Non attribué',
        intentSummary: s.intentSummary || '',
      });
    }

    sheet.getRow(1).font = { bold: true };
    const buf = await workbook.xlsx.writeBuffer();
    return Buffer.from(buf);
  }
}

export const subscriptionsService = new SubscriptionsService();
