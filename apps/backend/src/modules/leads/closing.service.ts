import { prisma } from '../../plugins/prisma.js';
import { emitLeadUpdated, emitTaskNotification } from '../../plugins/socketio.js';
import { hubspotPipelineService } from '../hubspot/hubspot.pipeline.js';

export interface ClosingChecklistStep {
  key: string;
  label: string;
  description: string;
  done: boolean;
  updatedAt?: string | null;
}

export const DEFAULT_CLOSING_CHECKLIST: ClosingChecklistStep[] = [
  {
    key: 'first_call',
    label: '1. Premier appel de prise de contact effectué',
    description: 'Appeler le prospect pour créer le lien humain et confirmer son intérêt.',
    done: false,
  },
  {
    key: 'criteria_validated',
    label: '2. Offre, date et nombre de participants confirmés',
    description: 'Valider la destination choisie, le nombre exact de personnes et la période.',
    done: false,
  },
  {
    key: 'quote_sent',
    label: '3. Catalogue PDF / Proposition tarifaire envoyée',
    description: 'Envoyer la brochure ou le tarif chiffré sur WhatsApp et confirmer la bonne réception.',
    done: false,
  },
  {
    key: 'objections_handled',
    label: '4. Appel de suivi & levée des objections effectué',
    description: 'Rappeler le prospect après lecture de l’offre pour répondre à ses questions.',
    done: false,
  },
  {
    key: 'booking_agreed',
    label: '5. Accord de réservation & mode de paiement validés',
    description: 'Obtenir le GO explicite du client et convenir du mode de règlement (Mobile Money, Virement, Espèces).',
    done: false,
  },
  {
    key: 'payment_converted',
    label: '6. Paiement encaissé & Prospect converti en Client',
    description: 'Valider le montant réellement encaissé en FCFA pour déclencher la commission.',
    done: false,
  },
];

export interface ClosingConfig {
  defaultCommissionRate: number; // Taux de commission par défaut en % (ex: 5 pour 5%)
  autoAssignEnabled: boolean;    // Attribution automatique à tour de rôle activée
  assignmentMode: 'round_robin' | 'offer_and_round_robin' | 'manual';
  updatedAt?: string;
}

export const DEFAULT_CLOSING_CONFIG: ClosingConfig = {
  defaultCommissionRate: 5,
  autoAssignEnabled: true,
  assignmentMode: 'offer_and_round_robin',
};

const CLOSING_SETTING_KEY = 'closing_config';

export class ClosingService {
  /**
   * Récupère la configuration globale des commissions et de l'attribution des leads.
   */
  public async getClosingConfig(): Promise<ClosingConfig> {
    try {
      const row = await prisma.appSetting.findUnique({ where: { key: CLOSING_SETTING_KEY } });
      if (row && row.value && typeof row.value === 'object') {
        const val = row.value as Record<string, any>;
        return {
          defaultCommissionRate:
            typeof val.defaultCommissionRate === 'number' && !isNaN(val.defaultCommissionRate)
              ? Math.max(0, Math.min(100, val.defaultCommissionRate))
              : DEFAULT_CLOSING_CONFIG.defaultCommissionRate,
          autoAssignEnabled:
            typeof val.autoAssignEnabled === 'boolean'
              ? val.autoAssignEnabled
              : DEFAULT_CLOSING_CONFIG.autoAssignEnabled,
          assignmentMode:
            val.assignmentMode === 'round_robin' ||
            val.assignmentMode === 'offer_and_round_robin' ||
            val.assignmentMode === 'manual'
              ? val.assignmentMode
              : DEFAULT_CLOSING_CONFIG.assignmentMode,
          updatedAt: val.updatedAt,
        };
      }
    } catch {
      // Fallback en cas de base non initialisée (tests unitaires)
    }
    return { ...DEFAULT_CLOSING_CONFIG };
  }

  /**
   * Sauvegarde la configuration des commissions et de l'attribution automatique.
   * Si le taux de commission global change, recalcule optionnellement ou s'applique aux ventes futures.
   */
  public async saveClosingConfig(
    input: Partial<ClosingConfig> & { recalculateExistingCommissions?: boolean },
    actorId?: string
  ): Promise<ClosingConfig> {
    const current = await this.getClosingConfig();
    const nextConfig: ClosingConfig = {
      defaultCommissionRate:
        typeof input.defaultCommissionRate === 'number' && !isNaN(input.defaultCommissionRate)
          ? Math.max(0, Math.min(100, Number(input.defaultCommissionRate)))
          : current.defaultCommissionRate,
      autoAssignEnabled:
        typeof input.autoAssignEnabled === 'boolean' ? input.autoAssignEnabled : current.autoAssignEnabled,
      assignmentMode:
        input.assignmentMode === 'round_robin' ||
        input.assignmentMode === 'offer_and_round_robin' ||
        input.assignmentMode === 'manual'
          ? input.assignmentMode
          : current.assignmentMode,
      updatedAt: new Date().toISOString(),
    };

    await prisma.appSetting.upsert({
      where: { key: CLOSING_SETTING_KEY },
      create: { key: CLOSING_SETTING_KEY, value: nextConfig as any },
      update: { value: nextConfig as any },
    });

    if (input.recalculateExistingCommissions) {
      const convertedLeads = await prisma.lead.findMany({
        where: { isClient: true },
        include: { assignedAgent: true },
      });
      for (const lead of convertedLeads) {
        const rate =
          lead.assignedAgent?.customCommissionRate !== null &&
          lead.assignedAgent?.customCommissionRate !== undefined
            ? lead.assignedAgent.customCommissionRate
            : nextConfig.defaultCommissionRate;
        const amount = lead.closedAmount ?? lead.estimatedAmount ?? 0;
        const commissionAmount = Math.round(Math.max(0, amount) * (rate / 100));
        await prisma.lead.update({
          where: { id: lead.id },
          data: {
            commissionRate: rate,
            commissionAmount,
          },
        });
      }
    }

    await prisma.auditLog
      .create({
        data: {
          actorId: actorId || 'admin',
          action: 'closing.config_updated',
          entityId: CLOSING_SETTING_KEY,
          metadata: nextConfig as any,
        },
      })
      .catch(() => undefined);

    return nextConfig;
  }

