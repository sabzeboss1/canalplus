import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { authenticate, requireRole } from '../../plugins/auth.js';
import { leadsService } from './leads.service.js';
import { closingService } from './closing.service.js';
import { buildCsv, buildXlsx } from './leads.export.js';
import { prisma } from '../../plugins/prisma.js';
import { hubspotPipelineService } from '../hubspot/hubspot.pipeline.js';

export async function leadsRoutes(fastify: FastifyInstance) {
  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook('preHandler', authenticate);

    // Liste paginée et filtrable des leads (visibilité restreinte au portefeuille pour un closer)
    protectedRoutes.get('/api/leads', async (request: FastifyRequest, reply: FastifyReply) => {
      const query: any = request.query || {};
      const isCloser = request.user?.role !== 'admin';
      const assignedAgentId = isCloser
        ? request.user?.userId
        : query.assignedAgentId && query.assignedAgentId !== 'unassigned'
        ? query.assignedAgentId
        : undefined;
      const unassignedOnly = !isCloser && query.assignedAgentId === 'unassigned';

      const result = await leadsService.getLeads({
        status: query.status,
        stage: query.stage,
        search: query.search,
        assignedAgentId,
        unassignedOnly,
        clientStatus: query.clientStatus,
        offer: query.offer,
        from: query.from,
        to: query.to,
        followUp: query.followUp,
        sort: query.sort,
        order: query.order,
        page: query.page ? parseInt(query.page) : 1,
        limit: query.limit ? parseInt(query.limit) : 20,
      });
      return reply.send(result);
    });

    // Extraction connectée des leads (CSV compatible Excel FR ou classeur Excel .xlsx enrichi)
    protectedRoutes.get('/api/leads/export', async (request: FastifyRequest, reply: FastifyReply) => {
      const query: any = request.query || {};
      const format = String(query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
      const isCloser = request.user?.role !== 'admin';
      const assignedAgentId = isCloser
        ? request.user?.userId
        : query.assignedAgentId && query.assignedAgentId !== 'unassigned'
        ? query.assignedAgentId
        : undefined;
      const unassignedOnly = !isCloser && query.assignedAgentId === 'unassigned';

      const ids = query.ids
        ? String(query.ids)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        : undefined;

      const leads = await leadsService.getLeadsForExport({
        status: query.status,
        stage: query.stage,
        search: query.search,
        assignedAgentId,
        unassignedOnly,
        clientStatus: query.clientStatus,
        offer: query.offer,
        from: query.from,
        to: query.to,
        followUp: query.followUp,
        ids,
      });

      const dateTag = new Date().toISOString().slice(0, 10);
      await prisma.auditLog
        .create({
          data: {
            actorId: request.user?.userId || 'system',
            action: 'leads.exported',
            entityId: 'export',
            metadata: { format, count: leads.length },
          },
        })
        .catch(() => undefined);

      if (format === 'csv') {
        const buf = buildCsv(leads);
        reply
          .header('Content-Type', 'text/csv; charset=utf-8')
          .header('Content-Disposition', `attachment; filename="Leads_ICT_${dateTag}.csv"`);
        return reply.send(buf);
      }

      const filterDesc = [
        query.status && `Statut=${query.status}`,
        query.stage && `Étape=${query.stage}`,
        query.offer && `Offre=${query.offer}`,
        query.search && `Recherche="${query.search}"`,
        query.from && `Du ${query.from}`,
        query.to && `Au ${query.to}`,
        ids && `${ids.length} sélectionnés`,
      ]
        .filter(Boolean)
        .join(' • ');

      const buf = await buildXlsx(leads, {
        generatedBy: request.user?.name || request.user?.email,
        filters: filterDesc || 'Tous les prospects',
      });
      reply
        .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('Content-Disposition', `attachment; filename="Leads_ICT_${dateTag}.xlsx"`);
      return reply.send(buf);
    });

    // Détail d'un lead avec messages (visibilité strictement restreinte au portefeuille du closer)
    protectedRoutes.get('/api/leads/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const lead = await leadsService.getLeadById(request.params.id);
      if (!lead) {
        return reply.status(404).send({ error: 'Lead non trouvé' });
      }
      if (request.user?.role !== 'admin' && lead.assignedAgentId !== request.user?.userId) {
        return reply.status(403).send({ error: 'Accès refusé : ce prospect ne fait pas partie de votre portefeuille.' });
      }
      return reply.send(lead);
    });

    // Conversion officielle de « Prospect » à « Client » avec validation du montant réellement encaissé et calcul de commission
    protectedRoutes.post(
      '/api/leads/:id/convert-client',
      async (
        request: FastifyRequest<{
          Params: { id: string };
          Body: {
            closedAmount?: number | string | null;
            commissionRate?: number | string | null;
            assignedAgentId?: string | null;
            paymentReference?: string | null;
            closingNotes?: string | null;
            recommendedOffer?: string | null;
          };
        }>,
        reply: FastifyReply
      ) => {
        const lead = await prisma.lead.findUnique({ where: { id: request.params.id } });
        if (!lead) {
          return reply.status(404).send({ error: 'Prospect introuvable' });
        }
        if (request.user?.role !== 'admin' && lead.assignedAgentId !== request.user?.userId) {
          return reply.status(403).send({ error: 'Ce prospect ne fait pas partie de votre portefeuille.' });
        }

        const body = (request.body as any) || {};
        const parsedAmount =
          body.closedAmount !== undefined && body.closedAmount !== null && String(body.closedAmount).trim() !== ''
            ? Number(String(body.closedAmount).replace(/[^\d.-]/g, ''))
            : undefined;
        const parsedRate =
          request.user?.role === 'admin' &&
          body.commissionRate !== undefined &&
          body.commissionRate !== null &&
          String(body.commissionRate).trim() !== ''
            ? Number(body.commissionRate)
            : undefined;

        const converted = await closingService.convertLeadToClient({
          leadId: request.params.id,
          closedAmount: parsedAmount,
          commissionRate: parsedRate,
          assignedAgentId: request.user?.role === 'admin' ? body.assignedAgentId : undefined,
          paymentReference: body.paymentReference,
          closingNotes: body.closingNotes,
          recommendedOffer: body.recommendedOffer,
          actorId: request.user?.userId,
          actorRole: request.user?.role,
        });

        return reply.send(converted);
      }
    );

    // Annuler la conversion Client -> Prospect
    protectedRoutes.post(
      '/api/leads/:id/revert-prospect',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const lead = await prisma.lead.findUnique({ where: { id: request.params.id } });
        if (!lead) {
          return reply.status(404).send({ error: 'Prospect introuvable' });
        }
        if (request.user?.role !== 'admin' && lead.assignedAgentId && lead.assignedAgentId !== request.user?.userId) {
          return reply.status(403).send({ error: 'Action non autorisée sur ce portefeuille.' });
        }
        const reverted = await closingService.revertClientToProspect(request.params.id, request.user?.userId);
        return reply.send(reverted);
      }
    );

    // Attribution groupée de prospects à un closer (Admin uniquement)
    protectedRoutes.post(
      '/api/leads/bulk-assign',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { leadIds, assignedAgentId } = (request.body as any) || {};
        if (!Array.isArray(leadIds) || leadIds.length === 0) {
          return reply.status(400).send({ error: 'Veuillez sélectionner au moins un prospect.' });
        }
        const res = await prisma.lead.updateMany({
          where: { id: { in: leadIds } },
          data: { assignedAgentId: assignedAgentId || null },
        });
        await prisma.auditLog
          .create({
            data: {
              actorId: request.user?.userId || 'admin',
              action: 'leads.bulk_assigned',
              entityId: assignedAgentId || 'unassigned',
              metadata: { count: res.count, leadIds },
            },
          })
          .catch(() => undefined);
        return reply.send({ updated: res.count, assignedAgentId: assignedAgentId || null });
      }
    );

    // Répartition automatique à tour de rôle des prospects non attribués (Admin uniquement)
    protectedRoutes.post(
      '/api/leads/distribute-round-robin',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const result = await closingService.distributeUnassignedLeads(request.user?.userId);
        return reply.send(result);
      }
    );

    // ═══════════════════════════════════════════════════════════════════════
    // SUIVI DES APPELS, COMMUNICATIONS & CHECKLIST GUIDÉE (6 ÉTAPES)
    // ═══════════════════════════════════════════════════════════════════════

    // Enregistrer un appel téléphonique / communication et programmer automatiquement le rappel si besoin
    protectedRoutes.post(
      '/api/leads/:id/calls',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const lead = await prisma.lead.findUnique({ where: { id: request.params.id } });
        if (!lead) return reply.status(404).send({ error: 'Prospect introuvable' });
        if (request.user?.role !== 'admin' && lead.assignedAgentId !== request.user?.userId) {
          return reply.status(403).send({ error: 'Ce prospect ne fait pas partie de votre portefeuille.' });
        }

        const body = (request.body as any) || {};
        const result = await closingService.logCallAndCommunication({
          leadId: request.params.id,
          closerId: request.user?.userId,
          channel: body.channel,
          outcome: body.outcome,
          durationSec: body.durationSec,
          summary: body.summary,
          nextCallbackAt: body.nextCallbackAt,
          taskTitle: body.taskTitle,
        });
        return reply.send(result);
      }
    );

    // Historique des appels et tâches d'un prospect
    protectedRoutes.get(
      '/api/leads/:id/communications',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const lead = await prisma.lead.findUnique({ where: { id: request.params.id }, select: { assignedAgentId: true } });
        if (!lead) return reply.status(404).send({ error: 'Prospect introuvable' });
        if (request.user?.role !== 'admin' && lead.assignedAgentId !== request.user?.userId) {
          return reply.status(403).send({ error: 'Accès refusé.' });
        }
        const comms = await closingService.getLeadCommunications(request.params.id);
        return reply.send(comms);
      }
    );

    // Cocher / décocher une étape de la checklist de closing (6 étapes vers la vente)
    protectedRoutes.patch(
      '/api/leads/:id/checklist',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const lead = await prisma.lead.findUnique({ where: { id: request.params.id }, select: { assignedAgentId: true } });
        if (!lead) return reply.status(404).send({ error: 'Prospect introuvable' });
        if (request.user?.role !== 'admin' && lead.assignedAgentId !== request.user?.userId) {
          return reply.status(403).send({ error: 'Accès refusé.' });
        }
        const { stepKey, done } = (request.body as any) || {};
        if (!stepKey) return reply.status(400).send({ error: 'stepKey requis' });
        const checklist = await closingService.toggleChecklistStep(
          request.params.id,
          String(stepKey),
          Boolean(done),
          request.user?.userId
        );
        return reply.send({ checklist });
      }
    );

    // ═══════════════════════════════════════════════════════════════════════
    // TO-DO LIST CLOSER & NOTIFICATIONS DES TÂCHES
    // ═══════════════════════════════════════════════════════════════════════

    // Liste des tâches To-Do (strictement filtrée sur le closer connecté s'il n'est pas admin)
    protectedRoutes.get('/api/tasks', async (request: FastifyRequest, reply: FastifyReply) => {
      const q = (request.query as { filter?: any; closerId?: string; leadId?: string }) || {};
      const isCloser = request.user?.role !== 'admin';
      const targetCloserId = isCloser ? request.user?.userId : q.closerId || undefined;
      const res = await closingService.listTasks({
        closerId: targetCloserId,
        leadId: q.leadId || undefined,
        filter: q.filter || 'all',
      });
      return reply.send(res);
    });

    // Créer une tâche dans la To-Do List d'un closer
    protectedRoutes.post('/api/tasks', async (request: FastifyRequest, reply: FastifyReply) => {
      const body = (request.body as any) || {};
      if (!body.leadId || !body.title || !String(body.title).trim()) {
        return reply.status(400).send({ error: 'Le prospect et le titre de la tâche sont requis.' });
      }
      const isCloser = request.user?.role !== 'admin';
      if (isCloser) {
        const lead = await prisma.lead.findUnique({ where: { id: body.leadId }, select: { assignedAgentId: true } });
        if (!lead || lead.assignedAgentId !== request.user?.userId) {
          return reply.status(403).send({ error: 'Ce prospect ne fait pas partie de votre portefeuille.' });
        }
      }
      const task = await closingService.createTask({
        leadId: body.leadId,
        closerId: isCloser ? request.user?.userId : body.closerId || undefined,
        title: String(body.title),
        description: body.description,
        type: body.type,
        priority: body.priority,
        dueAt: body.dueAt,
        createdById: request.user?.userId,
      });
      return reply.status(201).send(task);
    });

    // Mettre à jour une tâche (Terminer / À faire / Marquer comme lue / Reprogrammer)
    protectedRoutes.patch('/api/tasks/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const task = await prisma.closerTask.findUnique({ where: { id: request.params.id } });
      if (!task) return reply.status(404).send({ error: 'Tâche introuvable' });
      if (request.user?.role !== 'admin' && task.closerId && task.closerId !== request.user?.userId) {
        return reply.status(403).send({ error: 'Accès refusé à cette tâche.' });
      }
      const body = (request.body as any) || {};
      const updated = await closingService.updateTask(
        request.params.id,
        {
          status: body.status,
          isRead: body.isRead,
          title: body.title,
          dueAt: body.dueAt,
        },
        request.user?.userId
      );
      return reply.send(updated);
    });

    // Marquer toutes les notifications de tâches comme lues
    protectedRoutes.post('/api/tasks/read-all', async (request: FastifyRequest, reply: FastifyReply) => {
      const isCloser = request.user?.role !== 'admin';
      const res = await closingService.markAllTasksRead(isCloser ? request.user?.userId : undefined);
      return reply.send(res);
    });

    // Supprimer une tâche
    protectedRoutes.delete('/api/tasks/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const task = await prisma.closerTask.findUnique({ where: { id: request.params.id } });
      if (!task) return reply.status(404).send({ error: 'Tâche introuvable' });
      if (request.user?.role !== 'admin' && task.closerId && task.closerId !== request.user?.userId) {
        return reply.status(403).send({ error: 'Accès refusé.' });
      }
      const res = await closingService.deleteTask(request.params.id);
      return reply.send(res);
    });

    // Mise à jour d'un lead (statut, assignation, nextStep, bascule IA, coordonnées, critères de closing, notes)
    protectedRoutes.patch('/api/leads/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const isCloser = request.user?.role !== 'admin';
      if (isCloser) {
        const existing = await prisma.lead.findUnique({ where: { id: request.params.id }, select: { assignedAgentId: true } });
        if (!existing || existing.assignedAgentId !== request.user?.userId) {
          return reply.status(403).send({ error: 'Accès refusé : ce prospect ne fait pas partie de votre portefeuille.' });
        }
      }

      const {
        leadStatus,
        nextStep,
        assignedAgentId,
        conversationStage,
        aiDisabled,
        realPhone,
        firstName,
        lastName,
        email,
        company,
        recommendedOffer,
        quotedPrice,
        estimatedAmount,
        participantsCount,
        preferredDate,
        budget,
        closingNotes,
        followUpPaused,
        optOut,
      } = (request.body as any) || {};
      const updated = await leadsService.updateLead(
        request.params.id,
        {
          leadStatus,
          nextStep,
          // Un closer ne peut pas réassigner un prospect à un autre closer
          assignedAgentId: isCloser ? undefined : assignedAgentId,
          conversationStage,
          aiDisabled,
          realPhone,
          firstName,
          lastName,
          email,
          company,
          recommendedOffer,
          quotedPrice,
          estimatedAmount,
          participantsCount,
          preferredDate,
          budget,
          closingNotes,
          followUpPaused,
          optOut,
        },
        request.user?.userId
      );
      return reply.send(updated);
    });

    // Prise de main humaine et envoi d'un message manuel
    protectedRoutes.post(
      '/api/leads/:id/messages',
      async (request: FastifyRequest<{ Params: { id: string }; Body: { content: string } }>, reply: FastifyReply) => {
        const { content } = request.body || {};
        if (!content || !content.trim()) {
          return reply.status(400).send({ error: 'Le contenu du message est requis' });
        }

        const agentId = request.user?.userId || 'agent-unknown';
        const result = await leadsService.sendManualMessage(request.params.id, content.trim(), agentId);
        return reply.send(result);
      }
    );

    // Forcer la synchronisation HubSpot
    protectedRoutes.post(
      '/api/leads/:id/resync-hubspot',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const result = await leadsService.resyncHubspot(request.params.id, request.user?.userId);
        return reply.send(result);
      }
    );

    // Réinitialiser la qualification d'un lead (utile pour recommencer un test)
    protectedRoutes.post(
      '/api/leads/:id/reset',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const result = await leadsService.resetLead(request.params.id, request.user?.userId);
        return reply.send(result);
      }
    );

    // Transition d'étape ou validation humaine de réservation/paiement dans le pipeline HubSpot (4352514296)
    protectedRoutes.post(
      '/api/leads/:id/pipeline-stage',
      async (
        request: FastifyRequest<{
          Params: { id: string };
          Body: {
            stage: string;
            requestKey?: string;
            paymentVerified?: boolean;
            paymentReference?: string;
            bookingConfirmed?: boolean;
            allowReopen?: boolean;
            allowTerminalOverride?: boolean;
            forceNewProject?: boolean;
            isTest?: boolean;
          };
        }>,
        reply: FastifyReply
      ) => {
        const lead = await prisma.lead.findUnique({ where: { id: request.params.id } });
        if (!lead) {
          return reply.status(404).send({ error: 'Lead non trouvé' });
        }
        if (!lead.hubspotContactId) {
          return reply.status(400).send({ error: 'Ce prospect ne possède pas encore de contactId HubSpot synchronisé.' });
        }

        const body = request.body || ({} as any);
        const actorId = request.user?.userId || 'agent';

        const ensured = await hubspotPipelineService.ensureDealForRequest({
          leadId: lead.id,
          contactId: lead.hubspotContactId,
          requestKey: body.requestKey,
          forceNewProject: body.forceNewProject,
          isTest: body.isTest,
        });

        const tr = await hubspotPipelineService.transitionRequestStage({
          requestKey: ensured.requestKey,
          targetStage: body.stage,
          paymentVerified: body.paymentVerified,
          paymentVerifiedBy: body.paymentVerified ? actorId : undefined,
          paymentReference: body.paymentReference,
          bookingConfirmed: body.bookingConfirmed,
          allowReopen: body.allowReopen,
          allowTerminalOverride: body.allowTerminalOverride,
        });

        await prisma.auditLog
          .create({
            data: {
              actorId,
              action: 'hubspot.pipeline_stage_transition',
              entityId: lead.id,
              metadata: {
                requestKey: ensured.requestKey,
                dealId: ensured.dealId,
                targetStage: body.stage,
                resultStatus: tr.status,
                effectiveStage: tr.stage,
                paymentVerified: Boolean(body.paymentVerified),
                bookingConfirmed: Boolean(body.bookingConfirmed),
              },
            },
          })
          .catch(() => undefined);

        return reply.send({
          requestKey: ensured.requestKey,
          dealId: ensured.dealId,
          ...tr,
        });
      }
    );
  });
}
