import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole } from '../../plugins/auth.js';
import { contactsService } from './contacts.service.js';
import { getContactCardSettings, saveContactCardSettings } from './contacts.settings.js';

const SendCardBody = z.object({
  phone: z.string().min(6).max(40),
  fullName: z.string().min(1).max(120),
  force: z.boolean().optional(),
});

const AddContactBody = z.object({
  phone: z.string().min(6).max(40),
  fullName: z.string().min(1).max(120),
});

export async function contactsRoutes(fastify: FastifyInstance) {
  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook('preHandler', authenticate);

    protectedRoutes.get('/api/contacts/stats', async (_req: FastifyRequest, reply: FastifyReply) => {
      return reply.send(await contactsService.getStats());
    });

    protectedRoutes.get('/api/contacts/status-list', async (request: FastifyRequest, reply: FastifyReply) => {
      const q: any = request.query || {};
      const list = await contactsService.getUnifiedContacts({
        search: q.search,
        filter: q.filter || 'all',
      });
      return reply.send({ items: list.slice(0, 200), total: list.length });
    });

    protectedRoutes.post('/api/contacts/manual', async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = AddContactBody.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Données invalides' });
      }
      try {
        const contact = await contactsService.addManualContact(parsed.data.fullName, parsed.data.phone);
        return reply.status(201).send(contact);
      } catch (err: any) {
        return reply.status(400).send({ error: err?.message || 'Erreur ajout contact' });
      }
    });

    protectedRoutes.post('/api/contacts/send-card', async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = SendCardBody.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Données invalides' });
      }
      const res = await contactsService.sendContactCard(parsed.data);
      return reply.send(res);
    });

    protectedRoutes.post(
      '/api/contacts/launch-cards',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const body: any = request.body || {};
        const res = await contactsService.launchContactCardWave(body.limit ? Number(body.limit) : undefined);
        return reply.send(res);
      }
    );

    protectedRoutes.get('/api/contacts/export-vcf', async (request: FastifyRequest, reply: FastifyReply) => {
      const q: any = request.query || {};
      const onlyUnsaved = q.onlyUnsaved !== 'false';
      const markSaved = q.markSaved !== 'false';
      const { vcf } = await contactsService.exportVcf({ onlyUnsaved, markSaved });
      const dateTag = new Date().toISOString().slice(0, 10);

      reply
        .header('Content-Type', 'text/vcard; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="Contacts_Statuts_WhatsApp_${dateTag}.vcf"`);
      return reply.send(Buffer.from(vcf, 'utf8'));
    });

    protectedRoutes.post(
      '/api/contacts/import',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const body: any = request.body || {};
        const base64 = String(body.fileBase64 || '').replace(/^data:[^;]+;base64,/, '');
        if (!base64) return reply.status(400).send({ error: 'Fichier Excel Base64 requis' });
        try {
          return reply.send(await contactsService.importFromExcelBuffer(Buffer.from(base64, 'base64')));
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Erreur import Excel' });
        }
      }
    );

    protectedRoutes.get('/api/contacts/settings', async (_req: FastifyRequest, reply: FastifyReply) => {
      return reply.send(await getContactCardSettings());
    });

    protectedRoutes.put(
      '/api/contacts/settings',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        try {
          return reply.send(await saveContactCardSettings(request.body));
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || 'Paramètres invalides' });
        }
      }
    );
  });
}
