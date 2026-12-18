import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import { env } from './config/env.js';
import { connectPrisma, prisma } from './plugins/prisma.js';
import { initSocketIO } from './plugins/socketio.js';
import { registerProcessors } from './queues/message.queue.js';
import { whatsAppService } from './modules/whatsapp/whatsapp.service.js';
import { hubspotService } from './modules/hubspot/hubspot.service.js';
import { agentService } from './modules/agent/agent.service.js';
import { SYSTEM_PROMPT_LEAD_QUALIFICATION, PROMPT_VERSION } from './modules/agent/prompts/lead-qualification.js';

// Importation des routes
import { authRoutes } from './modules/auth/auth.controller.js';
import { whatsappRoutes } from './modules/whatsapp/whatsapp.controller.js';
import { leadsRoutes } from './modules/leads/leads.controller.js';
import { conversationsRoutes } from './modules/conversations/conversations.controller.js';
import { statsRoutes } from './modules/stats/stats.controller.js';
import { settingsRoutes } from './modules/settings/settings.controller.js';
import { promptsRoutes } from './modules/settings/prompts.controller.js';
import { catalogRoutes } from './modules/catalog/catalog.controller.js';
import { catalogService } from './modules/catalog/catalog.service.js';
import { followUpsRoutes } from './modules/followups/followups.controller.js';
import { followUpsService } from './modules/followups/followups.service.js';
import { subscriptionsRoutes } from './modules/subscriptions/subscriptions.controller.js';
import { subscriptionsService } from './modules/subscriptions/subscriptions.service.js';
import { DEFAULT_CANAL_SETTINGS } from './modules/subscriptions/subscriptions.settings.js';
import { reviewsRoutes } from './modules/reviews/reviews.controller.js';
import { reviewsService } from './modules/reviews/reviews.service.js';
import { contactsRoutes } from './modules/contacts/contacts.controller.js';
import { closingService } from './modules/leads/closing.service.js';
import { backupService } from './modules/settings/backup.service.js';
import { hashPassword } from './plugins/auth.js';

const fastify = Fastify({
  bodyLimit: 35 * 1024 * 1024, // 35 Mo pour l'import de documents PDF de catalogues
  logger: {
    transport:
      env.NODE_ENV === 'development'
        ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'HH:MM:ss',
            ignore: 'pid,hostname',
          },
        }
        : undefined,
  },
});

