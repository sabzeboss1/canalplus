import axios from 'axios';
import { prisma } from '../../plugins/prisma.js';
import { env } from '../../config/env.js';
import { agentService } from '../agent/agent.service.js';
import { computeScore } from '../scoring/scoring.service.js';
import { enqueueHubspotSync } from '../../queues/message.queue.js';
import { isValidPhoneNumber } from '../hubspot/hubspot.service.js';
import { emitLeadAlert, emitLeadUpdated, emitNewMessage } from '../../plugins/socketio.js';
import { catalogService } from '../catalog/catalog.service.js';
import { closingService } from '../leads/closing.service.js';

export class WhatsAppService {
  /**
   * Cache LID → Phone pour éviter des appels API répétés.
   * Les Linked IDs (format @lid) sont une particularité de WhatsApp Business / Baileys
   * où le numéro réel n'est pas directement dans le JID.
   */
  private lidCache = new Map<string, string>();
  private recentInboundDedup = new Map<string, number>();

  /**
   * Nettoie et normalise le numéro de téléphone WhatsApp
   * ex: 237699112233@s.whatsapp.net -> +237699112233
   */
  public normalizePhone(jid: string): string {
    if (jid.includes('@lid')) {
      // Vérifier le cache LID
      const cached = this.lidCache.get(jid);
      if (cached) {
        return cached;
      }
      // Si pas en cache, on garde le JID brut pour routage (sera résolu async)
      return jid;
    }
    let digits = jid.split('@')[0].replace(/\D/g, '');
    // Si format local français (10 chiffres commençant par 06 ou 07) -> +336...
    if ((digits.startsWith('06') || digits.startsWith('07')) && digits.length === 10) {
      digits = '33' + digits.substring(1);
    }
    // Si format local camerounais (9 chiffres commençant par 6) -> +2376...
    if (digits.startsWith('6') && digits.length === 9) {
      digits = '237' + digits;
    }
    return `+${digits}`;
  }

  private isValidE164Digits(digits: string): boolean {
    // Un vrai numéro WhatsApp international a entre 9 et 15 chiffres et ne commence JAMAIS par 00 ou 0
    return /^\d{9,15}$/.test(digits) && !digits.startsWith('0');
  }

  /**
   * Tente d'extraire un numéro de téléphone réel (Cameroun ou International) depuis un texte.
   */
  public extractPhoneNumberFromText(text: string): string | null {
    if (!text) return null;
    // Format camerounais : 6XXXXXXXX ou 2376XXXXXXXX ou +2376XXXXXXXX
    const cameroonMatch = text.match(/(?:\+?237\s*)?([6][5-9]\d{7})\b/);
    if (cameroonMatch && cameroonMatch[1]) {
      return `+237${cameroonMatch[1]}`;
    }
    // Format international E.164 (+33..., etc.)
    const intlMatch = text.match(/\+(?:[1-9]\d{0,2})[\s.-]?\d{2,4}[\s.-]?\d{2,4}[\s.-]?\d{2,4}/);
    if (intlMatch) {
      const digits = intlMatch[0].replace(/\D/g, '');
      if (digits.length >= 8 && digits.length <= 15) {
        return `+${digits}`;
      }
    }
    return null;
  }

  /**
   * Résout un LID (Linked ID) vers un vrai numéro de téléphone via l'API Evolution.
   * Utilise un cache en mémoire pour éviter les appels répétés.
   * 
   * Si aucun vrai numéro international n'est trouvé, CONSERVE LE JID LID NATIF.
   * WhatsApp et Evolution API savent délivrer les messages directement sur un JID LID (@lid) !
   */
  public async resolveLidToPhone(lid: string, participantHint?: string): Promise<string> {
    // 1. Cache (invalider si c'était un ancien numéro corrompu commençant par +000)
    const cached = this.lidCache.get(lid);
    if (cached) {
      if (cached.includes('@lid')) {
        return cached;
      }
      const digits = cached.replace(/\D/g, '');
      if (this.isValidE164Digits(digits)) {
        console.log(`[LID Cache] Résolu depuis le cache: ${lid} → ${cached}`);
        return cached;
      } else {
        console.log(`[LID Cache] Entrée corrompue invalidée: ${lid} → ${cached}`);
        this.lidCache.delete(lid);
      }
    }

    // 2. Indice du webhook (participant ou sender avec @s.whatsapp.net)
    if (participantHint && participantHint.includes('@s.whatsapp.net')) {
      const hintDigits = participantHint.split('@')[0].replace(/\D/g, '');
      if (this.isValidE164Digits(hintDigits)) {
        const phone = this.normalizePhone(participantHint);
        this.lidCache.set(lid, phone);
        console.log(`[LID Résolution] Via participant hint: ${lid} → ${phone}`);
        return phone;
      }
    }

    // 3. Tenter via l'API Evolution findContacts avec remoteJid
    try {
      const res = await axios.post(
        `${env.EVOLUTION_API_URL}/chat/findContacts/${env.EVOLUTION_INSTANCE_NAME}`,
        { where: { remoteJid: lid } },
        {
          headers: {
            apikey: env.EVOLUTION_API_KEY,
            'Content-Type': 'application/json',
          },
          timeout: 4000,
        }
      );

      const contacts = res.data;
      if (Array.isArray(contacts) && contacts.length > 0) {
        const contact = contacts[0];
        const candidateNumber = contact.number || (contact.id?.includes('@s.whatsapp.net') ? contact.id.split('@')[0] : null);
        if (candidateNumber) {
          const digits = candidateNumber.replace(/\D/g, '');
          if (this.isValidE164Digits(digits)) {
            const phone = this.normalizePhone(candidateNumber);
            this.lidCache.set(lid, phone);
            console.log(`[LID Résolution] Via API Evolution findContacts (remoteJid): ${lid} → ${phone}`);
            return phone;
          }
        }
      }
    } catch (err: any) {
      console.warn(`[LID Résolution] API Evolution findContacts non disponible: ${err.message}`);
    }

    // 4. Tenter via l'API Evolution whatsappNumbers
    try {
      const res = await axios.post(
        `${env.EVOLUTION_API_URL}/chat/whatsappNumbers/${env.EVOLUTION_INSTANCE_NAME}`,
        { numbers: [lid] },
        {
          headers: {
            apikey: env.EVOLUTION_API_KEY,
            'Content-Type': 'application/json',
          },
          timeout: 4000,
        }
      );
      if (Array.isArray(res.data) && res.data.length > 0) {
        const item = res.data[0];
        const candidate = item.jid || item.number;
        if (candidate && candidate.includes('@s.whatsapp.net')) {
          const phone = this.normalizePhone(candidate);
          this.lidCache.set(lid, phone);
          console.log(`[LID Résolution] Via whatsappNumbers: ${lid} → ${phone}`);
          return phone;
        }
      }
    } catch {
      // Ignorer
    }

    // 5. Tenter via l'endpoint fetchProfile du contact
    try {
      const res = await axios.post(
        `${env.EVOLUTION_API_URL}/chat/fetchProfile/${env.EVOLUTION_INSTANCE_NAME}`,
        { number: lid },
        {
          headers: {
            apikey: env.EVOLUTION_API_KEY,
            'Content-Type': 'application/json',
          },
          timeout: 4000,
        }
      );

      if (res.data?.number) {
        const digits = res.data.number.replace(/\D/g, '');
        if (this.isValidE164Digits(digits)) {
          const phone = this.normalizePhone(res.data.number);
          this.lidCache.set(lid, phone);
          console.log(`[LID Résolution] Via fetchProfile: ${lid} → ${phone}`);
          return phone;
        }
      }
    } catch (err: any) {
      console.warn(`[LID Résolution] fetchProfile non disponible: ${err.message}`);
    }

    // 6. Fallback CRUCIAL: GARDER LE JID LID TEL QUEL !
    // Evolution API route parfaitement les messages directement vers l'identifiant LID.
    console.log(`[LID Résolution] Numéro téléphonique non exposé, utilisation du JID LID natif : ${lid}`);
    this.lidCache.set(lid, lid);
    return lid;
  }

