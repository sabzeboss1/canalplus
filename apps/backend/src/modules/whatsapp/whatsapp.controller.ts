import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { env } from '../../config/env.js';
import { whatsAppService } from './whatsapp.service.js';
import { authenticate, requireRole } from '../../plugins/auth.js';

export async function whatsappRoutes(fastify: FastifyInstance) {
  // Webhook Evolution API
  fastify.post('/webhooks/whatsapp', async (request: FastifyRequest, reply: FastifyReply) => {
    const secret = request.headers['x-webhook-secret'];
    const remoteIp = request.ip || '';

    // Vérification de sécurité : accepter si le header secret correspond OU si la requête vient du réseau Docker interne
    const isDockerInternal = remoteIp.startsWith('172.') || remoteIp.startsWith('10.') || remoteIp === '127.0.0.1' || remoteIp === '::1';
    const secretValid = secret && secret === env.EVOLUTION_WEBHOOK_SECRET;

    if (!secretValid && !isDockerInternal) {
      console.warn(`[Webhook] Requête rejetée de ${remoteIp} - secret invalide et hors réseau Docker`);
      return reply.status(401).send({ error: 'Secret de webhook invalide' });
    }

    console.log(`[Webhook] Requête acceptée de ${remoteIp} (Docker: ${isDockerInternal}, Secret: ${!!secretValid})`);

    const body: any = request.body || {};

    // 1. Réponse 200 immédiate exigée par Evolution API
    reply.status(200).send({ received: true, status: 'queued' });

    // 2. Extraction du message en tâche de fond (ne bloque pas le webhook)
    setImmediate(async () => {
      try {
        const rawEventType = body.event || '';
        const normalizedEvent = rawEventType.toLowerCase().replace(/_/g, '.');

        // ═══════════════════════════════════════════════════════════════
        // LOG DIAGNOSTIC : afficher chaque événement reçu
        // ═══════════════════════════════════════════════════════════════
        console.log(`[Webhook] Événement reçu: type="${rawEventType || 'N/A'}", clés: ${JSON.stringify(Object.keys(body))}`);

        // GESTION des événements CONNECTION_UPDATE
        if (normalizedEvent === 'connection.update') {
          console.log(`[Webhook] CONNECTION_UPDATE:`, JSON.stringify(body.data || body));
          await whatsAppService.handleConnectionUpdate(body.data || body);
          return;
        }

        // Traitement de la synchronisation des contacts (résolution automatique LID ↔ Numéro)
        if (normalizedEvent === 'contacts.upsert' || normalizedEvent === 'contacts.update') {
          console.log(`[Webhook] Synchronisation contacts reçue (${rawEventType})`);
          await whatsAppService.handleContactsUpdate(body.data || body);
          return;
        }

        // Ignorer les événements qui ne sont pas des messages entrants
        const ignoredEvents = [
          'qrcode.updated', 'messages.update', 'messages.delete',
          'presence.update', 'chats.update', 'chats.upsert', 'chats.delete',
          'groups.update', 'groups.upsert',
          'call', 'status.instance', 'labels.edit', 'labels.association',
          'typebot.start', 'typebot.change', 'send.message',
        ];
        if (normalizedEvent && ignoredEvents.includes(normalizedEvent)) {
          console.log(`[Webhook] Événement "${rawEventType}" ignoré (non pertinent)`);
          return;
        }

        let rawPhone = '';
        let originalLid: string | undefined = undefined;
        let text = '';
        let messageType = 'text';
        let whatsappMessageId: string | undefined = undefined;
        let pushName: string | undefined = undefined;
        let fromMe = false;
        let source = 'whatsapp';
        let campaign: string | undefined = undefined;

        // Structure standard Evolution API v2 (messages.upsert)
        if (body.data) {
          const data = Array.isArray(body.data) ? body.data[0] : body.data;
          if (!data) {
            console.log('[Webhook] body.data est vide');
            return;
          }
          const key = data.key || {};
          fromMe = Boolean(key.fromMe);
          whatsappMessageId = key.id;
          rawPhone = key.remoteJid || '';

          // LOG : données clés extraites
          console.log(`[Webhook] Extraction: remoteJid="${rawPhone}", fromMe=${fromMe}, msgId="${whatsappMessageId}", pushName="${data.pushName || 'N/A'}"`);

          // RÉSOLUTION LID améliorée (5 sources de résolution par ordre de fiabilité)
          if (rawPhone.includes('@lid')) {
            originalLid = rawPhone;
            console.log(`[Webhook] LID détecté: ${rawPhone}`);
            // LOG DIAGNOSTIC COMPLET pour identifier les champs disponibles avec cette version d'Evolution API
            console.log(`[Webhook] LID DIAGNOSTIC — key:`, JSON.stringify(key));
            console.log(`[Webhook] LID DIAGNOSTIC — data.senderPn: ${data.senderPn || 'N/A'}, data.participant: ${data.participant || 'N/A'}, data.sender: ${data.sender || 'N/A'}, data.messageTimestamp: ${data.messageTimestamp || 'N/A'}`);

            // Source 1 : remoteJidAlt / senderPn — champs ajoutés par Evolution API v2.3.7+ / Baileys
            // Contient le vrai numéro de téléphone au format international (ex: "237699112233@s.whatsapp.net")
            const senderPn = key.remoteJidAlt || data.remoteJidAlt || key.senderPn || data.senderPn || data.verifiedBizName;
            if (senderPn && !senderPn.includes('@lid') && /^\d{8,15}$/.test(senderPn.replace(/\D/g, ''))) {
              rawPhone = senderPn.includes('@') ? senderPn : `${senderPn.replace(/\D/g, '')}@s.whatsapp.net`;
              console.log(`[Webhook] LID résolu via remoteJidAlt/senderPn: ${rawPhone}`);
            }
            // Source 2 : participant hint (disponible dans les groupes ou parfois en 1-à-1)
            else {
              const participantHint = key.participant || data.participant || data.sender;
              if (participantHint && participantHint.includes('@s.whatsapp.net')) {
                rawPhone = participantHint;
                console.log(`[Webhook] LID résolu via participant hint: ${rawPhone}`);
              } else {
                // Source 3-6 : résolution asynchrone via API Evolution (cache, findContacts, whatsappNumbers, fetchProfile)
                const resolvedPhone = await whatsAppService.resolveLidToPhone(rawPhone, participantHint);
                rawPhone = resolvedPhone;
                console.log(`[Webhook] LID résolu: ${rawPhone}`);
              }
            }
          }

          pushName = data.pushName;

          const rawMsg = data.message || {};
          const msg = rawMsg.ephemeralMessage?.message || rawMsg.viewOnceMessage?.message || rawMsg;
          text =
            msg.conversation ||
            msg.extendedTextMessage?.text ||
            msg.imageMessage?.caption ||
            msg.videoMessage?.caption ||
            msg.documentMessage?.caption ||
            msg.buttonsResponseMessage?.selectedDisplayText ||
            msg.listResponseMessage?.title ||
            msg.templateButtonReplyMessage?.selectedDisplayText ||
            '';

          if (msg.imageMessage) {
            messageType = 'image';
            if (!text) text = '[Image / Capture envoyée par le client]';
          } else if (msg.documentMessage) {
            messageType = 'document';
            const docName = msg.documentMessage.fileName || 'document';
            if (!text) text = `[Document envoyé : ${docName}]`;
          } else if (msg.audioMessage) {
            messageType = 'audio';
            if (!text) text = '[Message vocal envoyé par le client]';
          } else if (msg.videoMessage) {
            messageType = 'video';
            if (!text) text = '[Vidéo envoyée par le client]';
          }

          // LOG : contenu du message extrait
          console.log(`[Webhook] Message extrait: text="${text ? text.substring(0, 80) : '(vide)'}", messageKeys=${JSON.stringify(Object.keys(msg))}`);

          // Détection Facebook Ads / Instagram Ads (Click-to-WhatsApp)
          const contextInfo = msg.extendedTextMessage?.contextInfo || msg.contextInfo;
          if (contextInfo) {
            const externalAd = contextInfo.externalAdReply;
            const app = contextInfo.entryPointConversionApp; // 'FB' ou 'IG'
            if (app === 'FB' || externalAd?.sourceUrl?.includes('facebook.com') || externalAd?.advertiserName) {
              source = 'facebook_ads';
              campaign = externalAd?.title || externalAd?.body || 'campagne_facebook_ads';
            } else if (app === 'IG' || externalAd?.sourceUrl?.includes('instagram.com')) {
              source = 'instagram_ads';
              campaign = externalAd?.title || 'campagne_instagram_ads';
            } else if (externalAd) {
              source = 'paid_ads';
              campaign = externalAd.title;
            }
          }
        } else if (body.phone && body.message) {
          // Format direct pratique pour tests / simulateur
          rawPhone = body.phone;
          text = body.message;
          whatsappMessageId = body.messageId || `sim_${Date.now()}_${Math.random()}`;
          pushName = body.pushName || 'Prospect Test';
          source = body.source || 'facebook_ads';
          campaign = body.campaign || 'Campagne Facebook Ads Test';
        } else {
          // LOG : structure inattendue
          console.log(`[Webhook] Structure non reconnue, body.data=${!!body.data}, body.phone=${!!body.phone}. Corps complet:`, JSON.stringify(body).substring(0, 500));
          return;
        }

        // Ignorer les messages que nous avons nous-mêmes envoyés
        if (fromMe) {
          console.log(`[Webhook] Message fromMe=true ignoré (message sortant)`);
          return;
        }

        if (!rawPhone || !text) {
          console.log(`[Webhook] Message ignoré: rawPhone="${rawPhone || '(vide)'}", text="${text ? text.substring(0, 50) : '(vide)'}"`);
          return;
        }

        console.log(`[Webhook] ✓ Traitement du message de ${rawPhone}: "${text.substring(0, 80)}"`);

        await whatsAppService.handleInboundMessage({
          rawPhone,
          whatsappLid: originalLid,
          text,
          whatsappMessageId,
          pushName,
          messageType,
          source,
          campaign,
        });
      } catch (err) {
        console.error('[Webhook WhatsApp] Erreur lors du traitement asynchrone:', err);
      }
    });
  });

  // Routes d'administration de l'instance WhatsApp
  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook('preHandler', authenticate);

    // État de l'instance WhatsApp (lecture seule accessible aux closers et admins)
    protectedRoutes.get('/api/whatsapp/status', async (_request: FastifyRequest, reply: FastifyReply) => {
      const status = await whatsAppService.getInstanceStatus();
      return reply.send(status);
    });

    // Demande de connexion QR Code (Admin uniquement)
    protectedRoutes.post(
      '/api/whatsapp/connect',
      { preHandler: [requireRole(['admin'])] },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const host = request.headers.origin || request.headers.host;
        const baseUrl = host ? (host.startsWith('http') ? host : `https://${host}`) : undefined;
        const result = await whatsAppService.connectInstance(baseUrl);
        return reply.send(result);
      }
    );

    // Déconnexion de l'instance (Admin uniquement — un closer ne peut jamais déconnecter WhatsApp)
    protectedRoutes.post(
      '/api/whatsapp/disconnect',
      { preHandler: [requireRole(['admin'])] },
      async (_request: FastifyRequest, reply: FastifyReply) => {
        const result = await whatsAppService.disconnectInstance();
        return reply.send(result);
      }
    );

    // Forcer la reconfiguration du webhook (Admin uniquement)
    protectedRoutes.post(
      '/api/whatsapp/fix-webhook',
      { preHandler: [requireRole(['admin'])] },
      async (_request: FastifyRequest, reply: FastifyReply) => {
        const ok = await whatsAppService.ensureWebhookConfigured();
        return reply.send({
          success: ok,
          webhookUrl: 'http://backend:3001/webhooks/whatsapp',
          message: ok
            ? 'Webhook reconfiguré avec succès vers le backend Docker interne.'
            : 'Échec de la reconfiguration du webhook. Vérifiez les logs.',
        });
      }
    );

    // Diagnostic du webhook actuel (Admin uniquement)
    protectedRoutes.get(
      '/api/whatsapp/debug-webhook',
      { preHandler: [requireRole(['admin'])] },
      async (_request: FastifyRequest, reply: FastifyReply) => {
      try {
        const axios = (await import('axios')).default;
        const res = await axios.get(
          `${env.EVOLUTION_API_URL}/webhook/find/${env.EVOLUTION_INSTANCE_NAME}`,
          {
            headers: { apikey: env.EVOLUTION_API_KEY },
            timeout: 5000,
          }
        );
        return reply.send({ webhook: res.data });
      } catch (err: any) {
        return reply.send({ error: err?.response?.data || err.message });
      }
    });
  });
}
