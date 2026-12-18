import ExcelJS from 'exceljs';
import { prisma } from '../../plugins/prisma.js';
import { emitCanalIntentAlert, emitCanalUpdated } from '../../plugins/socketio.js';
import { isWithinSendingHours } from '../followups/followups.service.js';
import { whatsAppService } from '../whatsapp/whatsapp.service.js';
import { analyzeCanalPaymentIntent } from './subscriptions.intent.js';
import { CanalSettings, getCanalSettings } from './subscriptions.settings.js';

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

export function computeDaysRemaining(
  endDate?: Date | null,
  now = new Date(),
  timezone = 'Africa/Douala'
): number | null {
  if (!endDate) return null;
  const today = startOfDayInTimezone(now, timezone);
  const target = startOfDayInTimezone(endDate, timezone);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export function formatDateFr(date?: Date | null, timezone = 'Africa/Douala'): string {
  if (!date) return 'à préciser';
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
    endDate?: Date | null;
    amountFcfa: number;
    daysRemaining?: number | null;
    timezone?: string;
  }
): string {
  const firstName = (vars.fullName || '').trim().split(/\s+/)[0] || '';
  const daysRemaining = vars.daysRemaining;
  const daysLabel =
    daysRemaining === null || daysRemaining === undefined
      ? 'à confirmer'
      : daysRemaining > 1
      ? `${daysRemaining} jours`
      : daysRemaining === 1
      ? '1 jour'
      : daysRemaining === 0
      ? "aujourd'hui"
      : `${Math.abs(daysRemaining)} jour(s) de retard`;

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
  daysRemaining: number | null,
  settings: Pick<CanalSettings, 'reminderDaysBefore' | 'postExpiryDays'>
): string | null {
  if (daysRemaining === null) return null;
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

export function computeLiveStatus(
  sub: { status: string; endDate?: Date | null; datesConfirmed?: boolean },
  now = new Date()
): string {
  if (sub.status === 'RENEWED' || sub.status === 'CANCELLED') return sub.status;
  if (!sub.endDate || sub.datesConfirmed === false) return 'DATES_UNKNOWN';
  const days = computeDaysRemaining(new Date(sub.endDate), now);
  if (days === null) return 'DATES_UNKNOWN';
  if (days < 0) return 'EXPIRED';
  if (days <= 4) return 'EXPIRING_SOON';
  return 'ACTIVE';
}

export class SubscriptionsService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  public start(intervalMs = 60_000) {
    if (this.timer) return;
    console.log('✓ [Canal+] Planificateur anti-ban abonnements démarré (tick 60s)');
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
   * Supporte les dates inconnues (`datesUnknown: true` ou sans `startDate`/`endDate`).
   */
  public async createSubscription(input: {
    fullName: string;
    phone: string;
    decoderNumber: string;
    bouquet: string;
    durationMonths?: number;
    amountFcfa?: number;
    startDate?: string | Date | null;
    endDate?: string | Date | null;
    datesUnknown?: boolean;
    sendOnboardingNow?: boolean;
    preferredPaymentMethod?: string | null;
    paymentManagerId?: string | null;
    notes?: string | null;
    actorId?: string;
  }) {
    const phone = normalizeCanalPhone(input.phone);
    if (!phone) {
      throw new Error('Numéro de téléphone invalide');
    }

    const decoderNumber = input.decoderNumber.trim().replace(/\s+/g, '');
    if (!decoderNumber) {
      throw new Error('Numéro de décodeur / carte Canal+ requis');
    }

    const durationMonths = Math.max(1, Math.min(24, Number(input.durationMonths || 1)));
    const hasDates = !input.datesUnknown && Boolean(input.startDate || input.endDate);

    let startDate: Date | null = null;
    let endDate: Date | null = null;
    if (hasDates) {
      if (input.startDate) {
        startDate = new Date(input.startDate);
        if (isNaN(startDate.getTime())) throw new Error("Date d'abonnement (début) invalide");
      }
      if (input.endDate) {
        endDate = new Date(input.endDate);
        if (isNaN(endDate.getTime())) throw new Error("Date de fin d'abonnement invalide");
      } else if (startDate) {
        endDate = addMonthsToDate(startDate, durationMonths);
      }
      if (!startDate && endDate) {
        startDate = addMonthsToDate(endDate, -durationMonths);
      }
    }

    const settings = await getCanalSettings();
    const matchedBouquet = settings.bouquetCatalog.find(
      (b) =>
        b.code.toLowerCase() === input.bouquet.trim().toLowerCase() ||
        b.label.toLowerCase() === input.bouquet.trim().toLowerCase()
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

    const datesConfirmed = Boolean(startDate && endDate);
    const liveStatus = computeLiveStatus({ status: 'ACTIVE', endDate, datesConfirmed });

    const subscription = await prisma.canalSubscription.create({
      data: {
        subscriberId: subscriber.id,
        decoderNumber,
        bouquet: matchedBouquet?.label || input.bouquet.trim(),
        durationMonths,
        amountFcfa,
        startDate,
        endDate,
        datesConfirmed,
        status: liveStatus,
        paymentManagerId: input.paymentManagerId || subscriber.assignedAgentId || null,
      },
      include: {
        subscriber: true,
        paymentManager: { select: { id: true, name: true, email: true } },
      },
    });

    emitCanalUpdated(this.enrichSubscription(subscription));

    if (input.sendOnboardingNow ?? settings.autoSendOnboardingOnCreate) {
      await this.sendOnboardingMessage(subscription.id, { actorId: input.actorId }).catch(() => undefined);
    }

    return this.enrichSubscription(subscription);
  }

  public enrichSubscription(sub: any) {
    const daysRemaining = computeDaysRemaining(sub.endDate ? new Date(sub.endDate) : null);
    const computedStatus = computeLiveStatus(sub);
    return {
      ...sub,
      daysRemaining,
      computedStatus,
    };
  }

  public async listSubscriptions(params: {
    filter?: string; // all | expiring | ready_to_pay | expired | renewed | dates_unknown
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
      where.OR = [{ paymentManagerId: params.paymentManagerId }, { subscriber: { assignedAgentId: paymentManagerIdScope(params.paymentManagerId) } }];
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
      where.status = { notIn: ['RENEWED', 'CANCELLED', 'DATES_UNKNOWN'] };
      where.datesConfirmed = true;
      where.endDate = { gte: todayStart, lte: inFourDays };
    } else if (params.filter === 'ready_to_pay') {
      where.status = { notIn: ['RENEWED', 'CANCELLED'] };
      where.renewalIntent = { in: ['WILL_PAY', 'CHANGE_BOUQUET'] };
    } else if (params.filter === 'expired') {
      where.status = { notIn: ['RENEWED', 'CANCELLED', 'DATES_UNKNOWN'] };
      where.datesConfirmed = true;
      where.endDate = { lt: todayStart };
    } else if (params.filter === 'dates_unknown') {
      where.status = { notIn: ['RENEWED', 'CANCELLED'] };
      where.OR = [{ datesConfirmed: false }, { endDate: null }];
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
            : [{ datesConfirmed: 'asc' }, { endDate: 'asc' }, { createdAt: 'desc' }],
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
      startDate: string | null;
      endDate: string | null;
      datesUnknown: boolean;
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

    const nextStart =
      data.datesUnknown === true
        ? null
        : data.startDate !== undefined
        ? data.startDate
          ? new Date(data.startDate)
          : null
        : existing.startDate;
    const nextEnd =
      data.datesUnknown === true
        ? null
        : data.endDate !== undefined
        ? data.endDate
          ? new Date(data.endDate)
          : null
        : existing.endDate;
    const datesConfirmed = Boolean(nextStart && nextEnd);
    const nextStatus =
      data.status ||
      (existing.status === 'RENEWED' || existing.status === 'CANCELLED'
        ? existing.status
        : computeLiveStatus({ status: 'ACTIVE', endDate: nextEnd, datesConfirmed }));

    const updated = await prisma.canalSubscription.update({
      where: { id },
      data: {
        ...(data.decoderNumber !== undefined ? { decoderNumber: data.decoderNumber.trim() } : {}),
        ...(data.bouquet !== undefined ? { bouquet: data.bouquet.trim() } : {}),
        ...(data.amountFcfa !== undefined ? { amountFcfa: Math.round(data.amountFcfa) } : {}),
        ...(data.durationMonths !== undefined ? { durationMonths: data.durationMonths } : {}),
        startDate: nextStart,
        endDate: nextEnd,
        datesConfirmed,
        status: nextStatus,
        ...(data.renewalIntent !== undefined ? { renewalIntent: data.renewalIntent } : {}),
        ...(data.paymentManagerId !== undefined ? { paymentManagerId: data.paymentManagerId } : {}),
      },
      include: {
        subscriber: true,
        paymentManager: { select: { id: true, name: true, email: true } },
      },
    });

    emitCanalUpdated(this.enrichSubscription(updated));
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
        renewalIntent:
          sub.renewalIntent === 'NONE' || sub.renewalIntent === 'PENDING_REPLY' ? 'WILL_PAY' : sub.renewalIntent,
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

    const baseStart = params.startDate
      ? new Date(params.startDate)
      : current.endDate && current.endDate > now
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
          datesConfirmed: true,
          status: computeLiveStatus({ status: 'ACTIVE', endDate: nextEnd, datesConfirmed: true }, now),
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

    emitCanalUpdated(this.enrichSubscription(nextCycle));

    // Déclenchement non bloquant d'une demande d'avis post-réabonnement (strictement 1 fois par client)
    if (!current.subscriber.optOut) {
      import('../reviews/reviews.service.js')
        .then(({ reviewsService }) =>
          reviewsService.triggerPostActionReview({
            source: 'CANAL_RENEWAL',
            sourceEntityId: nextCycle.id,
            customerName: current.subscriber.fullName,
            phone: current.subscriber.realPhone || current.subscriber.phone,
            whatsappLid: current.subscriber.whatsappLid,
          })
        )
        .catch(() => undefined);
    }

    return {
      archived: archivedOld,
      renewedSubscription: this.enrichSubscription(nextCycle),
    };
  }

  /**
   * Construit le texte du message de démarrage (onboarding) selon que les dates sont connues ou non.
   */
  public buildOnboardingMessage(sub: any, settings: CanalSettings): string {
    const tpl =
      sub.datesConfirmed && sub.endDate
        ? settings.onboardingTemplateKnownDates
        : settings.onboardingTemplateUnknownDates;
    const daysRemaining = computeDaysRemaining(sub.endDate ? new Date(sub.endDate) : null, new Date(), settings.timezone);
    return renderCanalTemplate(tpl, {
      fullName: sub.subscriber.fullName,
      decoderNumber: sub.decoderNumber,
      bouquet: sub.bouquet,
      endDate: sub.endDate ? new Date(sub.endDate) : null,
      amountFcfa: sub.amountFcfa,
      daysRemaining,
      timezone: settings.timezone,
    });
  }

  /**
   * Envoie immédiatement le message de démarrage (initialisation + récupération de dates / opt-in).
   */
  public async sendOnboardingMessage(subscriptionId: string, opts?: { actorId?: string; force?: boolean }) {
    const sub = await prisma.canalSubscription.findUnique({
      where: { id: subscriptionId },
      include: { subscriber: true },
    });
    if (!sub) throw new Error('Abonnement introuvable');
    if (sub.subscriber.optOut) return { sent: false, reason: 'Abonné désinscrit (STOP)' };

    if (!opts?.force && sub.subscriber.onboardingStatus === 'CONFIRMED') {
      return { sent: false, reason: 'Suivi déjà confirmé par le client' };
    }

    const settings = await getCanalSettings();
    if (settings.verifyWhatsAppBeforeSend && sub.subscriber.whatsappVerified === null) {
      const check = await whatsAppService.verifyWhatsAppNumber(sub.subscriber.phone);
      if (check === 'exists') {
        await prisma.canalSubscriber.update({ where: { id: sub.subscriberId }, data: { whatsappVerified: true } });
      } else if (check === 'not_found') {
        await prisma.canalSubscriber.update({ where: { id: sub.subscriberId }, data: { whatsappVerified: false } });
        return { sent: false, reason: 'Numéro non enregistré sur WhatsApp' };
      }
    } else if (sub.subscriber.whatsappVerified === false) {
      return { sent: false, reason: 'Numéro marqué inexistant sur WhatsApp' };
    }

    const message = this.buildOnboardingMessage(sub, settings);
    const now = new Date();
    const typingDelayMs = Math.min(Math.max(message.length * 25, 1400), 4500);
    const result = await whatsAppService.sendWhatsAppMessage(sub.subscriber.phone, message, { typingDelayMs });
    const sentOk = !result?.simulated;

    await prisma.canalReminder.create({
      data: {
        subscriptionId: sub.id,
        subscriberId: sub.subscriberId,
        reminderType: 'ONBOARDING',
        status: sentOk ? 'sent' : 'failed',
        scheduledAt: now,
        sentAt: sentOk ? now : null,
        message,
        error: sentOk ? null : String(result?.error || result?.message || 'WhatsApp déconnecté'),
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
        data: {
          onboardingStatus:
            sub.subscriber.onboardingStatus === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING_CONFIRMATION',
          onboardingSentAt: now,
          lastOutboundAt: now,
        },
      });
      const updated = await prisma.canalSubscription.update({
        where: { id: sub.id },
        data: { lastReminderType: 'ONBOARDING', lastRemindedAt: now },
        include: { subscriber: true, paymentManager: { select: { id: true, name: true, email: true } } },
      });
      emitCanalUpdated(this.enrichSubscription(updated));
    }

    return {
      sent: sentOk,
      message,
      error: sentOk ? null : String(result?.error || result?.message || 'WhatsApp déconnecté'),
    };
  }

  /**
   * Planifie l'envoi étalé anti-ban des messages de démarrage pour tous les abonnés non initialisés
   * (ou dont les dates sont inconnues).
   */
  public async queueBulkOnboarding(opts?: { onlyUnknownDates?: boolean; actorId?: string }) {
    const settings = await getCanalSettings();
    const subs = await prisma.canalSubscription.findMany({
      where: {
        status: { notIn: ['RENEWED', 'CANCELLED'] },
        ...(opts?.onlyUnknownDates ? { datesConfirmed: false } : {}),
        subscriber: {
          optOut: false,
          whatsappVerified: { not: false },
          onboardingStatus: 'NOT_SENT',
        },
        reminders: { none: { reminderType: 'ONBOARDING', status: { in: ['pending', 'sent'] } } },
      },
      include: { subscriber: true },
      orderBy: [{ datesConfirmed: 'asc' }, { createdAt: 'asc' }],
      take: settings.maxOnboardingPerDay,
    });

    let cursorMs = Date.now();
    let queued = 0;
    for (const sub of subs) {
      if (queued > 0) {
        cursorMs += randInt(Math.max(45, settings.minGapSeconds), Math.max(90, settings.maxGapSeconds)) * 1000;
      }
      const message = this.buildOnboardingMessage(sub, settings);
      await prisma.canalReminder.create({
        data: {
          subscriptionId: sub.id,
          subscriberId: sub.subscriberId,
          reminderType: 'ONBOARDING',
          status: 'pending',
          scheduledAt: new Date(cursorMs),
          message,
          createdById: opts?.actorId || null,
        },
      });
      queued++;
    }

    return { queued, maxOnboardingPerDay: settings.maxOnboardingPerDay };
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

    // Vérification anti-ban : s'assurer que le numéro existe sur WhatsApp avant le premier envoi
    if (settings.verifyWhatsAppBeforeSend && sub.subscriber.whatsappVerified === null) {
      const check = await whatsAppService.verifyWhatsAppNumber(sub.subscriber.phone);
      if (check === 'exists') {
        await prisma.canalSubscriber.update({ where: { id: sub.subscriberId }, data: { whatsappVerified: true } });
      } else if (check === 'not_found') {
        await prisma.canalSubscriber.update({ where: { id: sub.subscriberId }, data: { whatsappVerified: false } });
        return { sent: false, reason: 'Numéro non enregistré sur WhatsApp' };
      }
    } else if (sub.subscriber.whatsappVerified === false) {
      return { sent: false, reason: 'Numéro marqué inexistant sur WhatsApp' };
    }

    const daysRemaining = computeDaysRemaining(sub.endDate ? new Date(sub.endDate) : null, new Date(), settings.timezone);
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
        daysRemaining !== null && daysRemaining < 0
          ? settings.templatesPostExpiry
          : daysRemaining !== null && daysRemaining <= 1
          ? settings.templatesLastDay
          : settings.templatesBeforeExpiry;
      const picked = pool[sub.reminderCount % pool.length];
      message = renderCanalTemplate(picked, {
        fullName: sub.subscriber.fullName,
        decoderNumber: sub.decoderNumber,
        bouquet: sub.bouquet,
        endDate: sub.endDate ? new Date(sub.endDate) : null,
        amountFcfa: sub.amountFcfa,
        daysRemaining,
        timezone: settings.timezone,
      });
      if (settings.includeStopFooter && settings.stopFooter) {
        message = `${message}\n\n${settings.stopFooter}`;
      }
    }

    const now = new Date();
    const typingDelayMs = Math.min(Math.max(message.length * 25, 1400), 4500);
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
      emitCanalUpdated(this.enrichSubscription(updated));
    }

    return {
      sent: sentOk,
      reminderType,
      message,
      error: sentOk ? null : String(result?.error || result?.message || 'WhatsApp déconnecté'),
    };
  }

  /**
   * Dépile une relance planifiée (`status = 'pending'`) tout en respectant l'anti-ban.
   */
  private async deliverPendingReminder(rem: any, settings: CanalSettings): Promise<boolean> {
    const sub = rem.subscription;
    const subscriber = rem.subscriber;
    const now = new Date();

    const skip = async (reason: string) => {
      await prisma.canalReminder.update({ where: { id: rem.id }, data: { status: 'skipped', error: reason } });
      return false;
    };

    if (!sub || !subscriber) return skip('Abonnement supprimé');
    if (subscriber.optOut) return skip('Abonné désinscrit (STOP)');
    if (sub.status === 'RENEWED' || sub.status === 'CANCELLED') return skip('Déjà renouvelé/annulé');

    if (settings.verifyWhatsAppBeforeSend && subscriber.whatsappVerified === null) {
      const check = await whatsAppService.verifyWhatsAppNumber(subscriber.phone);
      if (check === 'exists') {
        await prisma.canalSubscriber.update({ where: { id: subscriber.id }, data: { whatsappVerified: true } });
      } else if (check === 'not_found') {
        await prisma.canalSubscriber.update({ where: { id: subscriber.id }, data: { whatsappVerified: false } });
        return skip('Numéro inexistant sur WhatsApp');
      }
    } else if (subscriber.whatsappVerified === false) {
      return skip('Numéro inexistant sur WhatsApp');
    }

    const typingDelayMs = Math.min(Math.max(rem.message.length * 25, 1400), 4500);
    const result = await whatsAppService.sendWhatsAppMessage(subscriber.phone, rem.message, { typingDelayMs });
    const sentOk = !result?.simulated;

    await prisma.canalReminder.update({
      where: { id: rem.id },
      data: {
        status: sentOk ? 'sent' : 'failed',
        sentAt: sentOk ? now : null,
        error: sentOk ? null : String(result?.error || result?.message || 'Échec envoi'),
      },
    });

    if (sentOk) {
      await prisma.canalMessage.create({
        data: {
          subscriberId: subscriber.id,
          subscriptionId: sub.id,
          direction: 'outbound',
          content: rem.message,
          sentByAgentId: rem.createdById || null,
        },
      });
      await prisma.canalSubscriber.update({
        where: { id: subscriber.id },
        data: {
          lastOutboundAt: now,
          ...(rem.reminderType === 'ONBOARDING' && subscriber.onboardingStatus === 'NOT_SENT'
            ? { onboardingStatus: 'PENDING_CONFIRMATION', onboardingSentAt: now }
            : {}),
        },
      });
      const updated = await prisma.canalSubscription.update({
        where: { id: sub.id },
        data: {
          lastReminderType: rem.reminderType,
          lastRemindedAt: now,
          ...(rem.reminderType !== 'ONBOARDING'
            ? {
                reminderCount: { increment: 1 },
                renewalIntent: sub.renewalIntent === 'NONE' ? 'PENDING_REPLY' : sub.renewalIntent,
              }
            : {}),
          status: computeLiveStatus(sub, now),
        },
        include: { subscriber: true, paymentManager: { select: { id: true, name: true, email: true } } },
      });
      emitCanalUpdated(this.enrichSubscription(updated));
    }

    return sentOk;
  }

  /**
   * Planificateur non bloquant :
   * 1) Planifie en base les rappels d'échéance dus avec `scheduledAt` étalé (anti-ban)
   * 2) Envoie les messages `pending` arrivés à échéance dans les limites horaires et journalières
   * 3) Envoie les alertes SLA aux gestionnaires si un `WILL_PAY` traîne
   */
  public async tick(options?: { ignoreQuietHours?: boolean }) {
    if (this.running) return { processed: 0, sent: 0, skipped: 0, queued: 0, reason: 'Déjà en cours' };
    this.running = true;
    let processed = 0;
    let sent = 0;
    let skipped = 0;
    let queued = 0;

    try {
      const settings = await getCanalSettings();
      const now = new Date();

      // 1. Alertes SLA pour gestionnaires (même hors heures d'envoi WhatsApp client)
      const slaCutoff = new Date(now.getTime() - settings.managerAlertDelayHours * 3_600_000);
      const overduePayIntents = await prisma.canalSubscription.findMany({
        where: {
          status: { notIn: ['RENEWED', 'CANCELLED'] },
          renewalIntent: { in: ['WILL_PAY', 'CHANGE_BOUQUET'] },
          forwardedAt: { lte: slaCutoff },
          OR: [{ lastManagerAlertAt: null }, { lastManagerAlertAt: { lte: slaCutoff } }],
        },
        include: { subscriber: true, paymentManager: { select: { id: true, name: true, email: true } } },
        take: 10,
      });

      for (const s of overduePayIntents) {
        await prisma.canalSubscription.update({
          where: { id: s.id },
          data: { lastManagerAlertAt: now },
        });
        emitCanalIntentAlert({
          subscriptionId: s.id,
          subscriberId: s.subscriberId,
          intent: s.renewalIntent,
          paymentManagerId: s.paymentManagerId,
          message: `⏰ Relance gestionnaire : ${s.subscriber.fullName} attend son réabonnement (${s.bouquet} - ${formatFcfa(s.amountFcfa)})`,
          subscription: this.enrichSubscription(s),
        });
      }

      if (!settings.autoRemindersEnabled) {
        return { processed, sent, skipped, queued, reason: 'Rappels automatiques désactivés' };
      }

      if (!options?.ignoreQuietHours && !isWithinSendingHours(now, settings)) {
        return { processed, sent, skipped, queued, reason: 'Hors plage horaire autorisée' };
      }

      const status = await whatsAppService.getInstanceStatus();
      if (!status.connected) {
        return { processed, sent, skipped, queued, reason: 'WhatsApp déconnecté' };
      }

      // 2. Planifier les nouveaux rappels J-X / J+X dus (sans bloquer avec sleep)
      const candidates = await prisma.canalSubscription.findMany({
        where: {
          status: { in: ['ACTIVE', 'EXPIRING_SOON', 'EXPIRED'] },
          datesConfirmed: true,
          endDate: { not: null },
          renewalIntent: { notIn: ['PAID_CONFIRMED', 'REFUSED', 'WILL_PAY'] },
          subscriber: { optOut: false, whatsappVerified: { not: false } },
        },
        include: { subscriber: true },
        orderBy: { endDate: 'asc' },
        take: 250,
      });

      const lastScheduled = await prisma.canalReminder.findFirst({
        where: { status: { in: ['pending', 'sent'] } },
        orderBy: { scheduledAt: 'desc' },
        select: { scheduledAt: true },
      });
      let scheduleCursorMs = Math.max(now.getTime(), lastScheduled?.scheduledAt?.getTime() || 0);

      for (const sub of candidates) {
        const daysRemaining = computeDaysRemaining(sub.endDate, now, settings.timezone);
        const reminderType = resolveReminderTypeForDays(daysRemaining, settings);
        if (!reminderType) continue;

        const liveStatus = computeLiveStatus(sub, now);
        if (liveStatus !== sub.status) {
          await prisma.canalSubscription.update({ where: { id: sub.id }, data: { status: liveStatus } });
        }

        if (sub.renewalIntent === 'POSTPONED' && sub.promisedPayDate && sub.promisedPayDate > now) {
          continue;
        }

        const existingRem = await prisma.canalReminder.findFirst({
          where: { subscriptionId: sub.id, reminderType, status: { in: ['pending', 'sent'] } },
        });
        if (existingRem) continue;

        const pool =
          daysRemaining !== null && daysRemaining < 0
            ? settings.templatesPostExpiry
            : daysRemaining !== null && daysRemaining <= 1
            ? settings.templatesLastDay
            : settings.templatesBeforeExpiry;
        const picked = pool[sub.reminderCount % pool.length];
        let message = renderCanalTemplate(picked, {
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

        scheduleCursorMs = Math.max(now.getTime(), scheduleCursorMs) + (queued > 0 ? randInt(settings.minGapSeconds, settings.maxGapSeconds) * 1000 : 0);
        await prisma.canalReminder.create({
          data: {
            subscriptionId: sub.id,
            subscriberId: sub.subscriberId,
            reminderType,
            status: 'pending',
            scheduledAt: new Date(scheduleCursorMs),
            message,
          },
        });
        queued++;
      }

      // 3. Dépiler les messages `pending` arrivés à l'heure prévue, dans le respect des quotas
      const dayAgo = new Date(Date.now() - 86_400_000);
      const [sentReminders24h, sentOnboarding24h, lastSent] = await Promise.all([
        prisma.canalReminder.count({
          where: { status: 'sent', reminderType: { not: 'ONBOARDING' }, sentAt: { gte: dayAgo } },
        }),
        prisma.canalReminder.count({
          where: { status: 'sent', reminderType: 'ONBOARDING', sentAt: { gte: dayAgo } },
        }),
        prisma.canalReminder.findFirst({
          where: { status: 'sent' },
          orderBy: { sentAt: 'desc' },
          select: { sentAt: true },
        }),
      ]);

      let remQuota = settings.maxPerDay - sentReminders24h;
      let onbQuota = settings.maxOnboardingPerDay - sentOnboarding24h;

      // Respecter le gap minimum même entre deux ticks successifs
      if (lastSent?.sentAt && now.getTime() - lastSent.sentAt.getTime() < settings.minGapSeconds * 1000) {
        return { processed, sent, skipped, queued, reason: 'Pause anti-ban entre envois' };
      }

      const dueReminders = await prisma.canalReminder.findMany({
        where: { status: 'pending', scheduledAt: { lte: now } },
        include: { subscription: true, subscriber: true },
        orderBy: { scheduledAt: 'asc' },
        take: options?.ignoreQuietHours ? 10 : 1, // En mode normal : 1 envoi par tick de 60s pour étalement maximal
      });

      for (const rem of dueReminders) {
        const isOnboarding = rem.reminderType === 'ONBOARDING';
        if (isOnboarding && onbQuota <= 0) continue;
        if (!isOnboarding && remQuota <= 0) continue;

        processed++;
        const ok = await this.deliverPendingReminder(rem, settings);
        if (ok) {
          sent++;
          if (isOnboarding) onbQuota--;
          else remQuota--;
        } else {
          skipped++;
        }
      }

      return { processed, sent, skipped, queued };
    } finally {
      this.running = false;
    }
  }

  /**
   * Traite un message WhatsApp entrant si l'expéditeur est un abonné Canal+ suivi.
   * Gère :
   *  - Opt-out / Opt-in (STOP / START)
   *  - Accord d'initialisation (OUI)
   *  - Récupération automatique des dates d'abonnement / fin inconnues
   *  - Intentions de paiement / changement de bouquet / questions via Prompt Canal+
   */
  public async handleSubscriberInbound(params: {
    phone: string;
    whatsappLid?: string;
    pushName?: string;
    text: string;
    whatsappMessageId?: string;
    createIfMissing?: boolean;
    handleOutsideWindow?: boolean;
  }): Promise<{ handled: boolean; intent?: string; subscriptionId?: string }> {
    const normalizedPhone = normalizeCanalPhone(params.phone);
    if (!normalizedPhone) return { handled: false };

    const orFilters: any[] = [
      { phone: normalizedPhone },
      { realPhone: normalizedPhone },
      { whatsappLid: params.phone },
    ];
    if (params.whatsappLid) {
      orFilters.push({ whatsappLid: params.whatsappLid });
    }

    let subscriber = await prisma.canalSubscriber.findFirst({
      where: { OR: orFilters },
      include: {
        messages: { orderBy: { createdAt: 'desc' }, take: 6 },
        subscriptions: {
          where: { status: { in: ['ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'DATES_UNKNOWN'] } },
          orderBy: [{ datesConfirmed: 'asc' }, { endDate: 'asc' }],
          take: 1,
        },
      },
    });

    if (!subscriber && params.createIfMissing) {
      const createdSub = await prisma.canalSubscriber.create({
        data: {
          phone: normalizedPhone,
          realPhone: normalizedPhone.includes('@lid') ? null : normalizedPhone,
          whatsappLid: params.whatsappLid || (normalizedPhone.includes('@lid') ? normalizedPhone : null),
          fullName: (params.pushName || 'Client Canal+').trim(),
          onboardingStatus: 'PENDING_CONFIRMATION',
          subscriptions: {
            create: {
              decoderNumber: 'A_PRECISER',
              bouquet: 'Access',
              durationMonths: 1,
              amountFcfa: 5000,
              datesConfirmed: false,
              status: 'DATES_UNKNOWN',
            },
          },
        },
        include: {
          messages: { orderBy: { createdAt: 'desc' }, take: 6 },
          subscriptions: {
            where: { status: { in: ['ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'DATES_UNKNOWN'] } },
            orderBy: [{ datesConfirmed: 'asc' }, { endDate: 'asc' }],
            take: 1,
          },
        },
      });
      subscriber = createdSub;
    } else if (subscriber && params.whatsappLid && !subscriber.whatsappLid) {
      await prisma.canalSubscriber
        .update({ where: { id: subscriber.id }, data: { whatsappLid: params.whatsappLid } })
        .catch(() => undefined);
    }

    if (!subscriber || subscriber.subscriptions.length === 0) {
      return { handled: false };
    }

    const activeSub = subscriber.subscriptions[0];
    const daysRemaining = computeDaysRemaining(activeSub.endDate);
    const awaitingOnboarding = subscriber.onboardingStatus === 'PENDING_CONFIRMATION';
    const isInRenewalWindow =
      params.handleOutsideWindow ||
      !activeSub.datesConfirmed ||
      awaitingOnboarding ||
      (daysRemaining !== null && daysRemaining <= 7) ||
      activeSub.reminderCount > 0 ||
      activeSub.renewalIntent === 'PENDING_REPLY' ||
      activeSub.renewalIntent === 'WILL_PAY' ||
      activeSub.renewalIntent === 'CHANGE_BOUQUET';

    if (!isInRenewalWindow) {
      return { handled: false };
    }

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
        data: {
          optOut: isStop,
          optOutAt: isStop ? now : null,
          onboardingStatus: isStop ? 'DECLINED' : 'CONFIRMED',
          lastInboundAt: now,
          lastOutboundAt: now,
        },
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
          detectedIntent: isStop ? 'REFUSED' : 'OPT_IN_CONFIRMED',
        },
      });
      await whatsAppService.sendWhatsAppMessage(subscriber.phone, reply);
      await prisma.canalMessage.create({
        data: { subscriberId: subscriber.id, subscriptionId: activeSub.id, direction: 'outbound', content: reply },
      });
      return { handled: true, intent: isStop ? 'REFUSED' : 'START', subscriptionId: activeSub.id };
    }

    const settings = await getCanalSettings();
    const detected = await analyzeCanalPaymentIntent({
      inboundText: params.text,
      subscriberName: subscriber.fullName,
      decoderNumber: activeSub.decoderNumber,
      bouquet: activeSub.bouquet,
      amountFcfa: activeSub.amountFcfa,
      datesConfirmed: activeSub.datesConfirmed,
      awaitingOnboarding,
      recentMessages: subscriber.messages.slice().reverse(),
      settings,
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
        whatsappVerified: true,
        ...(detected.intent !== 'REFUSED' && awaitingOnboarding ? { onboardingStatus: 'CONFIRMED' } : {}),
        ...(detected.intent === 'REFUSED' ? { onboardingStatus: 'DECLINED' } : {}),
        ...(detected.paymentMethod ? { preferredPaymentMethod: detected.paymentMethod } : {}),
      },
    });

    // Mise à jour automatique des dates récupérées (ou formule/décodeur)
    let nextStartDate = activeSub.startDate;
    let nextEndDate = activeSub.endDate;
    let nextDatesConfirmed = activeSub.datesConfirmed;
    let nextBouquet = activeSub.bouquet;
    let nextAmountFcfa = activeSub.amountFcfa;
    let nextDecoder = activeSub.decoderNumber;

    if (detected.extractedEndDateIso || detected.extractedStartDateIso) {
      nextEndDate = detected.extractedEndDateIso
        ? new Date(detected.extractedEndDateIso)
        : addMonthsToDate(new Date(detected.extractedStartDateIso!), activeSub.durationMonths || 1);
      nextStartDate = detected.extractedStartDateIso
        ? new Date(detected.extractedStartDateIso)
        : addMonthsToDate(nextEndDate, -(activeSub.durationMonths || 1));
      nextDatesConfirmed = true;
    }

    if (detected.extractedBouquet) {
      const foundB = settings.bouquetCatalog.find(
        (b) =>
          b.label.toLowerCase() === detected.extractedBouquet!.toLowerCase() ||
          b.code.toLowerCase() === detected.extractedBouquet!.toLowerCase()
      );
      nextBouquet = foundB?.label || detected.extractedBouquet;
      if (foundB) nextAmountFcfa = foundB.monthlyPriceFcfa * (activeSub.durationMonths || 1);
    }

    if (detected.extractedDecoderNumber && (!activeSub.decoderNumber || activeSub.decoderNumber === 'A_PRECISER')) {
      nextDecoder = detected.extractedDecoderNumber;
    }

    let paymentManagerId = activeSub.paymentManagerId;
    let forwardedAt = activeSub.forwardedAt;
    if (
      (detected.intent === 'WILL_PAY' || detected.intent === 'CHANGE_BOUQUET' || detected.intent === 'SAV_SIGNAL') &&
      settings.autoForwardToManager
    ) {
      paymentManagerId = await this.pickPaymentManagerId(activeSub.paymentManagerId || subscriber.assignedAgentId, settings);
      forwardedAt = now;
    }

    const nextLiveStatus = computeLiveStatus(
      { status: activeSub.status === 'DATES_UNKNOWN' ? 'ACTIVE' : activeSub.status, endDate: nextEndDate, datesConfirmed: nextDatesConfirmed },
      now
    );

    const updatedSub = await prisma.canalSubscription.update({
      where: { id: activeSub.id },
      data: {
        startDate: nextStartDate,
        endDate: nextEndDate,
        datesConfirmed: nextDatesConfirmed,
        bouquet: nextBouquet,
        amountFcfa: nextAmountFcfa,
        decoderNumber: nextDecoder,
        status: nextLiveStatus,
        renewalIntent:
          detected.intent === 'OPT_IN_CONFIRMED' || detected.intent === 'DATE_PROVIDED'
            ? activeSub.renewalIntent === 'NONE'
              ? 'NONE'
              : activeSub.renewalIntent
            : detected.intent === 'QUESTION' || detected.intent === 'SAV_SIGNAL'
            ? 'PENDING_REPLY'
            : detected.intent,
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

    // Réponses contextuelles & notifications temps réel
    const firstName = subscriber.fullName.split(/\s+/)[0] || '';
    let autoReply: string | null = null;

    if (detected.intent === 'DATE_PROVIDED' && nextEndDate) {
      const remDays = computeDaysRemaining(nextEndDate, now, settings.timezone);
      if (detected.source === 'ai' && detected.replyMessage) {
        autoReply = detected.replyMessage;
      } else if (remDays !== null && remDays <= 3) {
        autoReply = `Merci ${firstName} ✅ C'est enregistré pour votre décodeur *${nextDecoder}* (*${nextBouquet}*, fin le *${formatDateFr(nextEndDate, settings.timezone)}*).\n\nVotre échéance est proche (${remDays <= 0 ? 'expirée' : `dans ${remDays} jour(s)`}) : voulez-vous déjà préparer le réabonnement (*${formatFcfa(nextAmountFcfa)}*) ? Répondez *OUI* pour payer maintenant.`;
      } else {
        autoReply = `Parfait ${firstName} ✅ Votre suivi est bien mis à jour : décodeur *${nextDecoder}* (*${nextBouquet}*) jusqu'au *${formatDateFr(nextEndDate, settings.timezone)}*. Nous vous préviendrons à temps avant la coupure !`;
      }
    } else if (detected.intent === 'OPT_IN_CONFIRMED') {
      autoReply = nextDatesConfirmed
        ? `Merci ${firstName} ✅ Votre suivi Canal+ est activé pour le décodeur *${nextDecoder}* (échéance *${formatDateFr(nextEndDate, settings.timezone)}*). Vous recevrez un rappel à temps pour éviter toute coupure.`
        : `Merci ${firstName} ✅ Pour activer vos rappels sur le décodeur *${nextDecoder}*, indiquez-moi simplement votre *date d'abonnement ou de fin actuelle* (ex: 25/12/2026).`;
    } else if (detected.intent === 'WILL_PAY' || detected.intent === 'CHANGE_BOUQUET') {
      emitCanalIntentAlert({
        subscriptionId: updatedSub.id,
        subscriberId: subscriber.id,
        intent: detected.intent,
        paymentManagerId,
        message: `💰 ${subscriber.fullName} souhaite ${
          detected.intent === 'CHANGE_BOUQUET' ? 'changer de formule / payer' : 'payer son réabonnement'
        } (${nextBouquet} - ${formatFcfa(nextAmountFcfa)})`,
        subscription: this.enrichSubscription(updatedSub),
      });

      if (settings.autoSendPaymentInstructions && settings.paymentInstructions) {
        autoReply =
          detected.intent === 'CHANGE_BOUQUET' && !detected.requestedBouquet
            ? detected.replyMessage ||
              `Bien reçu ${firstName} 👍 Quelle nouvelle formule Canal+ souhaitez-vous (Access, Access+, Évasion, Évasion+, Tout Canal+) ? Un conseiller prépare votre réabonnement dès réception.`
            : renderCanalTemplate(settings.paymentInstructions, {
                fullName: subscriber.fullName,
                decoderNumber: nextDecoder,
                bouquet: detected.requestedBouquet || nextBouquet,
                endDate: nextEndDate,
                amountFcfa: nextAmountFcfa,
                daysRemaining: computeDaysRemaining(nextEndDate),
                timezone: settings.timezone,
              });
      } else if (detected.source === 'ai' && detected.replyMessage) {
        autoReply = detected.replyMessage;
      }
    } else if (detected.intent === 'SAV_SIGNAL') {
      emitCanalIntentAlert({
        subscriptionId: updatedSub.id,
        subscriberId: subscriber.id,
        intent: 'SAV_SIGNAL',
        paymentManagerId,
        message: `🛠️ ${subscriber.fullName} signale un souci technique/paiement (${nextDecoder})`,
        subscription: this.enrichSubscription(updatedSub),
      });
      autoReply =
        detected.replyMessage ||
        `Merci ${firstName}, votre message concernant le décodeur *${nextDecoder}* est transmis à un conseiller qui vérifie votre dossier immédiatement.`;
    } else if (detected.intent === 'POSTPONED') {
      autoReply =
        detected.replyMessage ||
        `C'est bien noté ${firstName} 👍 Nous restons disponibles dès que vous serez prêt(e) pour réactiver le décodeur *${nextDecoder}*.`;
    } else if (detected.replyMessage) {
      autoReply = detected.replyMessage;
    }

    if (autoReply) {
      await whatsAppService.sendWhatsAppMessage(subscriber.phone, autoReply);
      await prisma.canalMessage.create({
        data: {
          subscriberId: subscriber.id,
          subscriptionId: activeSub.id,
          direction: 'outbound',
          content: autoReply,
        },
      });
      await prisma.canalSubscriber.update({ where: { id: subscriber.id }, data: { lastOutboundAt: new Date() } });
    }

    // Envoi différé (1 fois par client) de la fiche contact pour les Statuts WhatsApp
    if (detected.intent !== 'REFUSED' && !subscriber.contactCardSentAt && !subscriber.optOut) {
      setTimeout(() => {
        Promise.all([
          import('../contacts/contacts.settings.js'),
          import('../contacts/contacts.service.js'),
        ])
          .then(async ([{ getContactCardSettings }, { contactsService }]) => {
            const cfg = await getContactCardSettings();
            if (cfg.enabled && cfg.autoSendAfterCanalReply && cfg.businessPhone?.trim()) {
              await contactsService.sendContactCard({
                phone: subscriber.realPhone || subscriber.phone,
                fullName: subscriber.fullName,
                settingsOverride: cfg,
              });
            }
          })
          .catch(() => undefined);
      }, 8000);
    }

    return { handled: true, intent: detected.intent, subscriptionId: activeSub.id };
  }

  public async sendManualSubscriberMedia(
    subscriptionId: string,
    params: {
      fileBase64: string;
      fileName: string;
      mimetype: string;
      mediatype: 'document' | 'image' | 'video' | 'audio';
      caption?: string;
    },
    agentId: string
  ) {
    const sub = await prisma.canalSubscription.findUnique({
      where: { id: subscriptionId },
      include: { subscriber: true },
    });
    if (!sub) throw new Error('Abonnement introuvable');

    const res = await whatsAppService.sendWhatsAppMedia({
      phone: sub.subscriber.phone,
      mediaBase64OrUrl: params.fileBase64,
      mediatype: params.mediatype,
      mimetype: params.mimetype,
      fileName: params.fileName,
      caption: params.caption,
    });

    const msg = await prisma.canalMessage.create({
      data: {
        subscriberId: sub.subscriberId,
        subscriptionId: sub.id,
        direction: 'outbound',
        messageType: params.mediatype,
        content: `📎 *${params.fileName}*${params.caption ? `\n${params.caption}` : ''}`,
        sentByAgentId: agentId,
      },
    });
    await prisma.canalSubscriber.update({ where: { id: sub.subscriberId }, data: { lastOutboundAt: new Date() } });
    return { message: msg, simulated: Boolean(res?.simulated), error: res?.error };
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

    const [
      activeCount,
      expiringSoonCount,
      readyToPayCount,
      expiredCount,
      datesUnknownCount,
      onboardingNotSentCount,
      renewedThisMonth,
    ] = await Promise.all([
      prisma.canalSubscription.count({
        where: { ...scopeWhere, status: { notIn: ['RENEWED', 'CANCELLED', 'DATES_UNKNOWN'] }, endDate: { gte: todayStart } },
      }),
      prisma.canalSubscription.count({
        where: {
          ...scopeWhere,
          status: { notIn: ['RENEWED', 'CANCELLED', 'DATES_UNKNOWN'] },
          datesConfirmed: true,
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
        where: {
          ...scopeWhere,
          status: { notIn: ['RENEWED', 'CANCELLED', 'DATES_UNKNOWN'] },
          datesConfirmed: true,
          endDate: { lt: todayStart },
        },
      }),
      prisma.canalSubscription.count({
        where: {
          ...scopeWhere,
          status: { notIn: ['RENEWED', 'CANCELLED'] },
          OR: [{ datesConfirmed: false }, { endDate: null }],
        },
      }),
      prisma.canalSubscription.count({
        where: {
          ...scopeWhere,
          status: { notIn: ['RENEWED', 'CANCELLED'] },
          subscriber: { onboardingStatus: 'NOT_SENT', optOut: false },
        },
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
      datesUnknownCount,
      onboardingNotSentCount,
      renewedThisMonthCount: renewedThisMonth.length,
      revenueThisMonthFcfa,
      renewalRatePercent,
    };
  }

  /**
   * Import en masse depuis un fichier Excel (.xlsx) :
   * Colonnes supportées : Nom | Telephone | Decodeur | Formule | Montant | Date_Debut | Date_Fin
   * Si Date_Debut et Date_Fin sont vides, le client est importé avec `datesUnknown: true`
   * afin de récupérer la date par message WhatsApp de démarrage.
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
    let unknownDatesCount = 0;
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

        const hasRawStart = Boolean(rawStart && String(rawStart).trim());
        const hasRawEnd = Boolean(rawEnd && String(rawEnd).trim());
        const datesUnknown = !hasRawStart && !hasRawEnd;

        const startDate = hasRawStart
          ? rawStart instanceof Date
            ? rawStart
            : new Date(String(rawStart))
          : null;
        const endDate = hasRawEnd
          ? rawEnd instanceof Date
            ? rawEnd
            : new Date(String(rawEnd))
          : startDate
          ? addMonthsToDate(startDate, 1)
          : null;

        if (datesUnknown) unknownDatesCount++;

        await this.createSubscription({
          fullName: fullName || 'Abonné Canal+',
          phone: rawPhone,
          decoderNumber: rawDecoder,
          bouquet,
          amountFcfa: rawAmount && !isNaN(rawAmount) ? rawAmount : undefined,
          startDate,
          endDate,
          datesUnknown,
          sendOnboardingNow: false,
          paymentManagerId: defaultManagerId || null,
        });
        created++;
      } catch (err: any) {
        errors.push({ row: r, error: err?.message || 'Ligne invalide' });
      }
    }

    return { created, unknownDatesCount, errors };
  }

  public async exportSubscriptionsXlsx(filter?: string, paymentManagerId?: string): Promise<Buffer> {
    const res = await this.listSubscriptions({ filter, paymentManagerId, page: 1, limit: 5000 });
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Abonnés Canal+');

    sheet.columns = [
      { header: 'Client', key: 'fullName', width: 24 },
      { header: 'Téléphone WhatsApp', key: 'phone', width: 18 },
      { header: 'Onboarding', key: 'onboardingStatus', width: 18 },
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
        onboardingStatus: s.subscriber?.onboardingStatus || 'NOT_SENT',
        decoderNumber: s.decoderNumber,
        bouquet: s.bouquet,
        amountFcfa: s.amountFcfa,
        startDate: formatDateFr(s.startDate ? new Date(s.startDate) : null),
        endDate: formatDateFr(s.endDate ? new Date(s.endDate) : null),
        daysRemaining: s.daysRemaining ?? 'N/A',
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

function paymentManagerIdScope(id: string) {
  return id;
}

export const subscriptionsService = new SubscriptionsService();