  /**
   * Traite les événements de mise à jour des contacts Evolution API (contacts.upsert / contacts.update)
   * afin de détecter automatiquement la correspondance LID ↔ Vrai Numéro de Téléphone.
   */
  public async handleContactsUpdate(contactsData: any): Promise<void> {
    try {
      const contacts = Array.isArray(contactsData) ? contactsData : [contactsData];
      for (const c of contacts) {
        if (!c) continue;
        const lid = c.lid || (c.remoteJid?.includes('@lid') ? c.remoteJid : null) || (c.id?.includes('@lid') ? c.id : null);
        const phoneJid = c.id?.includes('@s.whatsapp.net') ? c.id : c.remoteJid?.includes('@s.whatsapp.net') ? c.remoteJid : null;
        const candidateNumber = c.number || (phoneJid ? phoneJid.split('@')[0] : null);

        if (lid && candidateNumber) {
          const digits = candidateNumber.replace(/\D/g, '');
          if (this.isValidE164Digits(digits)) {
            const formattedPhone = this.normalizePhone(candidateNumber);
            this.lidCache.set(lid, formattedPhone);
            console.log(`[LID Contacts Sync] Correspondance établie: ${lid} → ${formattedPhone}`);

            // Rechercher si un lead existe avec cet identifiant LID
            const existingLead = await prisma.lead.findUnique({
              where: { phone: lid },
            });

            if (existingLead && (!existingLead.realPhone || existingLead.realPhone !== formattedPhone)) {
              console.log(`[LID Contacts Sync] Mise à jour du lead ${existingLead.id} avec le vrai numéro ${formattedPhone}`);
              const updated = await prisma.lead.update({
                where: { id: existingLead.id },
                data: {
                  realPhone: formattedPhone,
                  whatsappLid: lid,
                },
              });
              emitLeadUpdated(updated);
              await enqueueHubspotSync({ leadId: updated.id });
            }
          }
        }
      }
    } catch (err: any) {
      console.warn(`[LID Contacts Sync] Erreur lors du traitement contacts: ${err.message}`);
    }
  }

  /**
   * Envoie un message WhatsApp via l'API Evolution
   */
  public async sendWhatsAppMessage(phone: string, text: string, opts?: { typingDelayMs?: number }): Promise<any> {
    // Si c'est un @lid, envoyer le JID complet. Sinon, envoyer le numéro nettoyé.
    let target = phone.includes('@lid')
      ? phone
      : phone.includes('@s.whatsapp.net')
        ? phone.split('@')[0].replace(/[^\d]/g, '')
        : phone.replace(/[^\d]/g, '');

    // Conversion automatique indicatif si nécessaire :
    // Si format français local (10 chiffres commençant par 06 ou 07) -> 336... / 337...
    if ((target.startsWith('06') || target.startsWith('07')) && target.length === 10) {
      target = '33' + target.substring(1);
    }
    // Si format camerounais local (9 chiffres commençant par 6) -> 2376...
    if (target.startsWith('6') && target.length === 9) {
      target = '237' + target;
    }

    // Validation minimale : un numéro WhatsApp doit comporter au moins 8 chiffres (sauf si JID LID)
    if (!target.includes('@lid') && target.length < 8) {
      console.warn(
        `⚠ [WhatsApp API] Numéro "${phone}" incomplet ou non valide (${target.length} chiffres). Envoi WhatsApp annulé (le message reste visible dans l'interface).`
      );
      return { simulated: true, message: `Numéro trop court (${target}), envoi WhatsApp annulé`, error: 'Invalid phone length' };
    }

    const url = `${env.EVOLUTION_API_URL}/message/sendText/${env.EVOLUTION_INSTANCE_NAME}`;

    try {
      console.log(`[WhatsApp API] Envoi message sortant à ${target}...`);
      const payload: any = {
        number: target,
        text: text,
        textMessage: {
          text,
        },
      };
      // Simulation de saisie "en train d'écrire..." (comportement humain, réduit le risque anti-spam)
      // `delay` = Evolution API v2, `options` = Evolution API v1
      if (opts?.typingDelayMs && opts.typingDelayMs > 0) {
        payload.delay = opts.typingDelayMs;
        payload.options = { delay: opts.typingDelayMs, presence: 'composing' };
      }
      const response = await axios.post(
        url,
        payload,
        {
          headers: {
            apikey: env.EVOLUTION_API_KEY,
            'Content-Type': 'application/json',
          },
          timeout: 10000 + (opts?.typingDelayMs || 0),
        }
      );
      console.log(`✓ [WhatsApp API] Réponse délivrée à ${target}:`, JSON.stringify(response.data));
      return response.data;
    } catch (err: any) {
      console.error(
        `✗ [WhatsApp API] Échec envoi à ${phone}:`,
        JSON.stringify(err.response?.data || err.message)
      );
      return { simulated: true, message: 'Message enregistré localement', error: err.message };
    }
  }

  /**
   * Vérifie si un numéro est enregistré sur WhatsApp via Evolution API (/chat/whatsappNumbers).
   * Retourne 'exists' | 'not_found' | 'unknown' (si API indisponible ou @lid).
   */
  public async verifyWhatsAppNumber(phone: string): Promise<'exists' | 'not_found' | 'unknown'> {
    if (!phone || phone.includes('@lid')) return 'unknown';
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8) return 'not_found';

