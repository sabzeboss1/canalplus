import ExcelJS from 'exceljs';
import { prisma } from '../../plugins/prisma.js';
import { closingService } from './closing.service.js';

export interface MonthlyReportParams {
  month?: string; // Format "YYYY-MM" (ex: "2026-11")
  from?: string;
  to?: string;
  closerId?: string;
}

const OUTCOME_LABELS: Record<string, string> = {
  ANSWERED_INTERESTED: 'Répondu — Intéressé',
  ANSWERED_CALLBACK: 'Répondu — À rappeler',
  ANSWERED_OBJECTION: 'Répondu — Objection / Hésitation',
  NO_ANSWER: 'Pas de réponse / Messagerie',
  UNREACHABLE: 'Numéro injoignable',
  CLOSED_WON: 'Accord de paiement confirmé',
  CLOSED_LOST: 'Refus / Abandon',
};

const CHANNEL_LABELS: Record<string, string> = {
  CALL_OUTBOUND: 'Appel téléphonique sortant',
  WHATSAPP_CALL: 'Appel WhatsApp',
  CALL_INBOUND: 'Appel entrant client',
  MEETING: 'Rendez-vous / Visio',
  NOTE: 'Note de suivi',
};

export class ReportingService {
  private resolvePeriod(params: MonthlyReportParams) {
    const now = new Date();
    let start: Date;
    let end: Date;
    let monthKey: string;

    if (params.from && params.to) {
      start = new Date(params.from);
      end = new Date(params.to);
      if (/^\d{4}-\d{2}-\d{2}$/.test(params.to)) {
        end.setHours(23, 59, 59, 999);
      }
      monthKey = params.from.slice(0, 7);
    } else if (params.month && /^\d{4}-\d{2}$/.test(params.month)) {
      const [y, m] = params.month.split('-').map(Number);
      start = new Date(y, m - 1, 1, 0, 0, 0, 0);
      end = new Date(y, m, 0, 23, 59, 59, 999);
      monthKey = params.month;
    } else {
      start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }

    // Période précédente de même durée (mois précédent) pour calcul d'évolution
    const prevStart = new Date(start.getFullYear(), start.getMonth() - 1, 1, 0, 0, 0, 0);
    const prevEnd = new Date(start.getFullYear(), start.getMonth(), 0, 23, 59, 59, 999);

    const label = start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    const prevLabel = prevStart.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

    return { start, end, prevStart, prevEnd, monthKey, label, prevLabel };
  }

  private computeGrowthPct(current: number, previous: number): number | null {
    if (previous <= 0) return current > 0 ? 100 : 0;
    return Number((((current - previous) / previous) * 100).toFixed(1));
  }

