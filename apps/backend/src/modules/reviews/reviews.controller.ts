import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole } from '../../plugins/auth.js';
import { prisma } from '../../plugins/prisma.js';
import { reviewsService } from './reviews.service.js';
import { getReviewSettings, saveReviewSettings } from './reviews.settings.js';

const CreateReviewRequestBody = z.object({
  customerName: z.string().min(1).max(120),
  phone: z.string().min(6).max(40),
  source: z.enum(['MANUAL', 'IMPORT', 'CAMPAIGN', 'CHAT_PURCHASE', 'CANAL_RENEWAL']).optional(),
  sourceEntityId: z.string().nullable().optional(),
  platformMode: z.enum(['GOOGLE', 'TRUSTPILOT', 'ROTATION']).optional(),
  flowMode: z.enum(['TWO_STEP', 'DIRECT']).optional(),
  sendNow: z.boolean().optional(),
  force: z.boolean().optional(),
});

const CreateCampaignBody = z.object({
  name: z.string().min(2).max(120),
  targetType: z.enum(['CHAT_CLIENTS', 'CANAL_SUBSCRIBERS', 'CUSTOM_CONTACTS']),
  platformMode: z.enum(['GOOGLE', 'TRUSTPILOT', 'ROTATION']).optional(),
  flowMode: z.enum(['TWO_STEP', 'DIRECT']).optional(),
  maxPerDay: z.coerce.number().int().min(1).max(200).optional(),
  contacts: z
    .array(z.object({ customerName: z.string().min(1), phone: z.string().min(6) }))
    .optional(),
});

export async function reviewsRoutes(fastify: FastifyInstance) {
  // Route publique de tracking + redirection (fonctionne sous /api/r/:code via Apache/Nginx/Vite sans conf extra)
  const redirectHandler = async (request: FastifyRequest<{ Params: { shortCode: string } }>, reply: FastifyReply) => {
    const targetUrl = await reviewsService.trackClickAndResolveTarget(request.params.shortCode);
    if (!targetUrl) {
      return reply.status(404).type('text/html; charset=utf-8').send('<h3>Lien d’avis introuvable ou expiré.</h3>');
    }
    return reply.redirect(targetUrl);
  };

  fastify.get('/api/r/:shortCode', redirectHandler);
  fastify.get('/r/:shortCode', redirectHandler);

  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook('preHandler', authenticate);

    protectedRoutes.get('/api/reviews/stats', async (_req: FastifyRequest, reply: FastifyReply) => {
      return reply.send(await reviewsService.getStats());
    });

    protectedRoutes.get('/api/reviews/requests', async (request: FastifyRequest, reply: FastifyReply) => {
      const q: any = request.query || {};
      const res = await reviewsService.listRequests({
        status: q.status,
        platform: q.platform,
        search: q.search,
        page: q.page ? parseInt(q.page, 10) : 1,
        limit: q.limit ? parseInt(q.limit, 10) : 25,
      });
      return reply.send(res);
    });

    protectedRoutes.post('/api/reviews/requests', async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = CreateReviewRequestBody.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Données invalides' });
      }
      try {
        const res = await reviewsService.scheduleReviewRequest({
          ...parsed.data,
          sendNow: parsed.data.sendNow !== false,
          actorId: request.user?.userId,
        });
        return reply.status(res.created ? 201 : 200).send(res);
      } catch (err: any) {
        return reply.status(400).send({ error: err?.message || 'Erreur création demande avis' });
      }
    });

    protectedRoutes.delete<{ Params: { id: string } }>(
      '/api/reviews/requests/:id',
      { preHandler: [requireRole(['admin'])] },
      async (request, reply) => {
        await prisma.reviewRequest.delete({ where: { id: request.params.id } });
        return reply.send({ deleted: true });
      }
    );

    protectedRoutes.get('/api/reviews/campaigns', async (_req: FastifyRequest, reply: FastifyReply) => {
      return reply.send(await reviewsService.listCampaigns());
    });

    protectedRoutes.post(
      '/api/reviews/campaigns',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const parsed = CreateCampaignBody.safeParse(request.body);
        if (!parsed.success) {
          return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Données invalides' });
        }
        try {
          const res = await reviewsService.createCampaign({
            ...parsed.data,
            actorId: request.user?.userId,
          });
          return reply.status(201).send(res);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Création campagne impossible' });
        }
      }
    );

    protectedRoutes.patch<{ Params: { id: string } }>(
      '/api/reviews/campaigns/:id',
      { preHandler: [requireRole(['admin'])] },
      async (request, reply) => {
        const body: any = request.body || {};
        const status = body.status === 'PAUSED' || body.status === 'RUNNING' ? body.status : undefined;
        if (!status) return reply.status(400).send({ error: 'Statut invalide (RUNNING | PAUSED)' });
        const updated = await prisma.reviewCampaign.update({
          where: { id: request.params.id },
          data: { status },
        });
        return reply.send(updated);
      }
    );

    protectedRoutes.post(
      '/api/reviews/import',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const body: any = request.body || {};
        const base64 = String(body.fileBase64 || '').replace(/^data:[^;]+;base64,/, '');
        if (!base64) return reply.status(400).send({ error: 'Fichier Excel Base64 requis' });
        try {
          const res = await reviewsService.importFromExcelBuffer(Buffer.from(base64, 'base64'), {
            campaignName: body.campaignName,
            platformMode: body.platformMode,
            flowMode: body.flowMode,
            actorId: request.user?.userId,
          });
          return reply.send(res);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Erreur import Excel' });
        }
      }
    );

    protectedRoutes.get('/api/reviews/settings', async (_req: FastifyRequest, reply: FastifyReply) => {
      return reply.send(await getReviewSettings());
    });

    protectedRoutes.put(
      '/api/reviews/settings',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        try {
          const updated = await saveReviewSettings(request.body);
          return reply.send(updated);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Paramètres invalides' });
        }
      }
    );

    protectedRoutes.post(
      '/api/reviews/run-now',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const body: any = request.body || {};
        return reply.send(await reviewsService.tick({ ignoreQuietHours: Boolean(body.ignoreQuietHours) }));
      }
    );
  });
}