    try {
      const res = await axios.post(
        `${env.EVOLUTION_API_URL}/chat/whatsappNumbers/${env.EVOLUTION_INSTANCE_NAME}`,
        { numbers: [digits] },
        {
          headers: {
            apikey: env.EVOLUTION_API_KEY,
            'Content-Type': 'application/json',
          },
          timeout: 5000,
        }
      );
      if (Array.isArray(res.data) && res.data.length > 0) {
        const entry = res.data[0];
        if (entry?.exists === true) return 'exists';
        if (entry?.exists === false) return 'not_found';
      }
      return 'unknown';
    } catch {
      return 'unknown';
    }
  }

  /**
   * Traitement d'un message entrant reçu par Webhook
   */
  public async handleInboundMessage(params: {
    rawPhone: string;
    whatsappLid?: string;
    text: string;
    whatsappMessageId?: string;
    pushName?: string;
    messageType?: string;
    source?: string;
    campaign?: string;
  }) {
    const { rawPhone, whatsappLid, text, whatsappMessageId, pushName, messageType = 'text', source = 'whatsapp', campaign } = params;
    const phone = this.normalizePhone(rawPhone);

    // 0a. Verrou anti-doublon temps réel (évite les doubles webhooks concurrents @lid / @s.whatsapp.net)
    const nowMs = Date.now();
    for (const [k, ts] of this.recentInboundDedup.entries()) {
      if (nowMs - ts > 30_000) this.recentInboundDedup.delete(k);
    }
    const contentDedupKey = `msg:${phone}:${text.trim().toLowerCase()}`;
    const idDedupKey = whatsappMessageId ? `id:${whatsappMessageId}` : null;
    if (
      (idDedupKey && this.recentInboundDedup.has(idDedupKey)) ||
      (this.recentInboundDedup.has(contentDedupKey) && nowMs - (this.recentInboundDedup.get(contentDedupKey) || 0) < 8000)
    ) {
      console.log(`[Anti-doublon] Webhook concurrent/dupliqué ignoré pour ${phone} (${whatsappMessageId || 'no-id'}).`);
      return { duplicate: true };
    }
    if (idDedupKey) this.recentInboundDedup.set(idDedupKey, nowMs);
    this.recentInboundDedup.set(contentDedupKey, nowMs);

    // 0b. Anti-doublon base (Message + CanalMessage)
    if (whatsappMessageId) {
      const [existingLeadMsg, existingCanalMsg] = await Promise.all([
        prisma.message.findUnique({ where: { whatsappMessageId } }),
        prisma.canalMessage.findUnique({ where: { whatsappMessageId } }).catch(() => null),
      ]);
      if (existingLeadMsg || existingCanalMsg) {
        console.log(`[Anti-doublon] Message ${whatsappMessageId} déjà traité, ignoré.`);
        return { duplicate: true };
      }
    }

    // 0b-bis. Routage prioritaire vers le module Avis Google / Trustpilot si le client répond à une prise de température
    try {
      const { reviewsService } = await import('../reviews/reviews.service.js');
      const reviewRes = await reviewsService.handleInboundReviewReply({
        phone,
        whatsappLid,
        text,
      });
      if (reviewRes.handled) {
        return { duplicate: false, processedByAI: false, handledByReviews: true, sentiment: reviewRes.sentiment };
      }
    } catch (err: any) {
      if (!String(err?.message || '').includes('does not exist')) {
        console.warn('[WhatsApp -> Avis] Erreur routage avis:', err?.message || err);
      }
    }

    // 0c. Routage Canal+ (prioritaire, et exclusif si CANAL_ONLY_MODE !== 'false')
    const canalOnlyMode = env.CANAL_ONLY_MODE !== 'false';
    try {
      const { subscriptionsService } = await import('../subscriptions/subscriptions.service.js');
      const canalRes = await subscriptionsService.handleSubscriberInbound({
        phone,
        whatsappLid,
        pushName,
        text,
        whatsappMessageId,
        createIfMissing: canalOnlyMode,
        handleOutsideWindow: canalOnlyMode,
      });
      if (canalRes.handled || canalOnlyMode) {
        return { duplicate: false, processedByAI: false, handledByCanalPlus: true, intent: canalRes.intent };
      }
    } catch (err: any) {
      // Ne bloque jamais le flux standard si la table Canal+ n'est pas encore initialisée
      if (!String(err?.message || '').includes('does not exist')) {
        console.warn('[WhatsApp -> Canal+] Erreur routage abonné:', err?.message || err);
      }
      if (canalOnlyMode) {
        return { duplicate: false, processedByAI: false, handledByCanalPlus: false };
      }
    }

    // 2. Récupérer ou créer le lead
    let lead = await prisma.lead.findUnique({
      where: { phone },
    });

    if (!lead) {
      // Décomposition sommaire du nom si fourni par WhatsApp
      let firstName = pushName || 'Prospect';
      let lastName = '';
      if (pushName && pushName.includes(' ')) {
        const parts = pushName.split(' ');
        firstName = parts[0];
        lastName = parts.slice(1).join(' ');
      }

      const isLid = phone.includes('@lid');
      const detectedPhone = this.extractPhoneNumberFromText(text);

      lead = await prisma.lead.create({
        data: {
          phone,
          realPhone: !isLid ? phone : detectedPhone,
          whatsappLid: isLid ? phone : null,
          firstName,
          lastName,
          source,
          campaign,
          conversationStage: 'NEW_CONTACT',
          customerType: 'Inconnu',
          purchaseIntent: 'information',
          interactionLevel: 'repond_peu',
          qualificationScore: 10,
          leadStatus: 'Prospect froid',
          nextStep: 'Nurturing',
        },
      });
      // NOTE : Aucun dispatch vers un closer à la création (score 10/100).
      // Le processus de dispatch et de tâche d'appel ne démarre qu'à partir de 30/100 après qualification IA.
    } else {
      // Si le lead n'avait pas de vrai numéro et que l'utilisateur le fournit dans son message
      const detectedPhone = this.extractPhoneNumberFromText(text);
      if (detectedPhone && !lead.realPhone) {
        console.log(`[WhatsApp] Numéro détecté dans le message entrant pour ${lead.id}: ${detectedPhone}`);
        lead = await prisma.lead.update({
          where: { id: lead.id },
          data: { realPhone: detectedPhone },
        });
        emitLeadUpdated(lead);
        await enqueueHubspotSync({ leadId: lead.id });
      }

      if (source !== 'whatsapp' && lead.source === 'whatsapp') {
        // Mettre à jour la source si le prospect provient d'une campagne spécifique
        lead = await prisma.lead.update({
          where: { id: lead.id },
          data: {
            source,
            campaign: campaign || lead.campaign,
          },
        });
      }
    }

    // 3. Gestion du TTL d'inactivité de session (Anti-blocage / Context Reset)
    // Si le prospect n'a pas échangé depuis plus de SESSION_TTL_MINUTES (défaut: 120 min),
    // la session précédente est expirée : on réinitialise l'intention et l'offre en cours.
    const lastMessage = await prisma.message.findFirst({
      where: { leadId: lead.id },
      orderBy: { createdAt: 'desc' },
    });

    const sessionTtlMinutes = env.SESSION_TTL_MINUTES || 120;
    const sessionTtlMs = sessionTtlMinutes * 60 * 1000;
    const isSessionExpired = lastMessage
      ? Date.now() - lastMessage.createdAt.getTime() > sessionTtlMs
      : false;

    if (isSessionExpired) {
      const minutesInactive = Math.round(
        (Date.now() - lastMessage!.createdAt.getTime()) / 60000
      );
      console.log(
        `[WhatsAppService] ⏱️ Expiration de session pour ${phone} (${minutesInactive} min d'inactivité > ${sessionTtlMinutes} min TTL). Réinitialisation de la mémoire et du contexte prospect.`
      );

      // Réinitialiser uniquement le CONTEXTE CONVERSATIONNEL (étape, intention, objections).
      // Les critères commerciaux (offre, prix, participants, date, budget, score) sont CONSERVÉS
      // en base pour l'équipe de closing et les relances ; ils sont simplement masqués à l'IA
      // pour ce nouveau tour (voir freshSession) afin d'éviter tout blocage sur un ancien sujet.
      lead = await prisma.lead.update({
        where: { id: lead.id },
        data: {
          conversationStage: 'NEW_CONTACT',
          intent: null,
          purchaseIntent: 'information',
          objections: [],
        },
      });
      emitLeadUpdated(lead);
    }

    // 4. Enregistrer le message entrant (avec protection contre doublon concurrent P2002 sur whatsappMessageId)
    let inboundMessage: any;
    try {
      inboundMessage = await prisma.message.create({
        data: {
          leadId: lead.id,
          direction: 'inbound',
          content: text,
          messageType,
          whatsappMessageId: whatsappMessageId || undefined,
        },
      });
    } catch (createErr: any) {
      if (createErr?.code === 'P2002' && whatsappMessageId) {
        console.log(`[Anti-doublon concurrent] Message ${whatsappMessageId} déjà inséré en parallèle, ignoré.`);
        return { duplicate: true };
      }
      throw createErr;
    }

    // Le prospect a répondu : on remet à zéro le compteur de relances et on annule les relances
    // automatiques en attente (inutile de relancer quelqu'un qui vient d'écrire).
    lead = await prisma.lead.update({
      where: { id: lead.id },
      data: { lastInboundAt: new Date(), followUpCount: 0 },
    });
    await prisma.followUp
      .updateMany({
        where: { leadId: lead.id, status: 'pending', type: 'auto' },
        data: { status: 'cancelled', error: 'Le prospect a répondu' },
      })
      .catch(() => undefined);

    emitNewMessage(inboundMessage, lead);

    // 4bis. Désinscription / réinscription aux relances (STOP / START) — obligatoire pour ne pas être signalé
    const optCommand = this.detectOptCommand(text);
    if (optCommand) {
      const isStop = optCommand === 'stop';
      const reply = isStop
        ? "C'est bien noté ✅ Vous ne recevrez plus de relances de notre part. Si vous souhaitez reprendre contact, écrivez simplement *START* ou posez-nous votre question à tout moment. Belle journée !"
        : '✅ Parfait, vous êtes de nouveau inscrit(e). Comment pouvons-nous vous aider pour votre prochain séjour au Cameroun ?';

      const updatedLead = await prisma.lead.update({
        where: { id: lead.id },
        data: isStop
          ? { optOut: true, optOutAt: new Date(), lastOutboundAt: new Date() }
          : { optOut: false, optOutAt: null, lastOutboundAt: new Date() },
      });
      if (isStop) {
        await prisma.followUp
          .updateMany({
            where: { leadId: lead.id, status: 'pending' },
            data: { status: 'cancelled', error: 'Désinscription STOP' },
          })
          .catch(() => undefined);
      }
      await prisma.auditLog.create({
        data: { actorId: 'system', action: isStop ? 'lead.opt_out' : 'lead.opt_in', entityId: lead.id, metadata: { text } },
      });

      const outboundMessage = await prisma.message.create({
        data: { leadId: lead.id, direction: 'outbound', content: reply, messageType: 'text' },
      });
      await this.sendWhatsAppMessage(phone, reply);
      emitNewMessage(outboundMessage, updatedLead);
      emitLeadUpdated(updatedLead);
      return { duplicate: false, processedByAI: false };
    }

    // 4. Commande de réinitialisation directe par l'utilisateur (utile pour les tests)
    const cleanLower = text.trim().toLowerCase();
    if (cleanLower === 'reset' || cleanLower === 'recommencer' || cleanLower === 'menu' || cleanLower === '/reset') {
      const resetReply = "🔄 *Conversation réinitialisée !*\n\nBonjour et bienvenue chez Inside Cameroon Tourism ! 🇨🇲\n\nComment pouvons-nous vous accompagner aujourd'hui ?";

      const updatedLead = await prisma.lead.update({
        where: { id: lead.id },
        data: {
          conversationStage: 'DISCOVERY',
          participantsCount: null,
          preferredDate: null,
          budget: null,
          customerType: 'Particulier',
          isB2B: false,
          isVip: false,
          recommendedOffer: null,
          productIdentified: false,
          purchaseIntent: 'information',
          qualificationScore: 10,
          leadStatus: 'Nouveau',
          nextStep: 'Qualification',
          aiDisabled: false,
        },
      });

      const outboundMessage = await prisma.message.create({
        data: {
          leadId: lead.id,
          direction: 'outbound',
          content: resetReply,
          messageType: 'text',
        },
      });

      await this.sendWhatsAppMessage(phone, resetReply);
      emitNewMessage(outboundMessage, updatedLead);
      emitLeadUpdated(updatedLead);
      return { duplicate: false, processedByAI: true };
    }

    // 5. Si l'humain a pris la main, ne pas faire répondre l'IA
    if (lead.aiDisabled) {
      console.log(`[WhatsApp] Lead ${lead.phone} en prise de main humaine: réponse IA suspendue.`);
      return { duplicate: false, processedByAI: false };
    }

    // 6. Exécution du workflow IA
    await this.processLeadThroughAI({
      leadId: lead.id,
      inboundText: text,
      phone,
      freshSession: isSessionExpired,
    });

    return { duplicate: false, processedByAI: true };
  }

  /**
   * Détecte une commande explicite de désinscription (STOP) ou réinscription (START).
   * Correspondance stricte sur le message entier pour éviter les faux positifs.
   */
  public detectOptCommand(text: string): 'stop' | 'start' | null {
    const t = (text || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[.!?\s]+$/g, '');
    if (
      /^(stop|stopp?er|arret|arreter|stop relances?|(me |se )?desabonner|desinscription|unsubscribe|ne plus me contacter)$/.test(
        t
      )
    ) {
      return 'stop';
    }
    if (/^(start|reprendre|(me |se )?reabonner)$/.test(t)) {
      return 'start';
    }
    return null;
  }

  /**
   * Récupère l'historique des messages appartenant à la session active en cours.
   * Si une interruption d'inactivité supérieure au TTL (SESSION_TTL_MINUTES, défaut 120m) est détectée,
   * tous les messages antérieurs à cette coupure sont ignorés pour éviter toute pollution de contexte.
   */
  public async getActiveSessionMessages(
    leadId: string,
    currentInboundText?: string
  ): Promise<Array<{ role: 'user' | 'assistant'; content: string }>> {
    const sessionTtlMinutes = env.SESSION_TTL_MINUTES || 120;
    const ttlMs = sessionTtlMinutes * 60 * 1000;

    // Récupérer les 30 derniers messages du plus récent au plus ancien
    const recentMessages = await prisma.message.findMany({
      where: { leadId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    if (recentMessages.length === 0) return [];

    // Détecter la coupure d'inactivité de session OU un changement récent de prompt actif / reset
    const sessionMessages: typeof recentMessages = [];
    let previousTime = Date.now();
    const promptCutoffMs = agentService.getPromptSwitchCutoffMs();

    for (const msg of recentMessages) {
      const msgTime = msg.createdAt.getTime();
      // Si un nouveau prompt a été activé après ce message, ignorer les anciens messages générés par le prompt désactivé
      if (promptCutoffMs > 0 && msgTime < promptCutoffMs) {
        break;
      }
      // Si l'écart temporel entre deux messages consécutifs dépasse le TTL, on coupe
      if (previousTime - msgTime > ttlMs && sessionMessages.length > 0) {
        break;
      }
      sessionMessages.push(msg);
      // Si on rencontre un message de réinitialisation ("Conversation réinitialisée"), on ne remonte pas avant
      if (msg.direction === 'outbound' && msg.content.includes('Conversation réinitialisée')) {
        break;
      }
      previousTime = msgTime;
    }

    // Remettre dans l'ordre chronologique (du plus ancien au plus récent)
    sessionMessages.reverse();

    // Exclure le tout dernier message s'il correspond au message entrant actuel
    // (car l'agent IA l'ajoute directement comme message utilisateur courant)
    if (
      currentInboundText &&
      sessionMessages.length > 0 &&
      sessionMessages[sessionMessages.length - 1].direction === 'inbound' &&
      sessionMessages[sessionMessages.length - 1].content.trim() === currentInboundText.trim()
    ) {
      sessionMessages.pop();
    }

    return sessionMessages.map((m) => ({
      role: (m.direction === 'inbound' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: m.content,
    }));
  }

  /**
   * Traitement du message par l'agent IA, scoring et synchronisations
   */
  public async processLeadThroughAI(data: { leadId: string; inboundText: string; phone: string; freshSession?: boolean }) {
    const { leadId, inboundText, phone, freshSession } = data;

    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
    });

    if (!lead) return;

    // Historique formaté limité à la session active courante (anti-pollution de contexte)
    const history = await this.getActiveSessionMessages(lead.id, inboundText);

    console.log(
      `[WhatsAppService] 🧠 Traitement IA pour ${phone} — Historique session active: ${history.length} messages (TTL: ${env.SESSION_TTL_MINUTES || 120} min)`
    );

    // Nouvelle session après inactivité OU après un changement de prompt actif :
    // on masque à l'IA les critères de l'ancienne session/prompt pour éviter tout mélange entre prompt activé et désactivé.
    const promptCutoffMs = agentService.getPromptSwitchCutoffMs();
    const hadPromptSwitchSinceLastUpdate =
      promptCutoffMs > 0 && lead.updatedAt && lead.updatedAt.getTime() < promptCutoffMs;

    const leadContextForAI =
      freshSession || hadPromptSwitchSinceLastUpdate || history.length === 0
        ? {
          ...lead,
          need: null,
          recommendedOffer: null,
          quotedPrice: null,
          estimatedAmount: null,
          preferredDate: null,
          participantsCount: null,
          budget: null,
        }
        : lead;

    // Appel Agent IA
    const aiOutput = await agentService.qualifyMessage({
      inboundText,
      senderPhone: phone,
      conversationHistory: history,
      existingLeadData: leadContextForAI,
    });

    // Nettoyage de sécurité: si le nombre de participants en base était anormal (ex: 600 issu du bug budget), le corriger
    // Également, ne jamais inventer participants_count = 1 sur un tout premier message générique ("Bonjour ! Puis-je en savoir plus...")
    const isGenericFirstGreeting =
      history.length === 0 &&
      !/\b(\d+|seul|solo|couple|famille|groupe|personnes?|pers|pax|enfants?|adultes?)\b/i.test(inboundText);

    const rawParticipants = isGenericFirstGreeting ? null : aiOutput.participants_count;
    const cleanParticipants =
      rawParticipants !== undefined && rawParticipants !== null
        ? rawParticipants
        : leadContextForAI.participantsCount && leadContextForAI.participantsCount < 150
          ? leadContextForAI.participantsCount
          : null;

    aiOutput.participants_count = cleanParticipants;

    // Règle métier ICT :
    // - Tant que le prospect n'a PAS donné au moins le nom du produit/offre qui l'intéresse (ni date, ni participants, ni budget),
    //   il reste à 10/100 (10% - Prospect froid en Nurturing), JAMAIS 20%.
    // - Dès qu'il donne au moins le nom du produit/offre qui l'intéresse, il passe à 20/100 (20%) minimum.
    const effectiveRecommendedOffer =
      (aiOutput.recommended_offer && aiOutput.recommended_offer.trim()) ||
      (leadContextForAI.recommendedOffer && leadContextForAI.recommendedOffer.trim()) ||
      null;
    const hasIdentifiedProduct = Boolean(effectiveRecommendedOffer);
    const hasQualificationDetails = Boolean(
      cleanParticipants ||
        aiOutput.preferred_date ||
        leadContextForAI.preferredDate ||
        aiOutput.budget ||
        leadContextForAI.budget ||
        aiOutput.is_b2b ||
        aiOutput.is_vip
    );

    if (!hasIdentifiedProduct && !hasQualificationDetails) {
      // Prospect 100% froid qui n'a pas encore choisi d'offre -> Score strict 10/100 (Nurturing)
      aiOutput.product_identified = false;
      aiOutput.recommended_offer = null;
      aiOutput.customer_type = 'Inconnu';
      aiOutput.interaction_level = 'repond_peu';
      aiOutput.purchase_intent = 'information';
      aiOutput.custom_request = false;
    } else if (hasIdentifiedProduct) {
      // Le prospect a donné au moins le nom du produit qui l'intéresse -> Score minimum 20/100
      aiOutput.product_identified = true;
      aiOutput.recommended_offer = effectiveRecommendedOffer;
      if (!aiOutput.customer_type || aiOutput.customer_type === 'Inconnu') {
        aiOutput.customer_type = 'Particulier';
      }
      if (aiOutput.interaction_level === 'repond_peu') {
        aiOutput.interaction_level = 'dialogue_actif';
      }
      // Éviter qu'un prospect froid à 20% qui choisit simplement "Découvrir le Cameroun : séjours et circuits sur mesure"
      // ne soit routé prématurément en "Conseiller humain" avant d'avoir donné ses dates/participants
      if (!hasQualificationDetails && !aiOutput.is_b2b && !aiOutput.is_vip) {
        aiOutput.custom_request = false;
      }
    }

    // Calcul du score et du routage selon la logique n8n d'origine
    const scoreResult = computeScore(aiOutput);

    // Détection d'un vrai numéro de téléphone (soit extrait par l'IA, soit par regex dans le texte)
    let extractedPhone: string | null = null;
    if (aiOutput.phone && !aiOutput.phone.includes('@lid')) {
      const normalized = this.normalizePhone(aiOutput.phone);
      if (isValidPhoneNumber(normalized)) {
        extractedPhone = normalized;
      }
    }
    if (!extractedPhone) {
      extractedPhone = this.extractPhoneNumberFromText(inboundText);
    }
    const effectiveRealPhone = extractedPhone || lead.realPhone;

    // Mise à jour du Lead
    const updatedLead = await prisma.lead.update({
      where: { id: leadId },
      data: {
        conversationStage: aiOutput.conversation_stage,
        intent: aiOutput.intent,
        customerType: aiOutput.customer_type,
        need: aiOutput.need || lead.need,
        participantsCount: cleanParticipants,
        preferredDate: aiOutput.preferred_date || lead.preferredDate,
        budget: aiOutput.budget || lead.budget,
        recommendedOffer: aiOutput.recommended_offer || lead.recommendedOffer,
        quotedPrice: aiOutput.quoted_price || lead.quotedPrice,
        estimatedAmount: aiOutput.estimated_amount || lead.estimatedAmount,
        lastOutboundAt: new Date(),
        productIdentified: aiOutput.product_identified,
        purchaseIntent: aiOutput.purchase_intent,
        availabilityConfirmed: aiOutput.availability_confirmed,
        productStandard: aiOutput.product_standard,
        customRequest: aiOutput.custom_request,
        isB2B: aiOutput.is_b2b,
        isVip: aiOutput.is_vip,
        interactionLevel: aiOutput.interaction_level,
        objections: (aiOutput.objections || []) as any,
        qualificationScore: scoreResult.score,
        leadStatus: scoreResult.leadStatus,
        nextStep: scoreResult.nextStep,
        firstName: aiOutput.first_name || lead.firstName,
        lastName: aiOutput.last_name || lead.lastName,
        email: aiOutput.email || lead.email,
        realPhone: effectiveRealPhone,
        whatsappLid: lead.phone.includes('@lid') ? lead.phone : lead.whatsappLid,
      },
    });

    // Attribution ou ré-orientation automatique vers le bon closer UNIQUEMENT à partir de 30/100 :
    // - < 30/100 : le prospect est encore froid (10% ou 20%), l'IA gère seule la qualification sans déranger les closers
    // - >= 30/100 : le processus de dispatch (B2B / Offre spécifique / B2C à tour de rôle) et la tâche de 1er appel démarrent
    if ((updatedLead.qualificationScore || 0) >= 30) {
      const assignedId = await closingService.assignNextCloserToLead(
        updatedLead.id,
        updatedLead.recommendedOffer || updatedLead.campaign,
        { allowReassignOnQualification: true }
      );
      if (assignedId) {
        updatedLead.assignedAgentId = assignedId;
      }
    }

    // Sauvegarde du message de réponse sortant
    const outboundMessage = await prisma.message.create({
      data: {
        leadId: lead.id,
        direction: 'outbound',
        content: aiOutput.whatsapp_message,
        messageType: 'text',
      },
    });

    // Envoi effectif sur WhatsApp
    await this.sendWhatsAppMessage(phone, aiOutput.whatsapp_message);

    // Événements temps réel
    emitNewMessage(outboundMessage, updatedLead);
    emitLeadUpdated(updatedLead);

    // Envoi automatique du catalogue ou de la brochure PDF si demandé ou accepté par le prospect
    if (aiOutput.send_catalog) {
      console.log(
        `[WhatsAppService] 📄 Déclenchement envoi automatique catalogue/brochure PDF (${aiOutput.catalog_id || aiOutput.catalog_type || 'general'}) vers ${phone}`
      );
      setTimeout(async () => {
        try {
          await this.sendWhatsAppDocument({
            phone,
            catalogIdOrCategory: aiOutput.catalog_id || aiOutput.catalog_type,
            leadId: updatedLead.id,
          });
        } catch (err: any) {
          console.error('[WhatsAppService] Erreur envoi automatique document PDF:', err.message);
        }
      }, 1200);
    }

    // Alerte si opportunité chaude, B2B ou VIP
    if (scoreResult.leadStatus === 'Opportunite chaude' || aiOutput.is_b2b || aiOutput.is_vip) {
      emitLeadAlert({
        leadId: updatedLead.id,
        reason: aiOutput.is_b2b
          ? 'Demande Entreprise (B2B)'
          : aiOutput.is_vip
            ? 'Client VIP'
            : 'Opportunité chaude (Score ≥ 80)',
        lead: updatedLead,
      });
    }

    // Déclenchement asynchrone de la synchronisation HubSpot
    await enqueueHubspotSync({
      leadId: updatedLead.id,
      inboundText,
      offerActuallySent: Boolean(aiOutput.send_catalog || aiOutput.quoted_price),
    });
  }

  /**
   * Envoi d'un message manuel par un agent humain
   */
  public async sendManualMessage(leadId: string, content: string, agentUserId: string) {
    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
    });

    if (!lead) throw new Error('Lead introuvable');

    // Enregistrement message sortant avec id de l'agent
    const message = await prisma.message.create({
      data: {
        leadId,
        direction: 'outbound',
        content,
        sentByAgentId: agentUserId,
      },
    });

    // Désactivation automatique de l'IA lors d'une intervention humaine directe
    const updatedLead = await prisma.lead.update({
      where: { id: leadId },
      data: {
        aiDisabled: true,
        assignedAgentId: agentUserId,
        lastOutboundAt: new Date(),
      },
    });

    // Enregistrement dans le journal d'audit
    await prisma.auditLog.create({
      data: {
        actorId: agentUserId,
        action: 'message.sent_manually',
        entityId: leadId,
        metadata: JSON.stringify({ contentPreview: content.substring(0, 100) }),
      },
    });

    // Envoi via Evolution API
    await this.sendWhatsAppMessage(lead.phone, content);

    emitNewMessage(message, updatedLead);
    emitLeadUpdated(updatedLead);

    return { message, lead: updatedLead };
  }

  public formatEvolutionTarget(phone: string): string {
    let target = phone.includes('@lid')
      ? phone
      : phone.includes('@s.whatsapp.net')
      ? phone.split('@')[0].replace(/[^\d]/g, '')
      : phone.replace(/[^\d]/g, '');

    if ((target.startsWith('06') || target.startsWith('07')) && target.length === 10) {
      target = '33' + target.substring(1);
    }
    if (target.startsWith('6') && target.length === 9) {
      target = '237' + target;
    }
    return target;
  }

  /**
   * Envoie un média / fichier (document PDF, image, audio, vidéo, .vcf) via Evolution API v2.
   * Envoie d'abord en Base64 brut (format attendu par Evolution v2.3.x), avec fallback Data URI si 400.
   */
  public async sendWhatsAppMedia(params: {
    phone: string;
    mediaBase64OrUrl: string;
    mediatype: 'document' | 'image' | 'video' | 'audio';
    mimetype: string;
    fileName: string;
    caption?: string;
  }): Promise<any> {
    const target = this.formatEvolutionTarget(params.phone);
    if (!target.includes('@lid') && target.length < 8) {
      return { simulated: true, error: 'Numéro invalide', fileName: params.fileName };
    }

    const isUrl = /^https?:\/\//i.test(params.mediaBase64OrUrl);
    const rawBase64 = isUrl
      ? params.mediaBase64OrUrl
      : params.mediaBase64OrUrl.replace(/^data:[^;]+;base64,/i, '').trim();
    const url = `${env.EVOLUTION_API_URL}/message/sendMedia/${env.EVOLUTION_INSTANCE_NAME}`;

    const postMedia = async (mediaValue: string) => {
      const response = await axios.post(
        url,
        {
          number: target,
          mediatype: params.mediatype,
          mimetype: params.mimetype,
          caption: params.caption || '',
          fileName: params.fileName,
          media: mediaValue,
        },
        {
          headers: {
            apikey: env.EVOLUTION_API_KEY,
            'Content-Type': 'application/json',
          },
          timeout: 45000,
          maxBodyLength: 35 * 1024 * 1024,
        }
      );
      return response.data;
    };

    try {
      console.log(`[WhatsApp API] Envoi média "${params.fileName}" (${params.mediatype}) à ${target}...`);
      const data = await postMedia(rawBase64);
      console.log(`✓ [WhatsApp API] Média "${params.fileName}" délivré à ${target}`);
      return data;
    } catch (err: any) {
      const status = err?.response?.status;
      if (!isUrl && status === 400) {
        try {
          const dataUri = `data:${params.mimetype};base64,${rawBase64}`;
          const retryData = await postMedia(dataUri);
          console.log(`✓ [WhatsApp API] Média "${params.fileName}" délivré via fallback Data URI à ${target}`);
          return retryData;
        } catch (retryErr: any) {
          console.warn(
            `✗ [WhatsApp API] Échec envoi média "${params.fileName}" à ${params.phone}:`,
            JSON.stringify(retryErr?.response?.data || retryErr?.message)
          );
          return {
            simulated: true,
            fileName: params.fileName,
            error: retryErr?.response?.data?.message || retryErr?.message,
          };
        }
      }
      console.warn(
        `✗ [WhatsApp API] Échec envoi média "${params.fileName}" à ${params.phone}:`,
        JSON.stringify(err?.response?.data || err?.message)
      );
      return {
        simulated: true,
        fileName: params.fileName,
        error: err?.response?.data?.message || err?.message,
      };
    }
  }

  /**
   * Envoie une carte de contact WhatsApp cliquable (/message/sendContact) avec fallback .vcf.
   */
  public async sendWhatsAppContact(params: {
    phone: string;
    fullName: string;
    contactPhone: string;
    organization?: string;
    email?: string;
  }): Promise<any> {
    const target = this.formatEvolutionTarget(params.phone);
    if (!target.includes('@lid') && target.length < 8) {
      return { simulated: true, error: 'Numéro destinataire invalide' };
    }

    const contactDigits = this.formatEvolutionTarget(params.contactPhone).replace(/\D/g, '');
    if (contactDigits.length < 8) {
      return { simulated: true, error: 'Numéro de fiche contact invalide' };
    }

    const url = `${env.EVOLUTION_API_URL}/message/sendContact/${env.EVOLUTION_INSTANCE_NAME}`;
    const contactObj: Record<string, any> = {
      fullName: params.fullName,
      wuid: `${contactDigits}@s.whatsapp.net`,
      phoneNumber: `+${contactDigits}`,
    };
    if (params.organization) contactObj.organization = params.organization;
    if (params.email) contactObj.email = params.email;

    try {
      const res = await axios.post(
        url,
        { number: target, contact: [contactObj] },
        {
          headers: { apikey: env.EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
          timeout: 15000,
        }
      );
      console.log(`✓ [WhatsApp API] Fiche contact "${params.fullName}" envoyée à ${target}`);
      return res.data;
    } catch (err: any) {
      // Fallback 1 : wuid sans @s.whatsapp.net (selon sous-version Evolution v2)
      try {
        const res2 = await axios.post(
          url,
          { number: target, contact: [{ ...contactObj, wuid: contactDigits }] },
          {
            headers: { apikey: env.EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
            timeout: 15000,
          }
        );
        return res2.data;
      } catch {
        // Fallback 2 : envoi d'un fichier .vcf vCard via sendWhatsAppMedia
        const vcf = [
          'BEGIN:VCARD',
          'VERSION:3.0',
          `FN:${params.fullName}`,
          params.organization ? `ORG:${params.organization}` : '',
          `TEL;TYPE=CELL:+${contactDigits}`,
          params.email ? `EMAIL:${params.email}` : '',
          'END:VCARD',
        ]
          .filter(Boolean)
          .join('\r\n');
        const vcfBase64 = Buffer.from(vcf, 'utf8').toString('base64');
        return this.sendWhatsAppMedia({
          phone: params.phone,
          mediaBase64OrUrl: vcfBase64,
          mediatype: 'document',
          mimetype: 'text/vcard',
          fileName: `${params.fullName.replace(/[^a-zA-Z0-9_-]+/g, '_')}.vcf`,
          caption: `📇 Fiche contact : ${params.fullName}`,
        });
      }
    }
  }

  /**
   * Envoie un catalogue ou brochure PDF via WhatsApp (Evolution API)
   * et l'enregistre en base de données avec messageType = "document".
   */
  public async sendWhatsAppDocument(params: {
    phone: string;
    catalogIdOrCategory?: string | null;
    customCaption?: string;
    leadId: string;
    sentByAgentId?: string | null;
  }): Promise<{ result: any; message: any }> {
    const { phone, catalogIdOrCategory, customCaption, leadId, sentByAgentId } = params;

    const { base64DataUri, item } = catalogService.getCatalogBase64(catalogIdOrCategory);
    const caption = customCaption || item.caption;

    const result = await this.sendWhatsAppMedia({
      phone,
      mediaBase64OrUrl: base64DataUri,
      mediatype: 'document',
      mimetype: 'application/pdf',
      fileName: item.fileName,
      caption,
    });

    // Enregistrement en base de données comme message de type 'document'
    const docMessage = await prisma.message.create({
      data: {
        leadId,
        direction: 'outbound',
        content: `📄 *${item.title}*\nFichier : ${item.fileName}\n\n${caption}`,
        messageType: 'document',
        sentByAgentId: sentByAgentId || null,
      },
    });

    const lead = await prisma.lead.findUnique({ where: { id: leadId } });
    if (lead) {
      emitNewMessage(docMessage, lead);
      await enqueueHubspotSync({ leadId, offerActuallySent: true });
    }

    return { result, message: docMessage };
  }

  /**
   * Envoi manuel d'un catalogue PDF par un agent humain depuis le dashboard
   */
  public async sendManualCatalog(
    leadId: string,
    catalogId?: string,
    customCaption?: string,
    agentUserId?: string
  ) {
    const lead = await prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead) throw new Error('Lead introuvable');

    const updatedLead = await prisma.lead.update({
      where: { id: leadId },
      data: {
        aiDisabled: true,
        assignedAgentId: agentUserId,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorId: agentUserId,
        action: 'catalog.sent_manually',
        entityId: leadId,
        metadata: JSON.stringify({ catalogId: catalogId || 'ict-general-2026' }),
      },
    });

    const docResult = await this.sendWhatsAppDocument({
      phone: lead.phone,
      catalogIdOrCategory: catalogId,
      customCaption,
      leadId: lead.id,
      sentByAgentId: agentUserId,
    });

    emitLeadUpdated(updatedLead);
    return { ...docResult, lead: updatedLead };
  }

  /**
   * Vérifie l'état de connexion de l'instance WhatsApp sur Evolution API
   */
  public async getInstanceStatus(): Promise<{
    configured: boolean;
    instanceName: string;
    state: 'open' | 'close' | 'connecting' | 'unreachable';
    connected: boolean;
    phone?: string;
    profileName?: string;
    profilePictureUrl?: string;
  }> {
    const url = `${env.EVOLUTION_API_URL}/instance/connectionState/${env.EVOLUTION_INSTANCE_NAME}`;
    try {
      const res = await axios.get(url, {
        headers: { apikey: env.EVOLUTION_API_KEY },
        timeout: 4000,
      });

      const state = res.data?.instance?.state || 'close';
      const connected = state === 'open';

      // Récupérer le numéro si connecté
      let phone: string | undefined = undefined;
      let profileName: string | undefined = undefined;
      let profilePictureUrl: string | undefined = undefined;

      if (connected) {
        try {
          const profileRes = await axios.get(
            `${env.EVOLUTION_API_URL}/chat/fetchProfile/${env.EVOLUTION_INSTANCE_NAME}`,
            {
              headers: { apikey: env.EVOLUTION_API_KEY },
              timeout: 3000,
            }
          );
          phone = profileRes.data?.number;
          profileName = profileRes.data?.name;
          profilePictureUrl = profileRes.data?.pictureUrl;
        } catch {
          // Ignorer si fetchProfile non supporté
        }
      }

      return {
        configured: true,
        instanceName: env.EVOLUTION_INSTANCE_NAME,
        state,
        connected,
        phone,
        profileName,
        profilePictureUrl,
      };
    } catch (err: any) {
      return {
        configured: false,
        instanceName: env.EVOLUTION_INSTANCE_NAME,
        state: 'unreachable',
        connected: false,
      };
    }
  }

  /**
   * Configure le webhook Evolution API pour pointer vers le backend Docker interne.
   * TOUJOURS utiliser l'URL Docker interne, jamais l'URL externe.
   * Appelé au démarrage du serveur ET lors de la connexion d'instance.
   */
  public async ensureWebhookConfigured(): Promise<boolean> {
    // CRUCIAL: Toujours utiliser l'URL Docker interne pour le webhook.
    // L'URL externe (ex: https://bot.bossseo.net) ne fonctionne PAS car
    // Evolution API est dans le même réseau Docker et doit joindre le backend directement.
    const targetWebhookUrl = `http://backend:3001/webhooks/whatsapp`;

    try {
      console.log(`[Evolution API] Configuration du webhook → ${targetWebhookUrl}`);
      await axios.post(
        `${env.EVOLUTION_API_URL}/webhook/set/${env.EVOLUTION_INSTANCE_NAME}`,
        {
          webhook: {
            enabled: true,
            url: targetWebhookUrl,
            headers: {
              'X-Webhook-Secret': env.EVOLUTION_WEBHOOK_SECRET,
            },
            byEvents: false,
            webhookByEvents: false,
            base64: false,
            events: ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE'],
          },
        },
        {
          headers: {
            apikey: env.EVOLUTION_API_KEY,
            'Content-Type': 'application/json',
          },
          timeout: 5000,
        }
      );
      console.log(`✓ [Evolution API] Webhook configuré avec succès → ${targetWebhookUrl}`);
      return true;
    } catch (e: any) {
      console.warn('[Evolution API] Échec configuration webhook:', e?.response?.data || e.message);
      return false;
    }
  }

  /**
   * Gère les événements CONNECTION_UPDATE reçus par le webhook.
   * Reconfigure automatiquement le webhook après une reconnexion réussie.
   */
  public async handleConnectionUpdate(data: any): Promise<void> {
    const state = data?.state || data?.instance?.state;
    const statusReason = data?.statusReason;

    console.log(`[Connection Update] État: ${state}, Raison: ${statusReason || 'N/A'}`);

    if (state === 'open') {
      console.log('[Connection Update] WhatsApp connecté ! Reconfiguration du webhook...');
      // Petit délai pour laisser l'instance se stabiliser
      setTimeout(async () => {
        try {
          const ok = await this.ensureWebhookConfigured();
          if (ok) {
            console.log('✓ [Connection Update] Webhook reconfiguré avec succès après reconnexion');
          } else {
            console.warn('⚠ [Connection Update] Échec reconfiguration webhook post-connexion');
          }
        } catch (e: any) {
          console.error('[Connection Update] Erreur reconfiguration webhook:', e.message);
        }
      }, 2000);
    } else if (state === 'close') {
      console.log('[Connection Update] WhatsApp déconnecté.');
    }
  }

  /**
   * Connecte l'instance WhatsApp : crée l'instance si besoin, configure le webhook, et renvoie le QR Code
   */
  public async connectInstance(_webhookBaseUrl?: string): Promise<{
    success: boolean;
    state: string;
    qrcode?: string;
    base64?: string;
    pairingCode?: string;
    message?: string;
  }> {
    // 1. Tenter de créer l'instance si elle n'existe pas
    try {
      await axios.post(
        `${env.EVOLUTION_API_URL}/instance/create`,
        {
          instanceName: env.EVOLUTION_INSTANCE_NAME,
          token: 'ict_instance_token_2026',
          qrcode: true,
          integration: 'WHATSAPP-BAILEYS',
        },
        {
          headers: {
            apikey: env.EVOLUTION_API_KEY,
            'Content-Type': 'application/json',
          },
          timeout: 6000,
        }
      );
    } catch {
      // Si l'instance existe déjà, ignorer l'erreur
    }

    // 2. Configurer le Webhook automatiquement (toujours Docker interne)
    await this.ensureWebhookConfigured();

    // 3. Obtenir le QR Code pour l'utilisateur
    try {
      const qrRes = await axios.get(
        `${env.EVOLUTION_API_URL}/instance/connect/${env.EVOLUTION_INSTANCE_NAME}`,
        {
          headers: { apikey: env.EVOLUTION_API_KEY },
          timeout: 8000,
        }
      );

      const data = qrRes.data || {};
      return {
        success: true,
        state: data.state || 'connecting',
        qrcode: data.code || data.qrcode,
        base64: data.base64,
        pairingCode: data.pairingCode,
        message: 'QR Code généré avec succès. Scannez-le avec WhatsApp.',
      };
    } catch (err: any) {
      return {
        success: false,
        state: 'error',
        message: `Erreur lors de la récupération du QR Code: ${err.message}`,
      };
    }
  }

  /**
   * Déconnecte l'instance WhatsApp
   */
  public async disconnectInstance(): Promise<{ success: boolean; message: string }> {
    try {
      await axios.delete(
        `${env.EVOLUTION_API_URL}/instance/logout/${env.EVOLUTION_INSTANCE_NAME}`,
        {
          headers: { apikey: env.EVOLUTION_API_KEY },
          timeout: 6000,
        }
      );
      return { success: true, message: 'Instance WhatsApp déconnectée.' };
    } catch (err: any) {
      return { success: false, message: `Erreur déconnexion: ${err.message}` };
    }
  }
}

export const whatsAppService = new WhatsAppService();
