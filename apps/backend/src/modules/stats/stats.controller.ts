import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { authenticate } from '../../plugins/auth.js';
import { prisma } from '../../plugins/prisma.js';
import { closingService } from '../leads/closing.service.js';
import { reportingService } from '../leads/reporting.service.js';

export async function statsRoutes(fastify: FastifyInstance) {
  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook('preHandler', authenticate);

    // ═══════════════════════════════════════════════════════════════════════
    // SYSTÈME DE REPORTING & BILAN MENSUEL (+ EXPORT EXCEL MULTI-FEUILLES)
    // ═══════════════════════════════════════════════════════════════════════

    protectedRoutes.get('/api/reports/monthly', async (request: FastifyRequest, reply: FastifyReply) => {
      const query = (request.query as { month?: string; from?: string; to?: string; closerId?: string }) || {};
      const isCloser = request.user?.role !== 'admin';
      const targetCloserId = isCloser ? request.user?.userId : query.closerId || undefined;
      const report = await reportingService.getMonthlyReport({
        month: query.month,
        from: query.from,
        to: query.to,
        closerId: targetCloserId,
      });
      return reply.send(report);
    });

    protectedRoutes.get('/api/reports/monthly/export', async (request: FastifyRequest, reply: FastifyReply) => {
      const query = (request.query as { month?: string; from?: string; to?: string; closerId?: string }) || {};
      const isCloser = request.user?.role !== 'admin';
      const targetCloserId = isCloser ? request.user?.userId : query.closerId || undefined;
      const report = await reportingService.getMonthlyReport({
        month: query.month,
        from: query.from,
        to: query.to,
        closerId: targetCloserId,
      });
      const buf = await reportingService.buildMonthlyReportXlsx(report);
      const tag = report.period.month || new Date().toISOString().slice(0, 7);
      reply
        .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('Content-Disposition', `attachment; filename="Bilan_Mensuel_ICT_${tag}.xlsx"`);
      return reply.send(buf);
    });

    // Tableau de bord en temps réel des performances Closers (KPIs globaux + par closer)
    protectedRoutes.get('/api/stats/closers', async (request: FastifyRequest, reply: FastifyReply) => {
      const query = (request.query as { closerId?: string }) || {};
      const isCloser = request.user?.role !== 'admin';
      const closerId = isCloser ? request.user?.userId : query.closerId || undefined;
      const perf = await closingService.getClosersPerformance({ closerId });
      return reply.send(perf);
    });

    // Métriques globales du Dashboard (filtrées sur le portefeuille du closer s'il n'est pas admin)
    protectedRoutes.get('/api/stats/overview', async (request: FastifyRequest, reply: FastifyReply) => {
      const query = (request.query as { closerId?: string }) || {};
      const isCloser = request.user?.role !== 'admin';
      const targetCloserId = isCloser ? request.user?.userId : query.closerId || undefined;
      const baseWhere: any = targetCloserId ? { assignedAgentId: targetCloserId } : {};

      const [
        totalLeads,
        coldLeads,
        warmLeads,
        qualifiedLeads,
        hotLeads,
        convertedClientsCount,
        totalMessages,
        todayMessages,
        hotAlerts,
        closingPerf,
      ] = await Promise.all([
        prisma.lead.count({ where: baseWhere }),
        prisma.lead.count({ where: { ...baseWhere, leadStatus: 'Prospect froid' } }),
        prisma.lead.count({ where: { ...baseWhere, leadStatus: 'Prospect tiede' } }),
        prisma.lead.count({ where: { ...baseWhere, leadStatus: 'Prospect qualifie' } }),
        prisma.lead.count({ where: { ...baseWhere, leadStatus: 'Opportunite chaude' } }),
        prisma.lead.count({
          where: {
            ...baseWhere,
            OR: [
              { isClient: true },
              { conversationStage: 'CUSTOMER' },
              { leadStatus: 'Client converti' },
            ],
          },
        }),
        prisma.message.count(targetCloserId ? { where: { lead: { assignedAgentId: targetCloserId } } } : undefined),
        prisma.message.count({
          where: {
            ...(targetCloserId ? { lead: { assignedAgentId: targetCloserId } } : {}),
            createdAt: {
              gte: new Date(new Date().setHours(0, 0, 0, 0)),
            },
          },
        }),
        prisma.lead.findMany({
          where: {
            ...baseWhere,
            OR: [
              { leadStatus: 'Opportunite chaude' },
              { isB2B: true },
              { isVip: true },
            ],
          },
          take: 5,
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            phone: true,
            firstName: true,
            lastName: true,
            company: true,
            leadStatus: true,
            qualificationScore: true,
            nextStep: true,
            customerType: true,
            recommendedOffer: true,
            quotedPrice: true,
            estimatedAmount: true,
            closedAmount: true,
            isClient: true,
            participantsCount: true,
            preferredDate: true,
            isB2B: true,
            isVip: true,
            updatedAt: true,
          },
        }),
        closingService.getClosersPerformance({ closerId: targetCloserId }),
      ]);

      // Pipeline estimé, répartition par offre, tâches du jour et activité d'appels pour le Cockpit Closer
      const startOfToday = new Date(new Date().setHours(0, 0, 0, 0));
      const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1, 0, 0, 0, 0);

      const [
        pipelineAgg,
        byOfferRaw,
        pendingFollowUps,
        tasksOverview,
        callsTodayCount,
        callsMonthCount,
        leadsToCallNow,
      ] = await Promise.all([
        prisma.lead.aggregate({
          where: baseWhere,
          _sum: { estimatedAmount: true, closedAmount: true, commissionAmount: true, participantsCount: true },
        }),
        prisma.lead.groupBy({
          by: ['recommendedOffer'],
          where: { ...baseWhere, recommendedOffer: { not: null } },
          _count: { _all: true },
          _sum: { estimatedAmount: true, closedAmount: true, participantsCount: true },
        }),
        prisma.followUp
          .count({
            where: {
              status: 'pending',
              ...(targetCloserId ? { lead: { assignedAgentId: targetCloserId } } : {}),
            },
          })
          .catch(() => 0),
        closingService.listTasks({
          closerId: targetCloserId,
          filter: 'today',
        }),
        prisma.callLog
          .count({
            where: {
              createdAt: { gte: startOfToday },
              ...(targetCloserId ? { closerId: targetCloserId } : {}),
            },
          })
          .catch(() => 0),
        prisma.callLog
          .count({
            where: {
              createdAt: { gte: startOfMonth },
              ...(targetCloserId ? { closerId: targetCloserId } : {}),
            },
          })
          .catch(() => 0),
        prisma.lead.findMany({
          where: {
            ...baseWhere,
            isClient: false,
            OR: [
              { qualificationScore: { gte: 40 } },
              { callsCount: 0, recommendedOffer: { not: null } },
            ],
          },
          orderBy: [{ qualificationScore: 'desc' }, { updatedAt: 'desc' }],
          take: 6,
          select: {
            id: true,
            phone: true,
            realPhone: true,
            firstName: true,
            lastName: true,
            company: true,
            leadStatus: true,
            qualificationScore: true,
            recommendedOffer: true,
            quotedPrice: true,
            estimatedAmount: true,
            participantsCount: true,
            preferredDate: true,
            callsCount: true,
            lastCallAt: true,
            lastCallOutcome: true,
            updatedAt: true,
          },
        }),
      ]);

      const byOffer = byOfferRaw
        .map((r) => ({
          offer: r.recommendedOffer || 'Non défini',
          count: r._count._all,
          amount: r._sum.estimatedAmount || 0,
          closedAmount: r._sum.closedAmount || 0,
          participants: r._sum.participantsCount || 0,
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);

      const conversionRate = totalLeads > 0 ? ((convertedClientsCount / totalLeads) * 100).toFixed(1) : '0.0';

      return reply.send({
        totalLeads,
        convertedClientsCount,
        byStatus: {
          cold: coldLeads,
          warm: warmLeads,
          qualified: qualifiedLeads,
          hot: hotLeads,
          converted: convertedClientsCount,
        },
        totalMessages,
        todayMessages,
        conversionRate: parseFloat(conversionRate),
        recentAlerts: hotAlerts,
        estimatedPipelineFcfa: pipelineAgg._sum.estimatedAmount || 0,
        realizedRevenueFcfa: closingPerf.summary.realizedRevenueFcfa || 0,
        totalCommissionFcfa: closingPerf.summary.totalCommissionFcfa || 0,
        defaultCommissionRate: closingPerf.config.defaultCommissionRate,
        totalParticipants: pipelineAgg._sum.participantsCount || 0,
        pendingFollowUps,
        byOffer,
        closingPerformance: closingPerf,
        closerCockpit: {
          callsTodayCount,
          callsMonthCount,
          todoCounts: tasksOverview.counts,
          urgentTasks: tasksOverview.tasks.slice(0, 8),
          leadsToCallNow,
        },
      });
    });

    // Données de l'entonnoir (Funnel)
    protectedRoutes.get('/api/stats/funnel', async (request: FastifyRequest, reply: FastifyReply) => {
      const query = (request.query as { closerId?: string }) || {};
      const isCloser = request.user?.role !== 'admin';
      const targetCloserId = isCloser ? request.user?.userId : query.closerId || undefined;
      const baseWhere: any = targetCloserId ? { assignedAgentId: targetCloserId } : {};

      const stages = [
        'NEW_CONTACT',
        'DISCOVERY',
        'QUALIFICATION',
        'RECOMMENDATION',
        'OBJECTION_HANDLING',
        'CONVERSION',
        'CUSTOMER',
      ];

      const stageLabels: Record<string, string> = {
        NEW_CONTACT: 'Nouveau contact',
        DISCOVERY: 'Découverte',
        QUALIFICATION: 'Qualification',
        RECOMMENDATION: 'Recommandation',
        OBJECTION_HANDLING: 'Traitement objections',
        CONVERSION: 'Conversion',
        CUSTOMER: 'Client converti',
      };

      const counts = await Promise.all(
        stages.map(async (stage) => {
          const count = await prisma.lead.count({ where: { ...baseWhere, conversationStage: stage } });
          return {
            stage,
            label: stageLabels[stage] || stage,
            count,
          };
        })
      );

      return reply.send(counts);
    });
  });
}
