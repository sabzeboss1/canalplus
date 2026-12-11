import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../../plugins/prisma.js';
import { comparePassword, createToken, hashPassword, authenticate, requireRole } from '../../plugins/auth.js';

export async function authRoutes(fastify: FastifyInstance) {
  // Connexion
  fastify.post('/api/auth/login', async (request: FastifyRequest, reply: FastifyReply) => {
    const { email, password } = (request.body as any) || {};

    if (!email || !password) {
      return reply.status(400).send({ error: 'Email et mot de passe requis' });
    }

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
    });

    if (!user) {
      return reply.status(401).send({ error: 'Identifiants invalides' });
    }

    const isValid = await comparePassword(password, user.passwordHash);
    if (!isValid) {
      return reply.status(401).send({ error: 'Identifiants invalides' });
    }

    const token = await createToken({
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role as 'admin' | 'agent',
    });

    return reply.send({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    });
  });

  // Profil connecté
  fastify.get('/api/auth/me', { preHandler: [authenticate] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await prisma.user.findUnique({
      where: { id: request.user!.userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        closerSegment: true,
        customCommissionRate: true,
        specialtyOffers: true,
        lastAssignedAt: true,
        createdAt: true,
      },
    });

    if (!user) {
      return reply.status(404).send({ error: 'Utilisateur introuvable' });
    }

    return reply.send({ user });
  });

  // Liste légère des closers (accessible aux agents et admins pour affichage dans les filtres et fiches)
  fastify.get('/api/closers/list', { preHandler: [authenticate] }, async (_request: FastifyRequest, reply: FastifyReply) => {
    const closers = await prisma.user.findMany({
      where: { role: 'agent' },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        closerSegment: true,
        customCommissionRate: true,
        specialtyOffers: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    return reply.send(closers);
  });

  // Gestion des agents/utilisateurs (Admin uniquement)
  fastify.register(async (adminRoutes) => {
    adminRoutes.addHook('preHandler', authenticate);
    adminRoutes.addHook('preHandler', requireRole(['admin']));

    adminRoutes.get('/api/users', async (_request: FastifyRequest, reply: FastifyReply) => {
      const users = await prisma.user.findMany({
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          isActive: true,
          closerSegment: true,
          customCommissionRate: true,
          specialtyOffers: true,
          lastAssignedAt: true,
          createdAt: true,
          _count: {
            select: { leads: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
      return reply.send(users);
    });

    adminRoutes.post('/api/users', async (request: FastifyRequest, reply: FastifyReply) => {
      const { email, name, password, role, isActive, closerSegment, customCommissionRate, specialtyOffers } = (request.body as any) || {};

      if (!email || !name || !password) {
        return reply.status(400).send({ error: 'Email, nom et mot de passe requis' });
      }

      const existing = await prisma.user.findUnique({
        where: { email: email.toLowerCase().trim() },
      });

      if (existing) {
        return reply.status(409).send({ error: 'Un compte avec cet email existe déjà' });
      }

      const passwordHash = await hashPassword(password);
      const parsedRate =
        customCommissionRate !== undefined && customCommissionRate !== null && String(customCommissionRate).trim() !== ''
          ? Math.max(0, Math.min(100, Number(customCommissionRate)))
          : null;
      const parsedOffers = Array.isArray(specialtyOffers)
        ? specialtyOffers.map((s) => String(s).trim()).filter(Boolean)
        : typeof specialtyOffers === 'string' && specialtyOffers.trim()
        ? specialtyOffers.split(',').map((s) => s.trim()).filter(Boolean)
        : [];

      const validSegments = ['GENERAL', 'B2B_ONLY', 'SPECIFIC_OFFERS'];
      const segment = validSegments.includes(closerSegment) ? closerSegment : 'GENERAL';

      const user = await prisma.user.create({
        data: {
          email: email.toLowerCase().trim(),
          name: name.trim(),
          passwordHash,
          role: role === 'admin' ? 'admin' : 'agent',
          isActive: typeof isActive === 'boolean' ? isActive : true,
          closerSegment: segment,
          customCommissionRate: parsedRate !== null && !isNaN(parsedRate) ? parsedRate : null,
          specialtyOffers: parsedOffers,
        },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          isActive: true,
          closerSegment: true,
          customCommissionRate: true,
          specialtyOffers: true,
          createdAt: true,
        },
      });

      return reply.status(201).send(user);
    });

    // Mise à jour d'un compte closer / administrateur (mot de passe, taux commission, segment B2B/B2C, offres, activation)
    adminRoutes.patch('/api/users/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const { id } = request.params;
      const { email, name, password, role, isActive, closerSegment, customCommissionRate, specialtyOffers } = (request.body as any) || {};

      const existing = await prisma.user.findUnique({ where: { id } });
      if (!existing) {
        return reply.status(404).send({ error: 'Utilisateur introuvable' });
      }

      const updateData: any = {};
      if (name && String(name).trim()) updateData.name = String(name).trim();
      if (email && String(email).trim()) updateData.email = String(email).toLowerCase().trim();
      if (role === 'admin' || role === 'agent') updateData.role = role;
      if (typeof isActive === 'boolean') updateData.isActive = isActive;
      if (['GENERAL', 'B2B_ONLY', 'SPECIFIC_OFFERS'].includes(closerSegment)) {
        updateData.closerSegment = closerSegment;
      }
      if (password && String(password).trim().length >= 4) {
        updateData.passwordHash = await hashPassword(String(password).trim());
      }
      if (customCommissionRate !== undefined) {
        updateData.customCommissionRate =
          customCommissionRate === null || String(customCommissionRate).trim() === ''
            ? null
            : Math.max(0, Math.min(100, Number(customCommissionRate)));
      }
      if (specialtyOffers !== undefined) {
        updateData.specialtyOffers = Array.isArray(specialtyOffers)
          ? specialtyOffers.map((s) => String(s).trim()).filter(Boolean)
          : typeof specialtyOffers === 'string'
          ? specialtyOffers.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
      }

      const updated = await prisma.user.update({
        where: { id },
        data: updateData,
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          isActive: true,
          closerSegment: true,
          customCommissionRate: true,
          specialtyOffers: true,
          createdAt: true,
        },
      });

      return reply.send(updated);
    });

    // Suppression d'un compte closer (désassigne ses prospects sans les supprimer)
    adminRoutes.delete('/api/users/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const { id } = request.params;
      if (id === request.user?.userId) {
        return reply.status(400).send({ error: 'Vous ne pouvez pas supprimer votre propre compte connecté.' });
      }
      await prisma.lead.updateMany({
        where: { assignedAgentId: id },
        data: { assignedAgentId: null },
      });
      await prisma.user.delete({ where: { id } });
      return reply.send({ deleted: true, id });
    });
  });
}