  /**
   * Détermine si un prospect relève du segment B2B (Entreprise, École, ONG, Team Building, Séminaire, Sourcing).
   */
  public isLeadB2B(lead: any, offerHint?: string | null): boolean {
    const b2bCustomerTypes = ['Entreprise', 'Ecole', 'ONG', 'Administration'];
    const effectiveOffer = String(offerHint || lead?.recommendedOffer || lead?.campaign || '').toLowerCase();
    return Boolean(
      lead?.isB2B ||
        (lead?.customerType && b2bCustomerTypes.includes(lead.customerType)) ||
        /team\s*building|inside\s*school|sourcing|entreprise|séminaire|seminaire|b2b/i.test(effectiveOffer)
    );
  }

  /**
   * Sélectionne le closer optimal selon les 3 règles métier :
   * 1. Clients B2B à part -> routés vers le(s) closer(s) du segment B2B_ONLY (ou ayant "B2B" dans leurs offres)
   * 2. Clients sur une offre spécifique -> routés vers le(s) closer(s) attitré(s) sur cette offre
   * 3. Autres clients (B2C général) -> dispatchés à tour de rôle entre les autres closers généralistes
   */
  public pickTargetCloser(
    activeClosers: Array<{
      id: string;
      name: string;
      closerSegment?: string | null;
      specialtyOffers?: string[] | null;
    }>,
    lead: any,
    offerHint?: string | null,
    mode: string = 'offer_and_round_robin',
    rrOffset: number = 0
  ) {
    if (!activeClosers.length) return null;

    const isB2B = this.isLeadB2B(lead, offerHint);
    const effectiveOffer = String(offerHint || lead?.recommendedOffer || lead?.campaign || '').toLowerCase();

    const isCloserB2B = (c: any) =>
      c.closerSegment === 'B2B_ONLY' ||
      (Array.isArray(c.specialtyOffers) && c.specialtyOffers.some((s: string) => s.trim().toUpperCase() === 'B2B'));

    const b2bClosers = activeClosers.filter(isCloserB2B);
    const nonB2BClosers = activeClosers.filter((c) => !isCloserB2B(c));

    // 1. Client B2B -> Closer B2B dédié en priorité
    if (isB2B && b2bClosers.length > 0) {
      return {
        closer: b2bClosers[rrOffset % b2bClosers.length],
        reason: 'b2b_dedicated',
      };
    }

    const poolForB2C = nonB2BClosers.length > 0 ? nonB2BClosers : activeClosers;

    // 2. Offre spécifique -> Closer spécialiste de cette offre
    if (mode !== 'round_robin' && effectiveOffer) {
      const offerSpecialists = poolForB2C.filter((c) => {
        const specs = Array.isArray(c.specialtyOffers) ? c.specialtyOffers : [];
        return specs.some((s) => s && s.toUpperCase() !== 'B2B' && effectiveOffer.includes(s.toLowerCase()));
      });
      if (offerSpecialists.length > 0) {
        return {
          closer: offerSpecialists[rrOffset % offerSpecialists.length],
          reason: 'offer_specialist',
        };
      }
    }

    // 3. Tous les autres clients -> Dispatchés à tour de rôle entre les closers généralistes (hors closers réservés aux offres spécifiques uniquement)
    const generalB2CClosers = poolForB2C.filter(
      (c) =>
        c.closerSegment !== 'SPECIFIC_OFFERS' &&
        (!Array.isArray(c.specialtyOffers) || c.specialtyOffers.filter((s) => s.toUpperCase() !== 'B2B').length === 0)
    );
    const finalGeneralPool = generalB2CClosers.length > 0 ? generalB2CClosers : poolForB2C;

    return {
      closer: finalGeneralPool[rrOffset % finalGeneralPool.length],
      reason: 'general_round_robin',
    };
  }