async function bootstrap() {
  try {
    // 1. Plugins de base Fastify
    await fastify.register(sensible);
    await fastify.register(cors, {
      origin: true,
      credentials: true,
    });

    await fastify.register(rateLimit, {
      max: 200,
      timeWindow: '1 minute',
    });

    // 2. Connexion Base de données + chargement de la configuration IA persistée
    await connectPrisma();
    await agentService.loadPersistedAiConfig();

    // 3. Initialisation Socket.IO attaché au serveur HTTP sous-jacent
    initSocketIO(fastify.server, env.CORS_ORIGIN);

    // 4. Enregistrement des processeurs de files de messages BullMQ / Mémoire
    registerProcessors(
      async (data) => {
        await whatsAppService.processLeadThroughAI(data);
      },
      async (data) => {
        await hubspotService.syncLeadToHubSpot(data.leadId, {
          offerActuallySent: data.offerActuallySent,
          inboundText: data.inboundText,
        });
      }
    );

    // 5. Enregistrement des modules d'API
    await fastify.register(authRoutes);
    await fastify.register(whatsappRoutes);
    await fastify.register(leadsRoutes);
    await fastify.register(conversationsRoutes);
    await fastify.register(statsRoutes);
    await fastify.register(settingsRoutes);
    await fastify.register(promptsRoutes);
    await fastify.register(catalogRoutes);
    await fastify.register(followUpsRoutes);
    await fastify.register(subscriptionsRoutes);
    await fastify.register(reviewsRoutes);
    await fastify.register(contactsRoutes);

    // Démarrage du planificateur de relances
    followUpsService.start();
    // Démarrage du planificateur Canal+ (notifications J-4 / J-3 / J-1 / J+1)
    subscriptionsService.start();
    // Démarrage du planificateur d'avis Google / Trustpilot
    reviewsService.start();

    // Planificateur de notifications des tâches To-Do List des closers (toutes les 60s)
    setInterval(() => {
      closingService.checkDueTasksAndNotify().catch(() => undefined);
    }, 60_000);

    // Planificateur de sauvegardes automatiques quotidiennes (02h00 + rotation 14 jours + archive mensuelle)
    backupService.startAutoBackupScheduler();

    // Initialisation des catalogues et brochures PDF
    catalogService.ensureDefaultCatalogsExist();

    // Route racine de diagnostic rapide
    fastify.get('/', async () => {
      return {
        service: 'ICT WhatsApp AI Backend',
        status: 'online',
        version: '2.1.0',
        timestamp: new Date().toISOString(),
      };
    });

    // 6. Démarrage du serveur HTTP
    await fastify.listen({ port: env.PORT, host: '0.0.0.0' });
    console.log(`\n🚀 Serveur ICT WhatsApp AI actif sur http://localhost:${env.PORT}`);
    console.log(`📡 Webhook WhatsApp : http://localhost:${env.PORT}/webhooks/whatsapp`);
    console.log(`🔌 Socket.IO prêt pour les mises à jour temps réel\n`);

    // 7. Auto-configuration du webhook Evolution API au démarrage
    // Délai de 5s pour laisser Evolution API démarrer complètement
    setTimeout(async () => {
      try {
        console.log('[Startup] Configuration automatique du webhook Evolution API...');
        const ok = await whatsAppService.ensureWebhookConfigured();
        if (ok) {
          console.log('✓ [Startup] Webhook Evolution API configuré avec succès (http://backend:3001/webhooks/whatsapp)');
        } else {
          console.warn('⚠ [Startup] Le webhook n\'a pas pu être configuré (Evolution API peut ne pas être prêt)');
        }
      } catch (e: any) {
        console.warn('[Startup] Webhook auto-config ignoré:', e.message);
      }
    }, 5000);

    // 8. Seed du prompt par défaut en base UNIQUEMENT si la table des prompts est totalement vide.
    // Ne JAMAIS écraser un prompt existant en base au redémarrage pour ne pas perdre les modifications de l'admin.
    try {
      const totalPrompts = await prisma.promptTemplate.count();
      const canalOnlyMode = env.CANAL_ONLY_MODE !== 'false';

      if (totalPrompts === 0) {
        console.log('[Startup] Table des prompts vide — création du prompt initial...');
        await prisma.promptTemplate.create({
          data: canalOnlyMode
            ? {
                name: 'Espace Canal+ — Prompt Principal',
                slug: 'espace-canal-plus',
                description: "Prompt système principal d'Espace Canal+ pour l'accueil et le réabonnement WhatsApp.",
                prompt: DEFAULT_CANAL_SETTINGS.aiSystemPrompt,
                isActive: true,
                isDefault: true,
                campaign: 'canalplus',
                version: '1.0.0',
              }
            : {
                name: 'ICT Tourisme — Prompt Principal',
                slug: 'ict-tourisme-principal',
                description: 'Prompt système principal d\'ICT pour la qualification commerciale WhatsApp.',
                prompt: SYSTEM_PROMPT_LEAD_QUALIFICATION,
                isActive: true,
                isDefault: true,
                campaign: null,
                version: PROMPT_VERSION,
              },
        });
        console.log('✓ [Startup] Prompt initial créé et activé');
      } else {
        if (canalOnlyMode) {
          const oldIctActive = await prisma.promptTemplate.findFirst({
            where: { slug: 'ict-tourisme-principal', isActive: true },
          });
          if (oldIctActive) {
            await prisma.promptTemplate.update({
              where: { id: oldIctActive.id },
              data: { isActive: false },
            });
            await prisma.promptTemplate.upsert({
              where: { slug: 'espace-canal-plus' },
              create: {
                name: 'Espace Canal+ — Prompt Principal',
                slug: 'espace-canal-plus',
                description: "Prompt système principal d'Espace Canal+ pour l'accueil et le réabonnement WhatsApp.",
                prompt: DEFAULT_CANAL_SETTINGS.aiSystemPrompt,
                isActive: true,
                isDefault: true,
                campaign: 'canalplus',
                version: '1.0.0',
              },
              update: { isActive: true },
            });
            console.log('✓ [Startup] Bascule automatique du prompt actif vers "Espace Canal+ — Prompt Principal"');
          }
        }
        // Garantir qu'un seul prompt maximum est actif simultanément en base
        const activePrompts = await prisma.promptTemplate.findMany({
          where: { isActive: true },
          orderBy: { updatedAt: 'desc' },
        });
        if (activePrompts.length > 1) {
          const keepId = activePrompts[0].id;
          await prisma.promptTemplate.updateMany({
            where: { isActive: true, id: { not: keepId } },
            data: { isActive: false },
          });
          console.log(`✓ [Startup] Nettoyage de ${activePrompts.length - 1} prompt(s) actif(s) en doublon (conservé: "${activePrompts[0].name}")`);
        } else if (activePrompts.length === 1) {
          console.log(`✓ [Startup] Prompt actif en base: "${activePrompts[0].name}" (v${activePrompts[0].version})`);
        }
      }
    } catch (err: any) {
      console.warn('[Startup] Seed prompt ignoré (table peut ne pas exister encore):', err.message);
    }

    // 9. Nettoyage des leads créés avec le numéro corrompu "+000..." issu de l'ancien bug LID
    try {
      const corrupted = await prisma.lead.deleteMany({
        where: { phone: { startsWith: '+000' } },
      });
      if (corrupted.count > 0) {
        console.log(`✓ [Startup] Nettoyage de ${corrupted.count} lead(s) avec numéro corrompu (+000...)`);
      }

      // 10. Recalibrage automatique des prospects froids de la nouvelle campagne mis à 20/100 sans produit identifié
      const fixedCold = await prisma.lead.updateMany({
        where: {
          qualificationScore: 20,
          recommendedOffer: null,
          participantsCount: null,
          preferredDate: null,
          budget: null,
          isB2B: false,
          isVip: false,
          isClient: false,
        },
        data: {
          qualificationScore: 10,
          productIdentified: false,
          customRequest: false,
          leadStatus: 'Prospect froid',
          nextStep: 'Nurturing',
        },
      });
      if (fixedCold.count > 0) {
        console.log(
          `✓ [Startup] ${fixedCold.count} prospect(s) froid(s) sans produit identifié recalibré(s) de 20/100 à 10/100 (Nurturing).`
        );
      }

      // Corriger aussi les prospects froids (score <= 25) qui avaient "Conseiller humain" par erreur à cause du mot "sur mesure" dans le menu
      await prisma.lead.updateMany({
        where: {
          qualificationScore: { lte: 25 },
          nextStep: 'Conseiller humain',
          isB2B: false,
          isVip: false,
          isClient: false,
        },
        data: {
          customRequest: false,
          nextStep: 'Nurturing',
        },
      });

      // Nettoyer les tâches "1er appel" et attributions closer créées prématurément sur les prospects froids (< 30/100)
      const deletedPrematureTasks = await prisma.closerTask.deleteMany({
        where: {
          type: 'FIRST_CALL',
          status: 'TODO',
          lead: {
            qualificationScore: { lt: 30 },
            isClient: false,
          },
        },
      });
      if (deletedPrematureTasks.count > 0) {
        console.log(
          `✓ [Startup] ${deletedPrematureTasks.count} tâche(s) d'appel prématurée(s) (< 30/100) supprimée(s).`
        );
      }

      const unassignedPrematureLeads = await prisma.lead.updateMany({
        where: {
          qualificationScore: { lt: 30 },
          isClient: false,
          callsCount: 0,
          assignedAgentId: { not: null },
        },
        data: {
          assignedAgentId: null,
        },
      });
      if (unassignedPrematureLeads.count > 0) {
        console.log(
          `✓ [Startup] ${unassignedPrematureLeads.count} prospect(s) froid(s) (< 30/100) retiré(s) du dispatch closer en attendant leur qualification.`
        );
      }

      // Aligner les prospects déjà en base à 30/100 (Prospect tiede: 30-60) et à 80/100 (Opportunite chaude: >= 80)
      const fixedWarmAt30 = await prisma.lead.updateMany({
        where: {
          qualificationScore: { gte: 30, lte: 60 },
          leadStatus: 'Prospect froid',
          isClient: false,
        },
        data: {
          leadStatus: 'Prospect tiede',
        },
      });
      if (fixedWarmAt30.count > 0) {
        console.log(
          `✓ [Startup] ${fixedWarmAt30.count} prospect(s) à 30-60/100 passé(s) de "Prospect froid" à "Prospect tiede".`
        );
      }
      await prisma.lead.updateMany({
        where: {
          qualificationScore: { gte: 30, lte: 60 },
          nextStep: 'Nurturing',
          isClient: false,
        },
        data: {
          nextStep: 'Continuer qualification',
        },
      });
      await prisma.lead.updateMany({
        where: {
          qualificationScore: { gte: 80 },
          leadStatus: 'Prospect qualifie',
          isClient: false,
        },
        data: {
          leadStatus: 'Opportunite chaude',
        },
      });

      // 11. Provisionnement automatique des comptes Admin Direction et des 4 Closers officiels ICT
      const officialAdmins = [
        {
          name: 'Directeur ICT (Admin)',
          email: 'admin@ict.cm',
          defaultPass: 'Admin123!',
        },
        {
          name: 'Direction Générale ICT',
          email: 'direction@ict.cm',
          defaultPass: 'Direction2026!',
        },
      ];

      for (const a of officialAdmins) {
        const existingAdmin = await prisma.user.findUnique({ where: { email: a.email } });
        if (!existingAdmin) {
          const passwordHash = await hashPassword(a.defaultPass);
          await prisma.user.create({
            data: {
              email: a.email,
              name: a.name,
              passwordHash,
              role: 'admin',
              isActive: true,
            },
          });
          console.log(`✓ [Startup] Compte Admin Direction créé : ${a.name} (${a.email})`);
        } else if (existingAdmin.role !== 'admin') {
          await prisma.user.update({
            where: { id: existingAdmin.id },
            data: { role: 'admin' },
          });
        }
      }

      const officialClosers = [
        {
          name: 'Laila SOUMOU',
          email: 'laila@ict.cm',
          defaultPass: 'Laila2026!',
          closerSegment: 'GENERAL',
          specialtyOffers: [] as string[],
        },
        {
          name: 'AMSA DJOUHONG',
          email: 'amsa@ict.cm',
          defaultPass: 'Amsa2026!',
          closerSegment: 'GENERAL',
          specialtyOffers: [] as string[],
        },
        {
          name: 'CARELLE',
          email: 'carelle@ict.cm',
          defaultPass: 'Carelle2026!',
          closerSegment: 'GENERAL',
          specialtyOffers: [] as string[],
        },
        {
          name: 'Patrick',
          email: 'patrick@ict.cm',
          defaultPass: 'Patrick2026!',
          closerSegment: 'B2B_ONLY',
          specialtyOffers: ['B2B', 'Inside Team Building', 'Inside School', 'Sourcing Turquie'],
        },
      ];

      for (const c of officialClosers) {
        const existingCloser = await prisma.user.findUnique({ where: { email: c.email } });
        if (!existingCloser) {
          const passwordHash = await hashPassword(c.defaultPass);
          await prisma.user.create({
            data: {
              email: c.email,
              name: c.name,
              passwordHash,
              role: 'agent',
              isActive: true,
              closerSegment: c.closerSegment,
              specialtyOffers: c.specialtyOffers,
            },
          });
          console.log(`✓ [Startup] Session Closer créée : ${c.name} (${c.email}) — Segment: ${c.closerSegment}`);
        } else {
          // Mettre à jour le segment B2B / B2C si nécessaire sans écraser un mot de passe déjà personnalisé
          await prisma.user.update({
            where: { id: existingCloser.id },
            data: {
              name: c.name,
              closerSegment: c.closerSegment,
              ...(c.closerSegment === 'B2B_ONLY' && (!existingCloser.specialtyOffers || existingCloser.specialtyOffers.length === 0)
                ? { specialtyOffers: c.specialtyOffers }
                : {}),
            },
          });
        }
      }
    } catch {
      // Ignorer si la table n'est pas encore prête
    }
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

// Gestion de l'arrêt propre
const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];
signals.forEach((signal) => {
  process.on(signal, async () => {
    console.log(`\nArrêt du serveur (${signal})...`);
    followUpsService.stop();
    await fastify.close();
    await prisma.$disconnect();
    process.exit(0);
  });
});

bootstrap();