  public async getMonthlyReport(params: MonthlyReportParams) {
    const period = this.resolvePeriod(params);
    const config = await closingService.getClosingConfig();

    const leadFilterBase: any = params.closerId ? { assignedAgentId: params.closerId } : {};

    const [
      closers,
      periodLeads,
      prevPeriodLeads,
      allPortfolioLeads,
      periodCalls,
      prevPeriodCallsCount,
      periodTasks,
      periodFollowUpsSent,
      periodOutboundMessages,
    ] = await Promise.all([
      prisma.user.findMany({
        where: params.closerId ? { id: params.closerId } : { role: 'agent' },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          customCommissionRate: true,
          specialtyOffers: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      // Prospects créés ou convertis sur la période
      prisma.lead.findMany({
        where: {
          ...leadFilterBase,
          OR: [
            { createdAt: { gte: period.start, lte: period.end } },
            { convertedAt: { gte: period.start, lte: period.end } },
            { updatedAt: { gte: period.start, lte: period.end } },
          ],
        },
        include: {
          assignedAgent: { select: { id: true, name: true, email: true, customCommissionRate: true } },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      // Période précédente
      prisma.lead.findMany({
        where: {
          ...leadFilterBase,
          OR: [
            { createdAt: { gte: period.prevStart, lte: period.prevEnd } },
            { convertedAt: { gte: period.prevStart, lte: period.prevEnd } },
          ],
        },
        select: {
          id: true,
          createdAt: true,
          convertedAt: true,
          isClient: true,
          conversationStage: true,
          leadStatus: true,
          estimatedAmount: true,
          closedAmount: true,
          commissionAmount: true,
        },
      }),
      // Portefeuille global actif (pour les conversions cumulées)
      prisma.lead.findMany({
        where: leadFilterBase,
        select: {
          id: true,
          assignedAgentId: true,
          isClient: true,
          conversationStage: true,
          leadStatus: true,
          qualificationScore: true,
          estimatedAmount: true,
          closedAmount: true,
          commissionRate: true,
          commissionAmount: true,
          recommendedOffer: true,
          createdAt: true,
          convertedAt: true,
          callsCount: true,
        },
      }),
      // Appels et communications de la période
      prisma.callLog.findMany({
        where: {
          createdAt: { gte: period.start, lte: period.end },
          ...(params.closerId ? { closerId: params.closerId } : {}),
        },
        include: {
          closer: { select: { id: true, name: true, email: true } },
          lead: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              phone: true,
              realPhone: true,
              recommendedOffer: true,
              qualificationScore: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.callLog.count({
        where: {
          createdAt: { gte: period.prevStart, lte: period.prevEnd },
          ...(params.closerId ? { closerId: params.closerId } : {}),
        },
      }),
      // Tâches To-Do List de la période
      prisma.closerTask.findMany({
        where: {
          ...(params.closerId ? { closerId: params.closerId } : {}),
          OR: [
            { dueAt: { gte: period.start, lte: period.end } },
            { createdAt: { gte: period.start, lte: period.end } },
          ],
        },
        select: {
          id: true,
          closerId: true,
          status: true,
          dueAt: true,
          completedAt: true,
          type: true,
          priority: true,
        },
      }),
      prisma.followUp.count({
        where: {
          status: 'sent',
          sentAt: { gte: period.start, lte: period.end },
          ...(params.closerId ? { lead: { assignedAgentId: params.closerId } } : {}),
        },
      }),
      prisma.message.count({
        where: {
          direction: 'outbound',
          createdAt: { gte: period.start, lte: period.end },
          ...(params.closerId ? { lead: { assignedAgentId: params.closerId } } : {}),
        },
      }),
    ]);

    const isLeadClient = (l: any) =>
      Boolean(l.isClient || l.conversationStage === 'CUSTOMER' || l.leadStatus === 'Client converti');

    const newProspectsThisMonth = periodLeads.filter(
      (l) => new Date(l.createdAt) >= period.start && new Date(l.createdAt) <= period.end
    );
    const convertedThisMonth = periodLeads.filter((l) => {
      if (!isLeadClient(l)) return false;
      const convDate = l.convertedAt ? new Date(l.convertedAt) : new Date(l.updatedAt);
      return convDate >= period.start && convDate <= period.end;
    });

    const prevNewProspects = prevPeriodLeads.filter(
      (l) => new Date(l.createdAt) >= period.prevStart && new Date(l.createdAt) <= period.prevEnd
    );
    const prevConverted = prevPeriodLeads.filter((l) => {
      if (!isLeadClient(l)) return false;
      const convDate = l.convertedAt ? new Date(l.convertedAt) : new Date(l.createdAt);
      return convDate >= period.prevStart && convDate <= period.prevEnd;
    });

    const activeLeadsCount = periodLeads.length;
    const hotAndQualifiedCount = periodLeads.filter((l) => (l.qualificationScore || 0) >= 61).length;
    const salesCount = convertedThisMonth.length;
    const denom = Math.max(newProspectsThisMonth.length, activeLeadsCount);
    const conversionRate = denom > 0 ? Number(((salesCount / denom) * 100).toFixed(1)) : 0;

    const estimatedRevenueFcfa = periodLeads.reduce((s, l) => s + (l.estimatedAmount || 0), 0);
    const realizedRevenueFcfa = convertedThisMonth.reduce(
      (s, l) => s + (l.closedAmount ?? l.estimatedAmount ?? 0),
      0
    );
    const prevRealizedRevenueFcfa = prevConverted.reduce(
      (s, l) => s + (l.closedAmount ?? l.estimatedAmount ?? 0),
      0
    );

    const totalCommissionFcfa = convertedThisMonth.reduce((s, l) => {
      if (typeof l.commissionAmount === 'number') return s + l.commissionAmount;
      const amt = l.closedAmount ?? l.estimatedAmount ?? 0;
      const rate =
        l.commissionRate ??
        l.assignedAgent?.customCommissionRate ??
        config.defaultCommissionRate;
      return s + Math.round(amt * (rate / 100));
    }, 0);

    const averageDealFcfa = salesCount > 0 ? Math.round(realizedRevenueFcfa / salesCount) : 0;

    // Statistiques d'appels et communications
    const totalCalls = periodCalls.length;
    const answeredOutcomes = ['ANSWERED_INTERESTED', 'ANSWERED_CALLBACK', 'ANSWERED_OBJECTION', 'CLOSED_WON', 'CLOSED_LOST'];
    const answeredCalls = periodCalls.filter((c) => answeredOutcomes.includes(c.outcome)).length;
    const pickupRatePct = totalCalls > 0 ? Number(((answeredCalls / totalCalls) * 100).toFixed(1)) : 0;

    const byOutcomeMap: Record<string, number> = {};
    const byChannelMap: Record<string, number> = {};
    for (const c of periodCalls) {
      byOutcomeMap[c.outcome] = (byOutcomeMap[c.outcome] || 0) + 1;
      byChannelMap[c.channel] = (byChannelMap[c.channel] || 0) + 1;
    }

    const byOutcome = Object.entries(OUTCOME_LABELS).map(([key, label]) => ({
      key,
      label,
      count: byOutcomeMap[key] || 0,
    }));

    const byChannel = Object.entries(CHANNEL_LABELS).map(([key, label]) => ({
      key,
      label,
      count: byChannelMap[key] || 0,
    }));

    // Statistiques To-Do List
    const now = new Date();
    const totalTasks = periodTasks.length;
    const completedTasks = periodTasks.filter((t) => t.status === 'DONE').length;
    const overdueTasks = periodTasks.filter((t) => t.status === 'TODO' && new Date(t.dueAt) < now).length;
    const pendingTasks = periodTasks.filter((t) => t.status === 'TODO').length;
    const completionRatePct = totalTasks > 0 ? Number(((completedTasks / totalTasks) * 100).toFixed(1)) : 0;

    // Répartition par Offre sur la période
    const offerAgg: Record<
      string,
      { offer: string; prospectsCount: number; salesCount: number; estimatedFcfa: number; realizedFcfa: number }
    > = {};
    for (const l of periodLeads) {
      const offerName = l.recommendedOffer || 'En découverte / Non définie';
      if (!offerAgg[offerName]) {
        offerAgg[offerName] = {
          offer: offerName,
          prospectsCount: 0,
          salesCount: 0,
          estimatedFcfa: 0,
          realizedFcfa: 0,
        };
      }
      offerAgg[offerName].prospectsCount++;
      offerAgg[offerName].estimatedFcfa += l.estimatedAmount || 0;
      if (isLeadClient(l)) {
        offerAgg[offerName].salesCount++;
        offerAgg[offerName].realizedFcfa += l.closedAmount ?? l.estimatedAmount ?? 0;
      }
    }
    const byOffer = Object.values(offerAgg)
      .map((o) => ({
        ...o,
        conversionRate: o.prospectsCount > 0 ? Number(((o.salesCount / o.prospectsCount) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.realizedFcfa - a.realizedFcfa || b.prospectsCount - a.prospectsCount);

    // Bilan Mensuel par Closer
    const byCloser = closers.map((c) => {
      const cLeads = periodLeads.filter((l) => l.assignedAgentId === c.id);
      const cConverted = convertedThisMonth.filter((l) => l.assignedAgentId === c.id);
      const cCalls = periodCalls.filter((call) => call.closerId === c.id);
      const cAnswered = cCalls.filter((call) => answeredOutcomes.includes(call.outcome)).length;
      const cTasks = periodTasks.filter((t) => t.closerId === c.id);
      const cTasksDone = cTasks.filter((t) => t.status === 'DONE').length;
      const cTasksOverdue = cTasks.filter((t) => t.status === 'TODO' && new Date(t.dueAt) < now).length;
      const rate = c.customCommissionRate ?? config.defaultCommissionRate;

      const cEstimated = cLeads.reduce((s, l) => s + (l.estimatedAmount || 0), 0);
      const cRealized = cConverted.reduce((s, l) => s + (l.closedAmount ?? l.estimatedAmount ?? 0), 0);
      const cCommission = cConverted.reduce((s, l) => {
        if (typeof l.commissionAmount === 'number') return s + l.commissionAmount;
        const amt = l.closedAmount ?? l.estimatedAmount ?? 0;
        return s + Math.round(amt * (rate / 100));
      }, 0);

      const cConversionRate = cLeads.length > 0 ? Number(((cConverted.length / cLeads.length) * 100).toFixed(1)) : 0;

      return {
        closer: {
          id: c.id,
          name: c.name,
          email: c.email,
          isActive: c.isActive,
          commissionRate: rate,
        },
        prospectsAssigned: cLeads.length,
        totalPortfolio: allPortfolioLeads.filter((l) => l.assignedAgentId === c.id).length,
        callsCount: cCalls.length,
        answeredCalls: cAnswered,
        pickupRatePct: cCalls.length > 0 ? Number(((cAnswered / cCalls.length) * 100).toFixed(1)) : 0,
        tasksCompleted: cTasksDone,
        tasksOverdue: cTasksOverdue,
        salesCount: cConverted.length,
        conversionRate: cConversionRate,
        estimatedRevenueFcfa: cEstimated,
        realizedRevenueFcfa: cRealized,
        commissionEarnedFcfa: cCommission,
      };
    });

    return {
      period: {
        month: period.monthKey,
        label: period.label,
        prevLabel: period.prevLabel,
        from: period.start.toISOString(),
        to: period.end.toISOString(),
      },
      kpis: {
        prospectsActive: activeLeadsCount,
        newProspectsCount: newProspectsThisMonth.length,
        prevNewProspectsCount: prevNewProspects.length,
        prospectsGrowthPct: this.computeGrowthPct(newProspectsThisMonth.length, prevNewProspects.length),
        hotAndQualifiedCount,
        salesCount,
        prevSalesCount: prevConverted.length,
        salesGrowthPct: this.computeGrowthPct(salesCount, prevConverted.length),
        conversionRate,
        estimatedRevenueFcfa,
        realizedRevenueFcfa,
        prevRealizedRevenueFcfa,
        revenueGrowthPct: this.computeGrowthPct(realizedRevenueFcfa, prevRealizedRevenueFcfa),
        totalCommissionFcfa,
        averageDealFcfa,
        defaultCommissionRate: config.defaultCommissionRate,
      },
      communicationStats: {
        totalCalls,
        prevTotalCalls: prevPeriodCallsCount,
        callsGrowthPct: this.computeGrowthPct(totalCalls, prevPeriodCallsCount),
        answeredCalls,
        pickupRatePct,
        followUpsSent: periodFollowUpsSent,
        outboundMessagesCount: periodOutboundMessages,
        byOutcome,
        byChannel,
      },
      todoStats: {
        totalTasks,
        completedTasks,
        overdueTasks,
        pendingTasks,
        completionRatePct,
      },
      byOffer,
      byCloser,
      recentCalls: periodCalls.slice(0, 40),
      convertedSales: convertedThisMonth.map((l) => ({
        id: l.id,
        name: [l.firstName, l.lastName].filter(Boolean).join(' ') || l.realPhone || l.phone,
        phone: l.realPhone || l.phone,
        company: l.company,
        offer: l.recommendedOffer || 'Séjour ICT',
        estimatedAmount: l.estimatedAmount || 0,
        closedAmount: l.closedAmount ?? l.estimatedAmount ?? 0,
        commissionRate: l.commissionRate ?? l.assignedAgent?.customCommissionRate ?? config.defaultCommissionRate,
        commissionAmount:
          l.commissionAmount ??
          Math.round(
            (l.closedAmount ?? l.estimatedAmount ?? 0) *
              ((l.commissionRate ?? l.assignedAgent?.customCommissionRate ?? config.defaultCommissionRate) / 100)
          ),
        paymentReference: l.paymentReference,
        closerName: l.assignedAgent?.name || 'Direct / Admin',
        convertedAt: l.convertedAt || l.updatedAt,
      })),
    };
  }

  /**
   * Génère un classeur Excel (.xlsx) complet du Bilan Mensuel (4 feuilles : Synthèse, Closers, Appels, Ventes).
   */
  public async buildMonthlyReportXlsx(report: Awaited<ReturnType<ReportingService['getMonthlyReport']>>): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'ICT WhatsApp AI — Reporting Commercial';
    wb.created = new Date();

    // 1. Feuille Synthèse Mensuelle
    const wsSummary = wb.addWorksheet('1. Synthèse Mensuelle');
    wsSummary.columns = [{ width: 42 }, { width: 22 }, { width: 24 }, { width: 22 }];

    const titleRow = wsSummary.addRow([`BILAN MENSUEL COMMERCIAL — ${report.period.label.toUpperCase()}`]);
    titleRow.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
    titleRow.height = 28;

    wsSummary.addRow(['Généré le', new Date().toLocaleString('fr-FR')]);
    wsSummary.addRow([]);

    const sec1 = wsSummary.addRow(['INDICATEURS VENTES & CHIFFRE D’AFFAIRES', 'Mois sélectionné', 'Mois précédent', 'Évolution']);
    sec1.font = { bold: true };
    wsSummary.addRow(['Nouveaux prospects reçus', report.kpis.newProspectsCount, report.kpis.prevNewProspectsCount, `${report.kpis.prospectsGrowthPct ?? 0}%`]);
    wsSummary.addRow(['Prospects actifs traités', report.kpis.prospectsActive, '', '']);
    wsSummary.addRow(['Ventes conclues (Clients convertis)', report.kpis.salesCount, report.kpis.prevSalesCount, `${report.kpis.salesGrowthPct ?? 0}%`]);
    wsSummary.addRow(['Taux de conversion (%)', `${report.kpis.conversionRate}%`, '', '']);
    wsSummary.addRow(['Pipeline estimé (FCFA)', report.kpis.estimatedRevenueFcfa, '', '']);
    wsSummary.addRow(['Chiffre d’Affaires Réalisé Encaissé (FCFA)', report.kpis.realizedRevenueFcfa, report.kpis.prevRealizedRevenueFcfa, `${report.kpis.revenueGrowthPct ?? 0}%`]);
    wsSummary.addRow(['Panier moyen par vente (FCFA)', report.kpis.averageDealFcfa, '', '']);
    wsSummary.addRow(['Total Commissions Closers acquises (FCFA)', report.kpis.totalCommissionFcfa, '', '']);
    wsSummary.addRow([]);

    const sec2 = wsSummary.addRow(['SUIVI DES APPELS & COMMUNICATIONS', 'Volume', 'Détail', '']);
    sec2.font = { bold: true };
    wsSummary.addRow(['Total appels & communications enregistrés', report.communicationStats.totalCalls, `Mois préc. : ${report.communicationStats.prevTotalCalls}`, '']);
    wsSummary.addRow(['Appels décrochés / répondus', report.communicationStats.answeredCalls, `Taux décroché : ${report.communicationStats.pickupRatePct}%`, '']);
    wsSummary.addRow(['Relances WhatsApp envoyées', report.communicationStats.followUpsSent, '', '']);
    wsSummary.addRow(['Tâches To-Do List accomplies', `${report.todoStats.completedTasks} / ${report.todoStats.totalTasks}`, `Taux : ${report.todoStats.completionRatePct}%`, '']);
    wsSummary.addRow([]);

    const sec3 = wsSummary.addRow(['PERFORMANCE PAR OFFRE / DESTINATION', 'Prospects', 'Ventes (Clients)', 'CA Encaissé (FCFA)']);
    sec3.font = { bold: true };
    for (const o of report.byOffer) {
      wsSummary.addRow([o.offer, o.prospectsCount, o.salesCount, o.realizedFcfa]);
    }

    // 2. Feuille Bilan par Closer
    const wsClosers = wb.addWorksheet('2. Bilan par Closer');
    wsClosers.columns = [
      { header: 'Closer', key: 'name', width: 24 },
      { header: 'Email', key: 'email', width: 26 },
      { header: 'Prospects traités', key: 'prospectsAssigned', width: 16 },
      { header: 'Appels passés', key: 'callsCount', width: 15 },
      { header: 'Appels répondus', key: 'answeredCalls', width: 16 },
      { header: 'Taux décroché (%)', key: 'pickupRatePct', width: 16 },
      { header: 'Tâches terminées', key: 'tasksCompleted', width: 16 },
      { header: 'Tâches en retard', key: 'tasksOverdue', width: 16 },
      { header: 'Ventes conclues', key: 'salesCount', width: 16 },
      { header: 'Taux conversion (%)', key: 'conversionRate', width: 18 },
      { header: 'CA Estimé (FCFA)', key: 'estimatedRevenueFcfa', width: 20 },
      { header: 'CA Réalisé Encaissé (FCFA)', key: 'realizedRevenueFcfa', width: 24 },
      { header: 'Taux Commission (%)', key: 'commissionRate', width: 18 },
      { header: 'Commission Acquise (FCFA)', key: 'commissionEarnedFcfa', width: 24 },
    ];
    wsClosers.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    wsClosers.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };

    for (const c of report.byCloser) {
      wsClosers.addRow({
        name: c.closer.name,
        email: c.closer.email,
        prospectsAssigned: c.prospectsAssigned,
        callsCount: c.callsCount,
        answeredCalls: c.answeredCalls,
        pickupRatePct: c.pickupRatePct,
        tasksCompleted: c.tasksCompleted,
        tasksOverdue: c.tasksOverdue,
        salesCount: c.salesCount,
        conversionRate: c.conversionRate,
        estimatedRevenueFcfa: c.estimatedRevenueFcfa,
        realizedRevenueFcfa: c.realizedRevenueFcfa,
        commissionRate: c.closer.commissionRate,
        commissionEarnedFcfa: c.commissionEarnedFcfa,
      });
    }

    // 3. Feuille Journal des Appels
    const wsCalls = wb.addWorksheet('3. Journal des Appels');
    wsCalls.columns = [
      { header: 'Date & Heure', key: 'date', width: 20 },
      { header: 'Closer', key: 'closer', width: 22 },
      { header: 'Prospect', key: 'prospect', width: 24 },
      { header: 'Téléphone', key: 'phone', width: 18 },
      { header: 'Offre', key: 'offer', width: 28 },
      { header: 'Canal', key: 'channel', width: 24 },
      { header: 'Résultat', key: 'outcome', width: 28 },
      { header: 'Compte-rendu', key: 'summary', width: 45 },
      { header: 'Prochain Rappel', key: 'nextCallback', width: 20 },
    ];
    wsCalls.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    wsCalls.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };

    for (const call of report.recentCalls) {
      const pName =
        [call.lead?.firstName, call.lead?.lastName].filter(Boolean).join(' ') ||
        call.lead?.realPhone ||
        call.lead?.phone ||
        'Prospect';
      wsCalls.addRow({
        date: new Date(call.createdAt).toLocaleString('fr-FR'),
        closer: call.closer?.name || 'Closer',
        prospect: pName,
        phone: call.lead?.realPhone || call.lead?.phone || '',
        offer: call.lead?.recommendedOffer || '',
        channel: CHANNEL_LABELS[call.channel] || call.channel,
        outcome: OUTCOME_LABELS[call.outcome] || call.outcome,
        summary: call.summary,
        nextCallback: call.nextCallbackAt ? new Date(call.nextCallbackAt).toLocaleString('fr-FR') : '',
      });
    }

    // 4. Feuille Ventes & Commissions du mois
    const wsSales = wb.addWorksheet('4. Ventes & Commissions');
    wsSales.columns = [
      { header: 'Date Conversion', key: 'date', width: 20 },
      { header: 'Client', key: 'name', width: 24 },
      { header: 'Téléphone', key: 'phone', width: 18 },
      { header: 'Offre vendue', key: 'offer', width: 30 },
      { header: 'Closer responsable', key: 'closerName', width: 22 },
      { header: 'Montant estimé init. (FCFA)', key: 'estimatedAmount', width: 22 },
      { header: 'Montant encaissé réel (FCFA)', key: 'closedAmount', width: 24 },
      { header: 'Taux commission (%)', key: 'commissionRate', width: 18 },
      { header: 'Commission closer (FCFA)', key: 'commissionAmount', width: 22 },
      { header: 'Référence paiement', key: 'paymentReference', width: 24 },
    ];
    wsSales.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    wsSales.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };

    for (const sale of report.convertedSales) {
      wsSales.addRow({
        date: new Date(sale.convertedAt).toLocaleString('fr-FR'),
        name: sale.name,
        phone: sale.phone,
        offer: sale.offer,
        closerName: sale.closerName,
        estimatedAmount: sale.estimatedAmount,
        closedAmount: sale.closedAmount,
        commissionRate: sale.commissionRate,
        commissionAmount: sale.commissionAmount,
        paymentReference: sale.paymentReference || '',
      });
    }

    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf as ArrayBuffer);
  }
}

export const reportingService = new ReportingService();
