import crypto from 'crypto';
import ExcelJS from 'exceljs';
import { prisma } from '../../plugins/prisma.js';
import { emitReviewNegativeAlert, emitReviewUpdated } from '../../plugins/socketio.js';
import { isWithinSendingHours } from '../followups/followups.service.js';
import { whatsAppService } from '../whatsapp/whatsapp.service.js';
import { analyzeReviewFeedback } from './reviews.intent.js';
import { getReviewSettings, ReviewSettings } from './reviews.settings.js';

const randInt = (min: number, max: number) => Math.floor(min + Math.random() * (max - min + 1));

export function normalizeReviewPhone(raw: string): string {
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

export function generateShortCode(): string {
  return crypto.randomBytes(4).toString('base64url').slice(0, 6);
}

export function resolvePlatformTarget(
  mode: 'GOOGLE' | 'TRUSTPILOT' | 'ROTATION',
  settings: ReviewSettings,
  indexHint = 0
): { platform: 'GOOGLE' | 'TRUSTPILOT'; targetUrl: string } | null {
  const hasGoogle = Boolean(settings.googleReviewUrl?.trim());
  const hasTrustpilot = Boolean(settings.trustpilotReviewUrl?.trim());

  if (!hasGoogle && !hasTrustpilot) return null;

  if (mode === 'GOOGLE') {
    return hasGoogle
      ? { platform: 'GOOGLE', targetUrl: settings.googleReviewUrl.trim() }
      : { platform: 'TRUSTPILOT', targetUrl: settings.trustpilotReviewUrl.trim() };
  }
  if (mode === 'TRUSTPILOT') {
    return hasTrustpilot
      ? { platform: 'TRUSTPILOT', targetUrl: settings.trustpilotReviewUrl.trim() }
      : { platform: 'GOOGLE', targetUrl: settings.googleReviewUrl.trim() };
  }

  // ROTATION pondérée selon googleSharePercent
  if (hasGoogle && hasTrustpilot) {
    const bucket = (indexHint * 17 + Math.floor(Math.random() * 100)) % 100;
    if (bucket < settings.googleSharePercent) {
      return { platform: 'GOOGLE', targetUrl: settings.googleReviewUrl.trim() };
    }
    return { platform: 'TRUSTPILOT', targetUrl: settings.trustpilotReviewUrl.trim() };
  }
  return hasGoogle
    ? { platform: 'GOOGLE', targetUrl: settings.googleReviewUrl.trim() }
    : { platform: 'TRUSTPILOT', targetUrl: settings.trustpilotReviewUrl.trim() };
}

export function renderReviewTemplate(
  template: string,
  vars: { customerName?: string | null; platform: string; shortLink: string }
): string {
  const firstName = (vars.customerName || '').trim().split(/\s+/)[0] || '';
  const platformLabel = vars.platform === 'TRUSTPILOT' ? 'Trustpilot' : 'Google';
  return template
    .replace(/\{prenom\}/gi, firstName)
    .replace(/\{nom\}/gi, (vars.customerName || '').trim())
    .replace(/\{plateforme\}/gi, platformLabel)
    .replace(/\{lien\}/gi, vars.shortLink)
    .replace(/[ \t]+([,.])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function buildShortLink(shortCode: string, settings: ReviewSettings, fallbackOrigin?: string): string {
  const base =
    settings.publicBaseUrl?.trim().replace(/\/+$/, '') ||
    process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') ||
    fallbackOrigin?.replace(/\/+$/, '') ||
    'https://canal.bossseo.net';
  return `${base}/api/r/${shortCode}`;
}

export class ReviewsService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  public start(intervalMs = 60_000) {
    if (this.timer) return;
    console.log('✓ [Avis] Planificateur avis Google / Trustpilot démarré (tick 60s)');
    this.timer = setInterval(() => {
      this.tick().catch((e) => console.error('[Avis] Erreur tick:', e?.message || e));
    }, intervalMs);
  }

  public stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Vérifie strictement si ce client a déjà reçu ou a une demande d'avis en cours.
   * Par défaut (`onlyOncePerCustomer = true`), un client ne reçoit qu'UNE SEULE demande à vie.
   */
  public async hasCustomerAlreadyBeenSolicited(
    phone: string,
    settings?: ReviewSettings,
    whatsappLid?: string | null
  ): Promise<{ blocked: boolean; reason?: string }> {
    const cfg = settings || (await getReviewSettings());
    const normalized = normalizeReviewPhone(phone);
    if (!normalized) return { blocked: true, reason: 'Numéro invalide' };

    const orFilters: any[] = [{ phone: normalized }, { realPhone: normalized }];
    if (whatsappLid) orFilters.push({ whatsappLid });

    // Si opt-out explicite sur une demande précédente, ne jamais resolliciter
    const optedOut = await prisma.reviewRequest.findFirst({
      where: { OR: orFilters, status: 'OPTED_OUT' },
    });
    if (optedOut) return { blocked: true, reason: 'Client désinscrit (STOP)' };

    if (cfg.onlyOncePerCustomer) {
      const existing = await prisma.reviewRequest.findFirst({
        where: {
          OR: orFilters,
          status: { notIn: ['FAILED', 'SKIPPED'] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) {
        return { blocked: true, reason: 'Déjà sollicité (règle 1 fois par client)' };
      }
      return { blocked: false };
    }

    const cutoff = new Date(Date.now() - cfg.cooldownDays * 86_400_000);
    const recent = await prisma.reviewRequest.findFirst({
      where: {
        OR: orFilters,
        status: { notIn: ['FAILED', 'SKIPPED'] },
        createdAt: { gte: cutoff },
      },
    });
    if (recent) {
      return { blocked: true, reason: `Déjà sollicité dans les ${cfg.cooldownDays} derniers jours` };
    }
    return { blocked: false };
  }

  /**
   * Planifie une demande d'avis unitaire (manuelle ou post-achat / post-réabonnement).
   */
  public async scheduleReviewRequest(input: {
    customerName: string;
    phone: string;
    whatsappLid?: string | null;
    source?: 'MANUAL' | 'IMPORT' | 'CAMPAIGN' | 'CHAT_PURCHASE' | 'CANAL_RENEWAL';
    sourceEntityId?: string | null;
    campaignId?: string | null;
    platformMode?: 'GOOGLE' | 'TRUSTPILOT' | 'ROTATION';
    flowMode?: 'TWO_STEP' | 'DIRECT';
    scheduledAt?: Date;
    sendNow?: boolean;
    force?: boolean;
    actorId?: string;
    indexHint?: number;
  }) {
    const settings = await getReviewSettings();
    const phone = normalizeReviewPhone(input.phone);
    if (!phone) throw new Error('Numéro de téléphone invalide');

    if (!input.force) {
      const check = await this.hasCustomerAlreadyBeenSolicited(phone, settings, input.whatsappLid);
      if (check.blocked) {
        return { created: false, skippedReason: check.reason };
      }
    }

    const resolved = resolvePlatformTarget(
      input.platformMode || settings.defaultPlatformMode,
      settings,
      input.indexHint || 0
    );
    if (!resolved) {
      throw new Error('Configurez au moins un lien Google Avis ou Trustpilot dans les paramètres.');
    }

    const shortCode = await this.generateUniqueShortCode();
    const scheduledAt = input.sendNow ? new Date() : input.scheduledAt || new Date();

    const record = await prisma.reviewRequest.create({
      data: {
        campaignId: input.campaignId || null,
        source: input.source || 'MANUAL',
        sourceEntityId: input.sourceEntityId || null,
        customerName: (input.customerName || 'Client').trim(),
        phone,
        realPhone: phone.includes('@lid') ? null : phone,
        whatsappLid: input.whatsappLid || (phone.includes('@lid') ? phone : null),
        platform: resolved.platform,
        flowMode: input.flowMode || settings.defaultFlowMode,
        shortCode,
        targetUrl: resolved.targetUrl,
        status: 'PENDING',
        scheduledAt,
        createdById: input.actorId || null,
      },
    });

    emitReviewUpdated(record);

    if (input.sendNow) {
      const delivery = await this.deliverReviewRequest(record.id, settings);
      const updated = await prisma.reviewRequest.findUnique({ where: { id: record.id } });
      return { created: true, request: updated, delivery };
    }

    return { created: true, request: record };
  }

  private async generateUniqueShortCode(): Promise<string> {
    for (let i = 0; i < 6; i++) {
      const code = generateShortCode();
      const exists = await prisma.reviewRequest.findUnique({ where: { shortCode: code }, select: { id: true } });
      if (!exists) return code;
    }
    return `${generateShortCode()}${Date.now().toString(36).slice(-2)}`;
  }

  /**
   * Hook non bloquant appelé après un achat (Chat global Lead converti) ou un réabonnement Canal+.
   * Respecte strictement `onlyOncePerCustomer` : ne sollicite qu'une seule fois par utilisateur.
   */
  public async triggerPostActionReview(params: {
    source: 'CHAT_PURCHASE' | 'CANAL_RENEWAL';
    sourceEntityId: string;
    customerName: string;
    phone: string;
    whatsappLid?: string | null;
  }) {
    const settings = await getReviewSettings();
    if (!settings.enabled) return { triggered: false, reason: 'Module avis désactivé' };
    if (params.source === 'CHAT_PURCHASE' && !settings.autoTriggerOnChatPurchase) {
      return { triggered: false, reason: 'Déclencheur chat désactivé' };
    }
    if (params.source === 'CANAL_RENEWAL' && !settings.autoTriggerOnCanalRenewal) {
      return { triggered: false, reason: 'Déclencheur Canal+ désactivé' };
    }
    if (!settings.googleReviewUrl?.trim() && !settings.trustpilotReviewUrl?.trim()) {
      return { triggered: false, reason: 'Aucun lien avis configuré' };
    }

    const scheduledAt = new Date(Date.now() + settings.autoTriggerDelayHours * 3_600_000);
    return this.scheduleReviewRequest({
      customerName: params.customerName,
      phone: params.phone,
      whatsappLid: params.whatsappLid,
      source: params.source,
      sourceEntityId: params.sourceEntityId,
      scheduledAt,
      sendNow: false,
      actorId: 'system',
    });
  }

  /**
   * Crée une campagne lissée à partir de clients existants (Chat / Canal+) ou d'une liste personnalisée.
   */
  public async createCampaign(params: {
    name: string;
    targetType: 'CHAT_CLIENTS' | 'CANAL_SUBSCRIBERS' | 'CUSTOM_CONTACTS';
    platformMode?: 'GOOGLE' | 'TRUSTPILOT' | 'ROTATION';
    flowMode?: 'TWO_STEP' | 'DIRECT';
    maxPerDay?: number;
    contacts?: Array<{ customerName: string; phone: string }>;
    actorId?: string;
  }) {
    const settings = await getReviewSettings();
    if (!settings.googleReviewUrl?.trim() && !settings.trustpilotReviewUrl?.trim()) {
      throw new Error('Configurez au moins un lien Google Avis ou Trustpilot avant de créer une campagne.');
    }

    let rawTargets: Array<{ customerName: string; phone: string; sourceEntityId?: string }> = [];
    if (params.targetType === 'CHAT_CLIENTS') {
      const leads = await prisma.lead.findMany({
        where: { isClient: true, optOut: false },
        select: { id: true, firstName: true, lastName: true, phone: true, realPhone: true },
        orderBy: { convertedAt: 'desc' },
        take: 1000,
      });
      rawTargets = leads.map((l) => ({
        customerName: `${l.firstName || ''} ${l.lastName || ''}`.trim() || 'Client',
        phone: l.realPhone || l.phone,
        sourceEntityId: l.id,
      }));
    } else if (params.targetType === 'CANAL_SUBSCRIBERS') {
      const subs = await prisma.canalSubscriber.findMany({
        where: { optOut: false, whatsappVerified: { not: false } },
        select: { id: true, fullName: true, phone: true, realPhone: true },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      rawTargets = subs.map((s) => ({
        customerName: s.fullName || 'Client Canal+',
        phone: s.realPhone || s.phone,
        sourceEntityId: s.id,
      }));
    } else {
      rawTargets = (params.contacts || []).map((c) => ({
        customerName: c.customerName || 'Client',
        phone: c.phone,
      }));
    }

    const dailyCap = Math.max(1, Math.min(200, params.maxPerDay || settings.maxPerDay));
    const campaign = await prisma.reviewCampaign.create({
      data: {
        name: params.name.trim(),
        platformMode: params.platformMode || settings.defaultPlatformMode,
        flowMode: params.flowMode || settings.defaultFlowMode,
        status: 'RUNNING',
        maxPerDay: dailyCap,
        totalTargets: 0,
        createdById: params.actorId || null,
      },
    });

    const seenPhones = new Set<string>();
    let queued = 0;
    let skipped = 0;
    let cursorMs = Date.now();

    for (let i = 0; i < rawTargets.length; i++) {
      const t = rawTargets[i];
      const norm = normalizeReviewPhone(t.phone);
      if (!norm || seenPhones.has(norm)) {
        skipped++;
        continue;
      }
      seenPhones.add(norm);

      if (queued > 0) {
        const dayOffset = Math.floor(queued / dailyCap);
        const withinDayGap = randInt(settings.minGapSeconds, settings.maxGapSeconds) * 1000;
        cursorMs = Math.max(Date.now() + dayOffset * 86_400_000, cursorMs + withinDayGap);
      }

      const res = await this.scheduleReviewRequest({
        customerName: t.customerName,
        phone: norm,
        source: 'CAMPAIGN',
        sourceEntityId: t.sourceEntityId || null,
        campaignId: campaign.id,
        platformMode: campaign.platformMode as any,
        flowMode: campaign.flowMode as any,
        scheduledAt: new Date(cursorMs),
        actorId: params.actorId,
        indexHint: i,
      });

      if (res.created) queued++;
      else skipped++;
    }

    const updatedCampaign = await prisma.reviewCampaign.update({
      where: { id: campaign.id },
      data: {
        totalTargets: queued,
        status: queued === 0 ? 'COMPLETED' : 'RUNNING',
      },
    });

    return { campaign: updatedCampaign, queued, skipped };
  }

  /**
   * Importe des contacts depuis Excel (.xlsx) : Nom | Telephone
   * et lance une campagne lissée (sans jamais dupliquer un client déjà sollicité).
   */
  public async importFromExcelBuffer(
    buffer: Buffer,
    opts: { campaignName?: string; platformMode?: 'GOOGLE' | 'TRUSTPILOT' | 'ROTATION'; flowMode?: 'TWO_STEP' | 'DIRECT'; actorId?: string }
  ) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as any);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error('Feuille Excel vide');

    const headers: string[] = [];
    sheet.getRow(1).eachCell((cell, colNumber) => {
      headers[colNumber] = String(cell.value || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    });

    const findCol = (patterns: string[]) => headers.findIndex((h) => h && patterns.some((p) => h.includes(p)));
    const colName = findCol(['nom', 'client', 'name']);
    const colPhone = findCol(['tel', 'phone', 'whatsapp', 'numero']);
    if (colPhone < 1) throw new Error('Colonne Telephone manquante dans le fichier Excel');

    const contacts: Array<{ customerName: string; phone: string }> = [];
    for (let r = 2; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const phone = String(row.getCell(colPhone).value || '').trim();
      if (!phone) continue;
      const customerName = colName >= 1 ? String(row.getCell(colName).value || 'Client').trim() : 'Client';
      contacts.push({ customerName: customerName || 'Client', phone });
    }

    return this.createCampaign({
      name: opts.campaignName?.trim() || `Import Avis ${new Date().toLocaleDateString('fr-FR')}`,
      targetType: 'CUSTOM_CONTACTS',
      platformMode: opts.platformMode,
      flowMode: opts.flowMode,
      contacts,
      actorId: opts.actorId,
    });
  }

  public async deliverReviewRequest(requestId: string, settingsOverride?: ReviewSettings) {
    const settings = settingsOverride || (await getReviewSettings());
    const req = await prisma.reviewRequest.findUnique({ where: { id: requestId } });
    if (!req || req.status !== 'PENDING') return { sent: false, reason: 'Statut non éligible' };

    if (settings.verifyWhatsAppBeforeSend && !req.phone.includes('@lid')) {
      const check = await whatsAppService.verifyWhatsAppNumber(req.phone);
      if (check === 'not_found') {
        await prisma.reviewRequest.update({
          where: { id: req.id },
          data: { status: 'SKIPPED', error: 'Numéro non enregistré sur WhatsApp' },
        });
        return { sent: false, reason: 'Numéro inexistant sur WhatsApp' };
      }
    }

    const shortLink = buildShortLink(req.shortCode, settings);
    const pool =
      req.flowMode === 'DIRECT' ? settings.templatesDirectInvite : settings.templatesFeedbackPrompt;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    let message = renderReviewTemplate(picked, {
      customerName: req.customerName,
      platform: req.platform,
      shortLink,
    });
    if (settings.includeStopFooter && settings.stopFooter) {
      message = `${message}\n\n${settings.stopFooter}`;
    }

    const typingDelayMs = Math.min(Math.max(message.length * 25, 1400), 4500);
    const sendRes = await whatsAppService.sendWhatsAppMessage(req.phone, message, { typingDelayMs });
    const sentOk = !sendRes?.simulated;
    const now = new Date();

    const nextStatus = !sentOk
      ? 'FAILED'
      : req.flowMode === 'DIRECT'
      ? 'LINK_SENT'
      : 'AWAITING_FEEDBACK';

    const updated = await prisma.reviewRequest.update({
      where: { id: req.id },
      data: {
        status: nextStatus,
        sentAt: sentOk ? now : null,
        linkSentAt: sentOk && req.flowMode === 'DIRECT' ? now : null,
        error: sentOk ? null : String(sendRes?.error || sendRes?.message || 'WhatsApp déconnecté'),
      },
    });

    emitReviewUpdated(updated);
    return { sent: sentOk, status: nextStatus, message };
  }

  public async tick(options?: { ignoreQuietHours?: boolean }) {
    if (this.running) return { processed: 0, sent: 0, skipped: 0, reason: 'Déjà en cours' };
    this.running = true;
    let processed = 0;
    let sent = 0;
    let skipped = 0;

    try {
      const settings = await getReviewSettings();
      if (!settings.enabled) return { processed: 0, sent: 0, skipped: 0, reason: 'Module désactivé' };

      const now = new Date();
      if (!options?.ignoreQuietHours && !isWithinSendingHours(now, settings)) {
        return { processed: 0, sent: 0, skipped: 0, reason: 'Hors plage horaire autorisée' };
      }

      const waStatus = await whatsAppService.getInstanceStatus();
      if (!waStatus.connected) {
        return { processed: 0, sent: 0, skipped: 0, reason: 'WhatsApp déconnecté' };
      }

      const dayAgo = new Date(Date.now() - 86_400_000);
      const [sent24h, lastSent] = await Promise.all([
        prisma.reviewRequest.count({
          where: { sentAt: { gte: dayAgo }, status: { notIn: ['FAILED', 'SKIPPED'] } },
        }),
        prisma.reviewRequest.findFirst({
          where: { sentAt: { not: null } },
          orderBy: { sentAt: 'desc' },
          select: { sentAt: true },
        }),
      ]);

      let remaining = settings.maxPerDay - sent24h;
      if (remaining <= 0) return { processed: 0, sent: 0, skipped: 0, reason: 'Plafond journalier atteint' };

      if (
        !options?.ignoreQuietHours &&
        lastSent?.sentAt &&
        now.getTime() - lastSent.sentAt.getTime() < settings.minGapSeconds * 1000
      ) {
        return { processed: 0, sent: 0, skipped: 0, reason: 'Pause anti-ban entre envois' };
      }

      const due = await prisma.reviewRequest.findMany({
        where: {
          status: 'PENDING',
          scheduledAt: { lte: now },
          OR: [{ campaignId: null }, { campaign: { status: 'RUNNING' } }],
        },
        orderBy: { scheduledAt: 'asc' },
        take: options?.ignoreQuietHours ? 5 : 1,
      });

      for (const req of due) {
        if (remaining <= 0) break;
        processed++;
        const res = await this.deliverReviewRequest(req.id, settings);
        if (res.sent) {
          sent++;
          remaining--;
        } else {
          skipped++;
        }
      }

      // Clôturer automatiquement les campagnes qui n'ont plus de PENDING
      const runningCampaigns = await prisma.reviewCampaign.findMany({
        where: { status: 'RUNNING' },
        select: { id: true },
      });
      for (const c of runningCampaigns) {
        const pendingCount = await prisma.reviewRequest.count({
          where: { campaignId: c.id, status: 'PENDING' },
        });
        if (pendingCount === 0) {
          await prisma.reviewCampaign.update({ where: { id: c.id }, data: { status: 'COMPLETED' } });
        }
      }

      return { processed, sent, skipped };
    } finally {
      this.running = false;
    }
  }

  /**
   * Intercepte la réponse WhatsApp uniquement si le client attend une prise de température d'avis (`AWAITING_FEEDBACK`).
   */
  public async handleInboundReviewReply(params: {
    phone: string;
    whatsappLid?: string;
    text: string;
  }): Promise<{ handled: boolean; sentiment?: string }> {
    const normalized = normalizeReviewPhone(params.phone);
    if (!normalized) return { handled: false };

    const orFilters: any[] = [{ phone: normalized }, { realPhone: normalized }];
    if (params.whatsappLid) orFilters.push({ whatsappLid: params.whatsappLid });

    const pendingFeedback = await prisma.reviewRequest.findFirst({
      where: { OR: orFilters, status: 'AWAITING_FEEDBACK' },
      orderBy: { sentAt: 'desc' },
    });

    if (!pendingFeedback) return { handled: false };

    const settings = await getReviewSettings();
    const optCmd = whatsAppService.detectOptCommand(params.text);
    if (optCmd === 'stop') {
      const updated = await prisma.reviewRequest.update({
        where: { id: pendingFeedback.id },
        data: { status: 'OPTED_OUT', feedbackText: params.text },
      });
      emitReviewUpdated(updated);
      await whatsAppService.sendWhatsAppMessage(
        pendingFeedback.phone,
        "C'est noté ✅ Vous ne recevrez plus de demandes d'avis de notre part. Merci et belle journée !"
      );
      return { handled: true, sentiment: 'OPTED_OUT' };
    }

    const analysis = await analyzeReviewFeedback(params.text);
    const now = new Date();

    if (analysis.sentiment === 'POSITIVE') {
      const shortLink = buildShortLink(pendingFeedback.shortCode, settings);
      const tpl =
        settings.templatesLinkInvite[Math.floor(Math.random() * settings.templatesLinkInvite.length)];
      const reply = renderReviewTemplate(tpl, {
        customerName: pendingFeedback.customerName,
        platform: pendingFeedback.platform,
        shortLink,
      });

      await whatsAppService.sendWhatsAppMessage(pendingFeedback.phone, reply);
      const updated = await prisma.reviewRequest.update({
        where: { id: pendingFeedback.id },
        data: {
          status: 'LINK_SENT',
          satisfactionScore: analysis.score,
          feedbackText: params.text,
          linkSentAt: now,
        },
      });
      emitReviewUpdated(updated);
      return { handled: true, sentiment: 'POSITIVE' };
    }

    if (analysis.sentiment === 'NEGATIVE') {
      const apology = renderReviewTemplate(settings.negativeApologyTemplate, {
        customerName: pendingFeedback.customerName,
        platform: pendingFeedback.platform,
        shortLink: '',
      });
      await whatsAppService.sendWhatsAppMessage(pendingFeedback.phone, apology);
      const updated = await prisma.reviewRequest.update({
        where: { id: pendingFeedback.id },
        data: {
          status: 'NEGATIVE_ALERT',
          satisfactionScore: analysis.score,
          feedbackText: params.text,
        },
      });
      emitReviewUpdated(updated);
      emitReviewNegativeAlert({
        reviewId: updated.id,
        customerName: updated.customerName,
        phone: updated.phone,
        score: updated.satisfactionScore,
        feedbackText: updated.feedbackText,
        message: `⚠️ Retour client insatisfait (${updated.customerName}) : "${params.text.slice(0, 80)}"`,
      });
      return { handled: true, sentiment: 'NEGATIVE' };
    }

    // Réponse neutre/ambiguë : on remercie sans forcer le lien public
    await prisma.reviewRequest.update({
      where: { id: pendingFeedback.id },
      data: { feedbackText: params.text, satisfactionScore: analysis.score },
    });
    return { handled: false };
  }

  public async trackClickAndResolveTarget(shortCode: string): Promise<string | null> {
    const req = await prisma.reviewRequest.findUnique({ where: { shortCode } });
    if (!req || !req.targetUrl) return null;

    const updated = await prisma.reviewRequest.update({
      where: { id: req.id },
      data: {
        clickCount: { increment: 1 },
        clickedAt: req.clickedAt || new Date(),
        status: req.status === 'LINK_SENT' || req.status === 'AWAITING_FEEDBACK' ? 'CLICKED' : req.status,
      },
    });
    emitReviewUpdated(updated);
    return req.targetUrl;
  }

  public async listRequests(params: { status?: string; platform?: string; search?: string; page?: number; limit?: number }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 25));
    const where: any = {};

    if (params.status && params.status !== 'all') where.status = params.status;
    if (params.platform && params.platform !== 'all') where.platform = params.platform;
    if (params.search) {
      const q = params.search.trim();
      where.OR = [
        { customerName: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { feedbackText: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [total, items] = await Promise.all([
      prisma.reviewRequest.count({ where }),
      prisma.reviewRequest.findMany({
        where,
        include: { campaign: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  public async listCampaigns() {
    const campaigns = await prisma.reviewCampaign.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    const enriched = await Promise.all(
      campaigns.map(async (c) => {
        const [sentCount, linkSentCount, clickedCount, negativeCount] = await Promise.all([
          prisma.reviewRequest.count({ where: { campaignId: c.id, sentAt: { not: null } } }),
          prisma.reviewRequest.count({ where: { campaignId: c.id, status: { in: ['LINK_SENT', 'CLICKED'] } } }),
          prisma.reviewRequest.count({ where: { campaignId: c.id, status: 'CLICKED' } }),
          prisma.reviewRequest.count({ where: { campaignId: c.id, status: 'NEGATIVE_ALERT' } }),
        ]);
        return { ...c, sentCount, linkSentCount, clickedCount, negativeCount };
      })
    );
    return enriched;
  }

  public async getStats() {
    const [totalSent, awaitingFeedback, linkSent, clicked, negativeAlerts, pendingQueue] = await Promise.all([
      prisma.reviewRequest.count({ where: { sentAt: { not: null } } }),
      prisma.reviewRequest.count({ where: { status: 'AWAITING_FEEDBACK' } }),
      prisma.reviewRequest.count({ where: { status: 'LINK_SENT' } }),
      prisma.reviewRequest.count({ where: { status: 'CLICKED' } }),
      prisma.reviewRequest.count({ where: { status: 'NEGATIVE_ALERT' } }),
      prisma.reviewRequest.count({ where: { status: 'PENDING' } }),
    ]);

    const totalLinksDelivered = linkSent + clicked;
    const clickRatePercent = totalLinksDelivered > 0 ? Math.round((clicked / totalLinksDelivered) * 100) : 0;

    return {
      totalSent,
      awaitingFeedback,
      linkSent: totalLinksDelivered,
      clicked,
      clickRatePercent,
      negativeAlerts,
      pendingQueue,
    };
  }
}

export const reviewsService = new ReviewsService();