  /**
   * Attribue automatiquement un prospect au closer approprié :
   * - Clients B2B à part (vers closer B2B)
   * - Offre spécifique vers closer spécifique
   * - Autres clients dispatchés à tour de rôle entre les autres closers
   * Si allowReassignOnQualification = true (ex: le prospect devient B2B ou choisit une offre dédiée au 2e message avant tout appel),
   * réoriente automatiquement le prospect vers le bon closer !
   */
  public async assignNextCloserToLead(
    leadId: string,
    offerHint?: string | null,
    options?: { allowReassignOnQualification?: boolean }
  ): Promise<string | null> {
    try {
      const lead = await prisma.lead.findUnique({
        where: { id: leadId },
        include: { assignedAgent: true },
      });
      // Le processus de dispatch automatique vers un closer ne démarre qu'à partir de 30/100 de qualification
      if (!lead || lead.isClient || (lead.qualificationScore || 0) < 30) {
        return lead?.assignedAgentId || null;
      }

      const config = await this.getClosingConfig();
      if (!config.autoAssignEnabled || config.assignmentMode === 'manual') {
        return lead.assignedAgentId || null;
      }

      const activeClosers = await prisma.user.findMany({
        where: {
          role: 'agent',
          isActive: true,
        },
        orderBy: [{ lastAssignedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      });

      if (activeClosers.length === 0) {
        return lead.assignedAgentId || null;
      }

      const picked = this.pickTargetCloser(activeClosers, lead, offerHint, config.assignmentMode, 0);
      if (!picked) return lead.assignedAgentId || null;

      // Si le prospect avait déjà un closer attribué au 1er message ("Bonjour"), vérifier s'il doit être réorienté
      // vers le Closer B2B ou le Closer Spécialiste maintenant que son profil (B2B ou Offre spécifique) est connu
      if (lead.assignedAgentId) {
        if (!options?.allowReassignOnQualification || (lead.callsCount || 0) > 0) {
          return lead.assignedAgentId;
        }
        const currentCloser = activeClosers.find((c) => c.id === lead.assignedAgentId);
        const currentIsB2B =
          currentCloser?.closerSegment === 'B2B_ONLY' ||
          (Array.isArray(currentCloser?.specialtyOffers) &&
            currentCloser!.specialtyOffers.some((s) => s.toUpperCase() === 'B2B'));

        const shouldReassignForB2B = picked.reason === 'b2b_dedicated' && !currentIsB2B;
        const shouldReassignForSpecialist =
          picked.reason === 'offer_specialist' &&
          currentCloser &&
          picked.closer.id !== currentCloser.id &&
          !(Array.isArray(currentCloser.specialtyOffers) &&
            currentCloser.specialtyOffers.some((s) =>
              String(offerHint || lead.recommendedOffer || '')
                .toLowerCase()
                .includes(s.toLowerCase())
            ));

        if (!shouldReassignForB2B && !shouldReassignForSpecialist) {
          return lead.assignedAgentId;
        }
      }

      const chosenCloser = picked.closer;
      const now = new Date();
      await Promise.all([
        prisma.lead.update({
          where: { id: leadId },
          data: { assignedAgentId: chosenCloser.id },
        }),
        prisma.user.update({
          where: { id: chosenCloser.id },
          data: { lastAssignedAt: now },
        }),
        // Transférer aussi les tâches en attente sur ce prospect au closer retenu
        prisma.closerTask.updateMany({
          where: { leadId, status: 'TODO' },
          data: { closerId: chosenCloser.id },
        }),
      ]);

      await prisma.auditLog
        .create({
          data: {
            actorId: 'system',
            action: 'lead.auto_assigned',
            entityId: leadId,
            metadata: {
              assignedAgentId: chosenCloser.id,
              closerName: chosenCloser.name,
              reason: picked.reason,
              isB2B: this.isLeadB2B(lead, offerHint),
              mode: config.assignmentMode,
            },
          },
        })
        .catch(() => undefined);

      await this.ensureInitialCloserTask(leadId, chosenCloser.id).catch(() => undefined);

      return chosenCloser.id;
    } catch (err: any) {
      console.warn(`[ClosingService] Erreur attribution automatique pour ${leadId}:`, err.message);
      return null;
    }
  }

  /**
   * Répartit tous les prospects actuellement sans closer attribué en respectant :
   * 1. Les prospects B2B vers le(s) closer(s) B2B
   * 2. Les offres spécifiques vers le(s) closer(s) spécialiste(s)
   * 3. Les autres prospects à tour de rôle entre les autres closers
   */
  public async distributeUnassignedLeads(actorId?: string): Promise<{ assignedCount: number; closersCount: number }> {
    const activeClosers = await prisma.user.findMany({
      where: { role: 'agent', isActive: true },
      orderBy: [{ lastAssignedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    });

    if (activeClosers.length === 0) {
      return { assignedCount: 0, closersCount: 0 };
    }

    // Ne dispatcher que les prospects ayant atteint le seuil de qualification >= 30/100
    const unassignedLeads = await prisma.lead.findMany({
      where: {
        assignedAgentId: null,
        qualificationScore: { gte: 30 },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, isB2B: true, customerType: true, recommendedOffer: true, campaign: true, qualificationScore: true },
    });

    if (unassignedLeads.length === 0) {
      return { assignedCount: 0, closersCount: activeClosers.length };
    }

    let assignedCount = 0;

    for (let i = 0; i < unassignedLeads.length; i++) {
      const lead = unassignedLeads[i];
      const picked = this.pickTargetCloser(
        activeClosers,
        lead,
        lead.recommendedOffer || lead.campaign,
        'offer_and_round_robin',
        i
      );
      if (!picked) continue;

      await prisma.lead.update({
        where: { id: lead.id },
        data: { assignedAgentId: picked.closer.id },
      });
      assignedCount++;
    }

    const now = new Date();
    await prisma.user.updateMany({
      where: { id: { in: activeClosers.map((c) => c.id) } },
      data: { lastAssignedAt: now },
    });

    await prisma.auditLog
      .create({
        data: {
          actorId: actorId || 'admin',
          action: 'leads.bulk_distributed_round_robin',
          entityId: 'bulk',
          metadata: { assignedCount, closersCount: activeClosers.length },
        },
      })
      .catch(() => undefined);

    return { assignedCount, closersCount: activeClosers.length };
  }

  /**
   * Convertit officiellement un Prospect (Lead) en Client avec validation du montant réellement encaissé
   * et calcul automatique de la commission du closer.
   */
  public async convertLeadToClient(params: {
    leadId: string;
    closedAmount?: number | null;
    commissionRate?: number | null;
    assignedAgentId?: string | null;
    paymentReference?: string | null;
    closingNotes?: string | null;
    recommendedOffer?: string | null;
    actorId?: string;
    actorRole?: string;
  }) {
    const lead = await prisma.lead.findUnique({
      where: { id: params.leadId },
      include: { assignedAgent: true },
    });

    if (!lead) {
      throw new Error('Prospect introuvable');
    }

    const config = await this.getClosingConfig();

    // Déterminer le closer attribué :
    // - Si un assignedAgentId est fourni explicitement, on l'utilise
    // - Sinon on garde celui du lead
    // - Sinon, si c'est un closer qui convertit, on lui attribue le lead
    let targetAgentId =
      params.assignedAgentId !== undefined
        ? params.assignedAgentId
        : lead.assignedAgentId || (params.actorRole === 'agent' ? params.actorId || null : null);

    let targetAgent = lead.assignedAgent;
    if (targetAgentId && targetAgentId !== lead.assignedAgentId) {
      targetAgent = await prisma.user.findUnique({ where: { id: targetAgentId } });
    }

    // Montant réellement encaissé validé (FCFA)
    const rawClosedAmount =
      params.closedAmount !== undefined && params.closedAmount !== null
        ? Number(params.closedAmount)
        : lead.closedAmount ?? lead.estimatedAmount ?? 0;
    const closedAmount = Math.max(0, Math.round(isNaN(rawClosedAmount) ? 0 : rawClosedAmount));

    // Taux de commission (%)
    const effectiveRate =
      params.commissionRate !== undefined && params.commissionRate !== null && !isNaN(Number(params.commissionRate))
        ? Math.max(0, Math.min(100, Number(params.commissionRate)))
        : targetAgent?.customCommissionRate !== null && targetAgent?.customCommissionRate !== undefined
        ? targetAgent.customCommissionRate
        : config.defaultCommissionRate;

    // Calcul automatique de la commission acquise (FCFA)
    const commissionAmount = Math.round(closedAmount * (effectiveRate / 100));

    const updated = await prisma.lead.update({
      where: { id: lead.id },
      data: {
        isClient: true,
        convertedAt: lead.convertedAt || new Date(),
        convertedById: params.actorId || 'system',
        closedAmount,
        commissionRate: effectiveRate,
        commissionAmount,
        paymentReference:
          params.paymentReference !== undefined ? params.paymentReference : lead.paymentReference,
        closingNotes: params.closingNotes !== undefined ? params.closingNotes : lead.closingNotes,
        recommendedOffer:
          params.recommendedOffer !== undefined && params.recommendedOffer
            ? params.recommendedOffer
            : lead.recommendedOffer,
        assignedAgentId: targetAgentId,
        conversationStage: 'CUSTOMER',
        leadStatus: 'Client converti',
        nextStep: 'Client confirmé',
        followUpPaused: true,
      },
      include: {
        assignedAgent: {
          select: { id: true, name: true, email: true, role: true, customCommissionRate: true },
        },
      },
    });

    // Annuler les relances automatiques en attente puisque le client a payé
    await prisma.followUp
      .updateMany({
        where: { leadId: lead.id, status: 'pending', type: 'auto' },
        data: { status: 'cancelled', error: 'Prospect converti en Client' },
      })
      .catch(() => undefined);

    // Marquer toutes les tâches en cours sur ce prospect comme terminées
    await prisma.closerTask
      .updateMany({
        where: { leadId: lead.id, status: 'TODO' },
        data: { status: 'DONE', completedAt: new Date() },
      })
      .catch(() => undefined);

    await prisma.auditLog
      .create({
        data: {
          actorId: params.actorId || 'system',
          action: 'lead.converted_to_client',
          entityId: lead.id,
          metadata: {
            closedAmount,
            estimatedAmount: lead.estimatedAmount,
            commissionRate: effectiveRate,
            commissionAmount,
            assignedAgentId: targetAgentId,
            paymentReference: params.paymentReference || null,
          },
        },
      })
      .catch(() => undefined);

    // Si synchronisé avec HubSpot, faire évoluer la transaction vers GAGNEE (6443559120)
    if (lead.hubspotContactId && hubspotPipelineService.isPipelineSyncEnabled()) {
      (async () => {
        try {
          const ensured = await hubspotPipelineService.ensureDealForRequest({
            leadId: lead.id,
            contactId: lead.hubspotContactId!,
          });
          await hubspotPipelineService.transitionRequestStage({
            requestKey: ensured.requestKey,
            targetStage: 'GAGNEE',
            paymentVerified: true,
            paymentVerifiedBy: params.actorId || 'closer',
            paymentReference: params.paymentReference || `CA-${closedAmount}-FCFA`,
            bookingConfirmed: true,
          });
        } catch (err: any) {
          console.warn(`[ClosingService] Sync HubSpot GAGNEE non bloquante pour ${lead.id}:`, err.message);
        }
      })();
    }

    emitLeadUpdated(updated);

    // Déclenchement non bloquant d'une demande d'avis post-achat (strictement 1 fois par client)
    if (!updated.optOut) {
      import('../reviews/reviews.service.js')
        .then(({ reviewsService }) =>
          reviewsService.triggerPostActionReview({
            source: 'CHAT_PURCHASE',
            sourceEntityId: updated.id,
            customerName: `${updated.firstName || ''} ${updated.lastName || ''}`.trim() || 'Client',
            phone: updated.realPhone || updated.phone,
            whatsappLid: updated.whatsappLid,
          })
        )
        .catch(() => undefined);

      // Envoi non bloquant (1 fois par client) de la fiche contact pour les Statuts WhatsApp
      if (!updated.contactCardSentAt) {
        Promise.all([
          import('../contacts/contacts.settings.js'),
          import('../contacts/contacts.service.js'),
        ])
          .then(async ([{ getContactCardSettings }, { contactsService }]) => {
            const cfg = await getContactCardSettings();
            if (cfg.enabled && cfg.autoSendAfterLeadConversion && cfg.businessPhone?.trim()) {
              await contactsService.sendContactCard({
                phone: updated.realPhone || updated.phone,
                fullName: `${updated.firstName || ''} ${updated.lastName || ''}`.trim() || 'Client',
                settingsOverride: cfg,
              });
            }
          })
          .catch(() => undefined);
      }
    }

    return updated;
  }

  /**
   * Annule la conversion en client et repasse la fiche en statut Prospect (Opportunité chaude).
   */
  public async revertClientToProspect(leadId: string, actorId?: string) {
    const updated = await prisma.lead.update({
      where: { id: leadId },
      data: {
        isClient: false,
        convertedAt: null,
        convertedById: null,
        closedAmount: null,
        commissionRate: null,
        commissionAmount: null,
        conversationStage: 'CONVERSION',
        leadStatus: 'Opportunite chaude',
        nextStep: 'Paiement',
      },
      include: {
        assignedAgent: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    await prisma.auditLog
      .create({
        data: {
          actorId: actorId || 'system',
          action: 'lead.reverted_to_prospect',
          entityId: leadId,
        },
      })
      .catch(() => undefined);

    emitLeadUpdated(updated);
    return updated;
  }

  /**
   * Calcule en temps réel les KPIs de performance commerciale (globaux et par closer) :
   * - Nombre total de prospects attribués / reçus
   * - Nombre de ventes conclues (clients convertis)
   * - Taux de conversion (%)
   * - Cumul du chiffre d'affaires généré (montant réalisé vs montant estimé)
   * - Cumul total des commissions acquises
   */
  public async getClosersPerformance(options?: { closerId?: string }) {
    const config = await this.getClosingConfig();
    const whereLead: any = options?.closerId ? { assignedAgentId: options.closerId } : {};

    const [closers, allLeads] = await Promise.all([
      prisma.user.findMany({
        where: options?.closerId ? { id: options.closerId } : { role: 'agent' },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          closerSegment: true,
          customCommissionRate: true,
          specialtyOffers: true,
          lastAssignedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.lead.findMany({
        where: whereLead,
        select: {
          id: true,
          assignedAgentId: true,
          isClient: true,
          conversationStage: true,
          leadStatus: true,
          estimatedAmount: true,
          closedAmount: true,
          commissionRate: true,
          commissionAmount: true,
          convertedAt: true,
        },
      }),
    ]);

    const computeMetrics = (leadsSubset: typeof allLeads, effectiveRate: number) => {
      const totalProspects = leadsSubset.length;
      const convertedLeads = leadsSubset.filter(
        (l) => l.isClient || l.conversationStage === 'CUSTOMER' || l.leadStatus === 'Client converti'
      );
      const salesCount = convertedLeads.length;
      const conversionRate = totalProspects > 0 ? Number(((salesCount / totalProspects) * 100).toFixed(1)) : 0;

      const estimatedRevenueFcfa = leadsSubset.reduce((sum, l) => sum + (l.estimatedAmount || 0), 0);
      const realizedRevenueFcfa = convertedLeads.reduce(
        (sum, l) => sum + (l.closedAmount ?? l.estimatedAmount ?? 0),
        0
      );
      const totalCommissionFcfa = convertedLeads.reduce((sum, l) => {
        if (typeof l.commissionAmount === 'number') return sum + l.commissionAmount;
        const amt = l.closedAmount ?? l.estimatedAmount ?? 0;
        const r = l.commissionRate ?? effectiveRate;
        return sum + Math.round(amt * (r / 100));
      }, 0);

      return {
        totalProspects,
        salesCount,
        conversionRate,
        estimatedRevenueFcfa,
        realizedRevenueFcfa,
        totalCommissionFcfa,
      };
    };

    const globalMetrics = computeMetrics(allLeads, config.defaultCommissionRate);
    const unassignedLeads = allLeads.filter((l) => !l.assignedAgentId);

    const byCloser = closers.map((closer) => {
      const closerLeads = allLeads.filter((l) => l.assignedAgentId === closer.id);
      const rate =
        closer.customCommissionRate !== null && closer.customCommissionRate !== undefined
          ? closer.customCommissionRate
          : config.defaultCommissionRate;
      const metrics = computeMetrics(closerLeads, rate);
      return {
        closer: {
          id: closer.id,
          name: closer.name,
          email: closer.email,
          role: closer.role,
          isActive: closer.isActive,
          closerSegment: (closer as any).closerSegment || 'GENERAL',
          commissionRate: rate,
          customCommissionRate: closer.customCommissionRate,
          specialtyOffers: closer.specialtyOffers || [],
          lastAssignedAt: closer.lastAssignedAt,
        },
        ...metrics,
      };
    });

    return {
      config,
      summary: {
        ...globalMetrics,
        unassignedProspectsCount: unassignedLeads.length,
        activeClosersCount: closers.filter((c) => c.isActive).length,
        totalClosersCount: closers.length,
      },
      closers: byCloser,
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // CHECKLIST GUIDÉE EN 6 ÉTAPES PAR PROSPECT
  // ═══════════════════════════════════════════════════════════════════════════

  public computeLeadChecklist(lead: any): ClosingChecklistStep[] {
    const saved: Record<string, { done?: boolean; updatedAt?: string | null }> = {};
    if (Array.isArray(lead?.closingChecklist)) {
      for (const item of lead.closingChecklist) {
        if (item && typeof item.key === 'string') {
          saved[item.key] = { done: Boolean(item.done), updatedAt: item.updatedAt || null };
        }
      }
    } else if (lead?.closingChecklist && typeof lead.closingChecklist === 'object') {
      for (const [k, v] of Object.entries(lead.closingChecklist)) {
        saved[k] = { done: Boolean(v) };
      }
    }

    const isConverted = Boolean(
      lead?.isClient || lead?.conversationStage === 'CUSTOMER' || lead?.leadStatus === 'Client converti'
    );
    const callsCount = Number(lead?.callsCount || lead?.callLogs?.length || 0);
    const hasCriteria = Boolean(lead?.recommendedOffer && (lead?.participantsCount || lead?.preferredDate));
    const hasQuote = Boolean(lead?.quotedPrice || lead?.estimatedAmount);
    const hasFollowUpCall =
      callsCount >= 2 ||
      lead?.lastCallOutcome === 'ANSWERED_INTERESTED' ||
      lead?.lastCallOutcome === 'CLOSED_WON';
    const hasBookingAgreed =
      isConverted ||
      lead?.lastCallOutcome === 'CLOSED_WON' ||
      lead?.purchaseIntent === 'veut_reserver' ||
      lead?.conversationStage === 'CONVERSION';

    const autoDoneMap: Record<string, boolean> = {
      first_call: isConverted || callsCount >= 1,
      criteria_validated: isConverted || hasCriteria,
      quote_sent: isConverted || hasQuote,
      objections_handled: isConverted || hasFollowUpCall,
      booking_agreed: isConverted || hasBookingAgreed,
      payment_converted: isConverted,
    };

    return DEFAULT_CLOSING_CHECKLIST.map((step) => {
      const explicit = saved[step.key];
      const done = explicit?.done !== undefined ? Boolean(explicit.done || autoDoneMap[step.key]) : Boolean(autoDoneMap[step.key]);
      return {
        ...step,
        done,
        updatedAt: explicit?.updatedAt || null,
      };
    });
  }

  public async toggleChecklistStep(leadId: string, stepKey: string, done: boolean, actorId?: string) {
    const lead = await prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead) throw new Error('Prospect introuvable');

    const current = this.computeLeadChecklist(lead);
    const nowIso = new Date().toISOString();
    const updatedChecklist = current.map((s) =>
      s.key === stepKey ? { ...s, done: Boolean(done), updatedAt: nowIso } : s
    );

    const updated = await prisma.lead.update({
      where: { id: leadId },
      data: { closingChecklist: updatedChecklist as any },
    });

    await prisma.auditLog
      .create({
        data: {
          actorId: actorId || 'closer',
          action: 'lead.checklist_updated',
          entityId: leadId,
          metadata: { stepKey, done },
        },
      })
      .catch(() => undefined);

    emitLeadUpdated(updated);
    return updatedChecklist;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SUIVI DES APPELS & JOURNAL DE COMMUNICATION
  // ═══════════════════════════════════════════════════════════════════════════

  public async logCallAndCommunication(params: {
    leadId: string;
    closerId?: string | null;
    channel?: string;
    outcome: string;
    durationSec?: number | null;
    summary: string;
    nextCallbackAt?: string | Date | null;
    taskTitle?: string | null;
  }) {
    const lead = await prisma.lead.findUnique({ where: { id: params.leadId } });
    if (!lead) throw new Error('Prospect introuvable');

    const effectiveCloserId = params.closerId || lead.assignedAgentId || null;
    const channel = params.channel || 'CALL_OUTBOUND';
    const outcome = params.outcome || 'ANSWERED_INTERESTED';
    const summary = (params.summary || '').trim() || 'Appel de suivi commercial effectué.';

    let parsedCallback: Date | null = null;
    if (params.nextCallbackAt) {
      const d = new Date(params.nextCallbackAt);
      if (!isNaN(d.getTime())) parsedCallback = d;
    } else if (outcome === 'NO_ANSWER' || outcome === 'UNREACHABLE') {
      // Par défaut, si pas de réponse, programmer un rappel automatique dans 4 heures
      parsedCallback = new Date(Date.now() + 4 * 3600_000);
    }

    const callLog = await prisma.callLog.create({
      data: {
        leadId: lead.id,
        closerId: effectiveCloserId,
        channel,
        outcome,
        durationSec:
          params.durationSec !== undefined && params.durationSec !== null && !isNaN(Number(params.durationSec))
            ? Math.max(0, Math.round(Number(params.durationSec)))
            : null,
        summary,
        nextCallbackAt: parsedCallback,
      },
      include: {
        closer: { select: { id: true, name: true, email: true } },
      },
    });

    // Mettre à jour les compteurs et la checklist sur le Lead
    const newCallsCount = (lead.callsCount || 0) + 1;
    const checklist = this.computeLeadChecklist({
      ...lead,
      callsCount: newCallsCount,
      lastCallOutcome: outcome,
    });

    const leadUpdateData: any = {
      callsCount: newCallsCount,
      lastCallAt: new Date(),
      lastCallOutcome: outcome,
      closingChecklist: checklist as any,
    };

    if (!lead.assignedAgentId && effectiveCloserId) {
      leadUpdateData.assignedAgentId = effectiveCloserId;
    }
    if (outcome === 'CLOSED_WON') {
      leadUpdateData.nextStep = 'Paiement';
      leadUpdateData.conversationStage = 'CONVERSION';
    }

    const updatedLead = await prisma.lead.update({
      where: { id: lead.id },
      data: leadUpdateData,
      include: {
        assignedAgent: { select: { id: true, name: true, email: true } },
      },
    });

    // Marquer les tâches d'appel précédentes en attente sur ce prospect comme terminées
    await prisma.closerTask
      .updateMany({
        where: {
          leadId: lead.id,
          status: 'TODO',
          type: { in: ['FIRST_CALL', 'CALL_BACK'] },
        },
        data: { status: 'DONE', completedAt: new Date() },
      })
      .catch(() => undefined);

    // Si un rappel est programmé (ou si le résultat est À rappeler / Pas de réponse), créer automatiquement la tâche dans la To-Do List
    let createdTask: any = null;
    if (parsedCallback) {
      const leadName = [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.realPhone || lead.phone;
      const defaultTitle =
        outcome === 'NO_ANSWER' || outcome === 'UNREACHABLE'
          ? `📞 Relancer par appel ${leadName} (sans réponse au dernier appel)`
          : `📞 Rappeler ${leadName} (${lead.recommendedOffer || 'Suivi closing'})`;

      createdTask = await prisma.closerTask.create({
        data: {
          leadId: lead.id,
          closerId: effectiveCloserId,
          title: (params.taskTitle && params.taskTitle.trim()) || defaultTitle,
          description: `Suite à l'appel du ${new Date().toLocaleString('fr-FR')} : ${summary}`,
          type: 'CALL_BACK',
          priority: outcome === 'ANSWERED_CALLBACK' || lead.qualificationScore >= 60 ? 'HIGH' : 'MEDIUM',
          status: 'TODO',
          dueAt: parsedCallback,
          createdById: effectiveCloserId,
        },
        include: {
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
      });
    }

    emitLeadUpdated(updatedLead);
    return { callLog, lead: updatedLead, createdTask };
  }

  public async getLeadCommunications(leadId: string) {
    const [callLogs, tasks] = await Promise.all([
      prisma.callLog.findMany({
        where: { leadId },
        orderBy: { createdAt: 'desc' },
        include: {
          closer: { select: { id: true, name: true, email: true } },
        },
      }),
      prisma.closerTask.findMany({
        where: { leadId },
        orderBy: [{ status: 'asc' }, { dueAt: 'asc' }],
        include: {
          closer: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);
    return { callLogs, tasks };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // TO-DO LIST CLOSER & NOTIFICATIONS TEMPS RÉEL
  // ═══════════════════════════════════════════════════════════════════════════

  public async ensureInitialCloserTask(leadId: string, closerId: string) {
    const lead = await prisma.lead.findUnique({ where: { id: leadId } });
    // Aucune tâche d'appel automatique tant que le prospect n'a pas atteint au moins 30/100 de qualification
    if (!lead || lead.isClient || (lead.qualificationScore || 0) < 30 || (lead.callsCount || 0) > 0) {
      return null;
    }

    // Ne jamais recréer une tâche de 1er appel si une tâche FIRST_CALL a déjà existé sur ce prospect
    // ou s'il a déjà une tâche en attente (TODO)
    const existingTask = await prisma.closerTask.findFirst({
      where: {
        leadId,
        OR: [{ type: 'FIRST_CALL' }, { status: 'TODO' }],
      },
    });
    if (existingTask) return existingTask;

    const leadName = [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.realPhone || lead.phone;
    const dueAt = new Date(Date.now() + 2 * 3600_000); // À appeler sous 2h
    const task = await prisma.closerTask.create({
      data: {
        leadId,
        closerId,
        title: `📞 Passer le 1er appel de qualification à ${leadName}`,
        description: lead.recommendedOffer
          ? `Offre identifiée : ${lead.recommendedOffer}. Confirmer la date, le nombre de participants et envoyer le tarif.`
          : `Identifier le besoin du prospect et lui présenter l'offre adaptée.`,
        type: 'FIRST_CALL',
        priority: (lead.qualificationScore || 0) >= 60 ? 'HIGH' : 'MEDIUM',
        status: 'TODO',
        dueAt,
        createdById: 'system',
      },
      include: {
        lead: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            realPhone: true,
            recommendedOffer: true,
            qualificationScore: true,
            leadStatus: true,
          },
        },
      },
    });

    emitTaskNotification({
      event: 'TASK_ASSIGNED',
      closerId,
      task,
      lead: task.lead,
      message: `Nouvelle tâche : ${task.title}`,
    });

    return task;
  }

  public async createTask(params: {
    leadId: string;
    closerId?: string | null;
    title: string;
    description?: string | null;
    type?: string;
    priority?: string;
    dueAt?: string | Date | null;
    createdById?: string | null;
  }) {
    const lead = await prisma.lead.findUnique({ where: { id: params.leadId } });
    if (!lead) throw new Error('Prospect introuvable');

    const targetCloserId = params.closerId || lead.assignedAgentId || params.createdById || null;
    const dueDate = params.dueAt ? new Date(params.dueAt) : new Date(Date.now() + 3600_000);

    const task = await prisma.closerTask.create({
      data: {
        leadId: lead.id,
        closerId: targetCloserId,
        title: params.title.trim(),
        description: params.description?.trim() || null,
        type: params.type || 'CALL_BACK',
        priority: params.priority || 'MEDIUM',
        status: 'TODO',
        dueAt: isNaN(dueDate.getTime()) ? new Date(Date.now() + 3600_000) : dueDate,
        createdById: params.createdById || null,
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
            leadStatus: true,
            estimatedAmount: true,
          },
        },
      },
    });

    if (targetCloserId) {
      emitTaskNotification({
        event: 'TASK_ASSIGNED',
        closerId: targetCloserId,
        task,
        lead: task.lead,
        message: `Tâche programmée : ${task.title}`,
      });
    }

    return task;
  }

  public async listTasks(params: {
    closerId?: string;
    leadId?: string;
    filter?: 'all' | 'overdue' | 'today' | 'upcoming' | 'done';
  }) {
    const whereBase: any = {};
    if (params.closerId) whereBase.closerId = params.closerId;
    if (params.leadId) whereBase.leadId = params.leadId;

    const allTasks = await prisma.closerTask.findMany({
      where: whereBase,
      orderBy: [{ status: 'asc' }, { dueAt: 'asc' }],
      include: {
        closer: { select: { id: true, name: true, email: true } },
        lead: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            realPhone: true,
            company: true,
            recommendedOffer: true,
            quotedPrice: true,
            estimatedAmount: true,
            participantsCount: true,
            preferredDate: true,
            qualificationScore: true,
            leadStatus: true,
            isClient: true,
            callsCount: true,
            lastCallAt: true,
            lastCallOutcome: true,
          },
        },
      },
      take: 300,
    });

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    const overdue = allTasks.filter((t) => t.status === 'TODO' && new Date(t.dueAt) < now);
    const today = allTasks.filter(
      (t) =>
        t.status === 'TODO' &&
        new Date(t.dueAt) >= startOfToday &&
        new Date(t.dueAt) <= endOfToday
    );
    const upcoming = allTasks.filter((t) => t.status === 'TODO' && new Date(t.dueAt) > endOfToday);
    const done = allTasks.filter((t) => t.status === 'DONE');
    const unread = allTasks.filter((t) => t.status === 'TODO' && !t.isRead);

    let filtered = allTasks;
    if (params.filter === 'overdue') filtered = overdue;
    else if (params.filter === 'today') {
      // Inclure les tâches en retard + celles du jour pour que le closer ne rate rien aujourd'hui
      filtered = allTasks.filter((t) => t.status === 'TODO' && new Date(t.dueAt) <= endOfToday);
    } else if (params.filter === 'upcoming') filtered = upcoming;
    else if (params.filter === 'done') filtered = done;

    return {
      tasks: filtered,
      counts: {
        totalTodo: allTasks.filter((t) => t.status === 'TODO').length,
        overdue: overdue.length,
        today: today.length,
        urgentTodayAndOverdue: allTasks.filter((t) => t.status === 'TODO' && new Date(t.dueAt) <= endOfToday).length,
        upcoming: upcoming.length,
        done: done.length,
        unread: unread.length,
      },
    };
  }

  public async updateTask(
    taskId: string,
    data: { status?: string; isRead?: boolean; title?: string; dueAt?: string | Date },
    actorId?: string
  ) {
    const updatePayload: any = {};
    if (data.status === 'DONE') {
      updatePayload.status = 'DONE';
      updatePayload.completedAt = new Date();
      updatePayload.isRead = true;
    } else if (data.status === 'TODO') {
      updatePayload.status = 'TODO';
      updatePayload.completedAt = null;
    } else if (data.status === 'CANCELLED') {
      updatePayload.status = 'CANCELLED';
    }
    if (typeof data.isRead === 'boolean') updatePayload.isRead = data.isRead;
    if (data.title && data.title.trim()) updatePayload.title = data.title.trim();
    if (data.dueAt) {
      const d = new Date(data.dueAt);
      if (!isNaN(d.getTime())) updatePayload.dueAt = d;
    }

    const updated = await prisma.closerTask.update({
      where: { id: taskId },
      data: updatePayload,
      include: {
        closer: { select: { id: true, name: true } },
        lead: { select: { id: true, firstName: true, lastName: true, phone: true, realPhone: true } },
      },
    });

    await prisma.auditLog
      .create({
        data: {
          actorId: actorId || 'closer',
          action: 'closer_task.updated',
          entityId: taskId,
          metadata: updatePayload,
        },
      })
      .catch(() => undefined);

    return updated;
  }

  public async markAllTasksRead(closerId?: string) {
    const where: any = { status: 'TODO', isRead: false };
    if (closerId) where.closerId = closerId;
    const res = await prisma.closerTask.updateMany({
      where,
      data: { isRead: true },
    });
    return { updated: res.count };
  }

  public async deleteTask(taskId: string) {
    await prisma.closerTask.delete({ where: { id: taskId } });
    return { deleted: true };
  }

  /**
   * Vérifie périodiquement les tâches arrivées à échéance et pousse une notification temps réel au closer.
   */
  public async checkDueTasksAndNotify() {
    try {
      const now = new Date();
      const dueTasks = await prisma.closerTask.findMany({
        where: {
          status: 'TODO',
          notifiedAt: null,
          dueAt: { lte: now },
        },
        include: {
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
        take: 25,
      });

      for (const task of dueTasks) {
        await prisma.closerTask.update({
          where: { id: task.id },
          data: { notifiedAt: now, isRead: false },
        });

        emitTaskNotification({
          event: 'TASK_DUE',
          closerId: task.closerId,
          task,
          lead: task.lead,
          message: `⏰ Échéance rappel : ${task.title}`,
        });
      }
    } catch {
      // Silencieux si la table n'est pas encore créée
    }
  }
}

export const closingService = new ClosingService();
