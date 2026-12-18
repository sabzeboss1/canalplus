import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole } from '../../plugins/auth.js';
import { subscriptionsService } from './subscriptions.service.js';
import { getCanalSettings, saveCanalSettings } from './subscriptions.settings.js';

const CreateSubscriptionBody = z.object({
  fullName: z.string().min(1).max(120),
  phone: z.string().min(6).max(40),
  decoderNumber: z.string().min(3).max(40),
  bouquet: z.string().min(1).max(80),
  durationMonths: z.coerce.number().int().min(1).max(24).optional(),
  amountFcfa: z.coerce.number().int().min(0).optional(),
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
  datesUnknown: z.boolean().optional(),
  sendOnboardingNow: z.boolean().optional(),
  preferredPaymentMethod: z.string().nullable().optional(),
  paymentManagerId: z.string().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const RenewSubscriptionBody = z.object({
  paidAmountFcfa: z.coerce.number().int().min(0).optional(),
  paymentMethod: z.string().optional(),
  paymentReference: z.string().max(120).optional(),
  bouquet: z.string().max(80).optional(),
  durationMonths: z.coerce.number().int().min(1).max(24).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  sendConfirmationWhatsApp: z.boolean().optional(),
});

export async function subscriptionsRoutes(fastify: FastifyInstance) {
  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook('preHandler', authenticate);

    protectedRoutes.get('/api/subscriptions/stats', async (request: FastifyRequest, reply: FastifyReply) => {
      const isAgent = request.user?.role !== 'admin';
      const stats = await subscriptionsService.getDashboardStats(isAgent ? request.user?.userId : undefined);
      return reply.send(stats);
    });

    protectedRoutes.get('/api/subscriptions', async (request: FastifyRequest, reply: FastifyReply) => {
      const q: any = request.query || {};
      const isAgent = request.user?.role !== 'admin';
      const result = await subscriptionsService.listSubscriptions({
        filter: q.filter,
        search: q.search,
        paymentManagerId: isAgent ? request.user?.userId : q.paymentManagerId || undefined,
        page: q.page ? parseInt(q.page, 10) : 1,
        limit: q.limit ? parseInt(q.limit, 10) : 25,
      });
      return reply.send(result);
    });

    protectedRoutes.get('/api/subscriptions/export', async (request: FastifyRequest, reply: FastifyReply) => {
      const q: any = request.query || {};
      const isAgent = request.user?.role !== 'admin';
      const buf = await subscriptionsService.exportSubscriptionsXlsx(
        q.filter,
        isAgent ? request.user?.userId : q.paymentManagerId || undefined
      );
      const dateTag = new Date().toISOString().slice(0, 10);
      reply
        .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('Content-Disposition', `attachment; filename="Abonnes_CanalPlus_${dateTag}.xlsx"`);
      return reply.send(buf);
    });

    protectedRoutes.get('/api/subscriptions/settings', async (_request: FastifyRequest, reply: FastifyReply) => {
      const settings = await getCanalSettings();
      return reply.send(settings);
    });

    protectedRoutes.put(
      '/api/subscriptions/settings',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        try {
          const updated = await saveCanalSettings(request.body);
          return reply.send(updated);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Paramètres invalides' });
        }
      }
    );

    protectedRoutes.post(
      '/api/subscriptions/reminders/run-now',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const body: any = request.body || {};
        const result = await subscriptionsService.tick({ ignoreQuietHours: Boolean(body.ignoreQuietHours) });
        return reply.send(result);
      }
    );

    protectedRoutes.post(
      '/api/subscriptions/onboarding/launch',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const body: any = request.body || {};
        const res = await subscriptionsService.queueBulkOnboarding({
          onlyUnknownDates: Boolean(body.onlyUnknownDates),
          actorId: request.user?.userId,
        });
        return reply.send(res);
      }
    );

    protectedRoutes.post('/api/subscriptions/import', async (request: FastifyRequest, reply: FastifyReply) => {
      const body: any = request.body || {};
      const base64 = String(body.fileBase64 || '').replace(/^data:[^;]+;base64,/, '');
      if (!base64) {
        return reply.status(400).send({ error: 'Fichier Excel Base64 requis (fileBase64)' });
      }
      try {
        const buf = Buffer.from(base64, 'base64');
        const result = await subscriptionsService.importFromExcelBuffer(buf, request.user?.userId);
        return reply.send(result);
      } catch (err: any) {
        return reply.status(400).send({ error: err?.message || 'Erreur lors de l’import Excel' });
      }
    });

    protectedRoutes.post('/api/subscriptions', async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = CreateSubscriptionBody.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Données invalides' });
      }
      try {
        const created = await subscriptionsService.createSubscription({
          ...parsed.data,
          actorId: request.user?.userId,
          paymentManagerId:
            parsed.data.paymentManagerId !== undefined
              ? parsed.data.paymentManagerId
              : request.user?.role === 'agent'
              ? request.user.userId
              : null,
        });
        return reply.status(201).send(created);
      } catch (err: any) {
        return reply.status(400).send({ error: err?.message || 'Création impossible' });
      }
    });

    protectedRoutes.get(
      '/api/subscriptions/:id',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const detail = await subscriptionsService.getSubscriptionDetail(request.params.id);
        if (!detail) return reply.status(404).send({ error: 'Abonnement introuvable' });
        return reply.send(detail);
      }
    );

    protectedRoutes.patch(
      '/api/subscriptions/:id',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        try {
          const updated = await subscriptionsService.updateSubscription(request.params.id, request.body as any);
          return reply.send(updated);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Mise à jour impossible' });
        }
      }
    );

    protectedRoutes.delete<{ Params: { id: string } }>(
      '/api/subscriptions/:id',
      { preHandler: [requireRole(['admin'])] },
      async (request, reply) => {
        await subscriptionsService.deleteSubscription(request.params.id);
        return reply.send({ deleted: true });
      }
    );

    protectedRoutes.post(
      '/api/subscriptions/:id/onboarding',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const body: any = request.body || {};
        try {
          const res = await subscriptionsService.sendOnboardingMessage(request.params.id, {
            actorId: request.user?.userId,
            force: body.force !== false,
          });
          return reply.send(res);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Envoi impossible' });
        }
      }
    );

    protectedRoutes.post(
      '/api/subscriptions/:id/remind',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const body: any = request.body || {};
        try {
          const res = await subscriptionsService.sendSubscriptionReminder(request.params.id, {
            reminderType: body.reminderType || 'MANUAL',
            customMessage: body.customMessage,
            actorId: request.user?.userId,
            force: true,
          });
          return reply.send(res);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Envoi impossible' });
        }
      }
    );

    protectedRoutes.post(
      '/api/subscriptions/:id/forward',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const body: any = request.body || {};
        try {
          const res = await subscriptionsService.forwardToManager(
            request.params.id,
            body.paymentManagerId,
            request.user?.userId
          );
          return reply.send(res);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Transmission impossible' });
        }
      }
    );

    protectedRoutes.post(
      '/api/subscriptions/:id/renew',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const parsed = RenewSubscriptionBody.safeParse(request.body || {});
        if (!parsed.success) {
          return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Données invalides' });
        }
        try {
          const res = await subscriptionsService.renewSubscription(request.params.id, {
            ...parsed.data,
            actorId: request.user?.userId,
          });
          return reply.send(res);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Réabonnement impossible' });
        }
      }
    );

    protectedRoutes.post(
      '/api/subscriptions/:id/messages',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const body: any = request.body || {};
        try {
          const res = await subscriptionsService.sendManualSubscriberMessage(
            request.params.id,
            String(body.content || ''),
            request.user?.userId || 'system'
          );
          return reply.send(res);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Envoi impossible' });
        }
      }
    );

    protectedRoutes.post(
      '/api/subscriptions/:id/media',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
        const body: any = request.body || {};
        if (!body.fileBase64 || !body.fileName) {
          return reply.status(400).send({ error: 'fileBase64 et fileName requis' });
        }
        try {
          const mimetype = String(body.mimetype || 'application/octet-stream');
          const mediatype: 'document' | 'image' | 'video' | 'audio' = mimetype.startsWith('image/')
            ? 'image'
            : mimetype.startsWith('video/')
            ? 'video'
            : mimetype.startsWith('audio/')
            ? 'audio'
            : 'document';
          const res = await subscriptionsService.sendManualSubscriberMedia(
            request.params.id,
            {
              fileBase64: String(body.fileBase64),
              fileName: String(body.fileName),
              mimetype,
              mediatype,
              caption: body.caption ? String(body.caption) : undefined,
            },
            request.user?.userId || 'system'
          );
          return reply.send(res);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Envoi fichier impossible' });
        }
      }
    );
  });
}
