import { z } from 'zod';
import axios from 'axios';
import { env } from '../../config/env.js';

export type CanalRenewalIntent =
  | 'WILL_PAY'
  | 'CHANGE_BOUQUET'
  | 'POSTPONED'
  | 'REFUSED'
  | 'PENDING_REPLY';

export interface DetectedCanalIntent {
  intent: CanalRenewalIntent;
  paymentMethod?: 'ORANGE_MONEY' | 'MTN_MOMO' | 'CASH' | 'BANK_TRANSFER' | null;
  requestedBouquet?: string | null;
  promisedPayDateIso?: string | null;
  summary: string;
  confidence: 'high' | 'medium' | 'low';
  source: 'rules' | 'ai';
}

const AiCanalIntentSchema = z.object({
  intent: z.enum(['WILL_PAY', 'CHANGE_BOUQUET', 'POSTPONED', 'REFUSED', 'PENDING_REPLY']),
  paymentMethod: z.enum(['ORANGE_MONEY', 'MTN_MOMO', 'CASH', 'BANK_TRANSFER']).nullable().optional(),
  requestedBouquet: z.string().nullable().optional(),
  promisedPayDaysFromNow: z.number().int().min(0).max(60).nullable().optional(),
  summary: z.string(),
});

function normalizeText(text: string): string {
  return (text || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function detectPaymentMethod(norm: string): DetectedCanalIntent['paymentMethod'] {
  if (/\b(om|orange\s*money|orange)\b/.test(norm)) return 'ORANGE_MONEY';
  if (/\b(momo|mtn\s*money|mtn\s*momo|mobile\s*money)\b/.test(norm)) return 'MTN_MOMO';
  if (/\b(cash|espece|especes|agence|boutique)\b/.test(norm)) return 'CASH';
  if (/\b(virement|banque|carte)\b/.test(norm)) return 'BANK_TRANSFER';
  return null;
}

function detectRequestedBouquet(norm: string): string | null {
  if (/tout\s*canal/.test(norm)) return 'TOUT CANAL+';
  if (/evasion\s*\+|evasion\s*plus/.test(norm)) return 'EVASION+';
  if (/evasion/.test(norm)) return 'EVASION';
  if (/essentiel\s*\+|essentiel\s*plus/.test(norm)) return 'ESSENTIEL+';
  if (/access\s*\+|access\s*plus/.test(norm)) return 'ACCESS+';
  if (/access/.test(norm)) return 'ACCESS';
  return null;
}

/**
 * Détection déterministe rapide d'intention de paiement sur réponse WhatsApp Canal+.
 * Retourne null si le message nécessite l'analyse IA (phrase libre ambiguë).
 */
export function detectCanalIntentByRules(text: string): DetectedCanalIntent | null {
  const norm = normalizeText(text);
  if (!norm) return null;

  const paymentMethod = detectPaymentMethod(norm);
  const requestedBouquet = detectRequestedBouquet(norm);

  // Choix numériques explicites envoyés dans nos templates (1, 2, 3)
  if (/^[1️⃣\s.!]+$/.test(text.trim()) || /^1\b/.test(norm)) {
    return {
      intent: 'WILL_PAY',
      paymentMethod,
      requestedBouquet,
      summary: 'Client prêt à payer (réponse 1)',
      confidence: 'high',
      source: 'rules',
    };
  }
  if (/^[2️⃣\s.!]+$/.test(text.trim()) || /^2\b/.test(norm)) {
    return {
      intent: 'CHANGE_BOUQUET',
      paymentMethod,
      requestedBouquet,
      summary: requestedBouquet
        ? `Demande de changement vers ${requestedBouquet}`
        : 'Client souhaite changer de formule (réponse 2)',
      confidence: 'high',
      source: 'rules',
    };
  }
  if (/^[3️⃣\s.!]+$/.test(text.trim()) || /^3\b/.test(norm)) {
    return {
      intent: 'POSTPONED',
      paymentMethod: null,
      summary: 'Client souhaite reporter le paiement (réponse 3)',
      confidence: 'high',
      source: 'rules',
    };
  }

  // Refus clair
  if (
    /\b(non\s*merci|pas\s*ce\s*mois|je\s*ne\s*renouvelle\s*pas|plus\s*interesse|resilier|annuler\s*l?abonnement)\b/.test(
      norm
    ) ||
    /^non[.!\s]*$/.test(norm)
  ) {
    return {
      intent: 'REFUSED',
      summary: 'Client ne souhaite pas renouveler pour le moment',
      confidence: 'high',
      source: 'rules',
    };
  }

  // Report clair
  if (
    /\b(plus\s*tard|fin\s*du\s*mois|semaine\s*prochaine|mois\s*prochain|pas\s*encore\s*pret|pas\s*d?argent\s*maintenant|attendez|apres)\b/.test(
      norm
    )
  ) {
    const promisedDays = /\bdemain\b/.test(norm) ? 1 : /\bsemaine\s*prochaine\b/.test(norm) ? 7 : null;
    return {
      intent: 'POSTPONED',
      promisedPayDateIso: promisedDays
        ? new Date(Date.now() + promisedDays * 86_400_000).toISOString()
        : null,
      summary: `Paiement reporté : "${text.trim().slice(0, 120)}"`,
      confidence: 'medium',
      source: 'rules',
    };
  }

  // Changement de formule clair
  if (
    /\b(changer|change|passer\s*(a|sur|au)|augmenter|reduire|baisser|autre\s*formule|autre\s*bouquet)\b/.test(
      norm
    )
  ) {
    return {
      intent: 'CHANGE_BOUQUET',
      paymentMethod,
      requestedBouquet,
      summary: requestedBouquet
        ? `Souhaite passer à ${requestedBouquet}`
        : `Souhaite changer de formule : "${text.trim().slice(0, 100)}"`,
      confidence: 'high',
      source: 'rules',
    };
  }

  // Intention claire de paiement
  if (
    /^(oui|ok|okay|daccord|d'accord|yes|cest bon|c'est bon|je veux|go)\b/.test(norm) ||
    /\b(je\s*(vais|veux)\s*payer|je\s*paie|je\s*regle|envoie\s*(le\s*)?(numero|code|compte)|quel\s*numero|comment\s*payer|depot|transfert|reabonne|renouveler\s*maintenant|paye\s*(par|avec)?\s*(om|momo|orange|mtn|cash))\b/.test(
      norm
    ) ||
    Boolean(paymentMethod)
  ) {
    const tomorrow = /\bdemain\b/.test(norm);
    return {
      intent: 'WILL_PAY',
      paymentMethod,
      requestedBouquet,
      promisedPayDateIso: tomorrow ? new Date(Date.now() + 86_400_000).toISOString() : null,
      summary: paymentMethod
        ? `Prêt à payer (${paymentMethod}) : "${text.trim().slice(0, 100)}"`
        : `Intention de paiement confirmée : "${text.trim().slice(0, 100)}"`,
      confidence: 'high',
      source: 'rules',
    };
  }

  return null;
}

/**
 * Analyse l'intention d'un abonné Canal+ (règles rapides d'abord, puis Gemini si configuré).
 */
export async function analyzeCanalPaymentIntent(params: {
  inboundText: string;
  bouquet?: string;
  amountFcfa?: number;
}): Promise<DetectedCanalIntent> {
  const byRules = detectCanalIntentByRules(params.inboundText);
  if (byRules) return byRules;

  // Fallback IA léger via Gemini si clé disponible (pour phrases libres complexes)
  if (env.GEMINI_API_KEY) {
    try {
      const prompt = [
        `Tu es un analyseur d'intention pour un service de réabonnement Canal+.`,
        `Abonnement actuel: ${params.bouquet || 'N/A'} (${params.amountFcfa || 0} FCFA).`,
        `Message du client: """${params.inboundText}"""`,
        `Classe l'intention dans exactement un des codes: WILL_PAY (veut payer/renouveler ou demande comment payer), CHANGE_BOUQUET (veut changer de formule), POSTPONED (paiera plus tard), REFUSED (refuse), PENDING_REPLY (question autre ou pas clair).`,
        `Réponds STRICTEMENT en JSON valide: {"intent":"...","paymentMethod":null|"ORANGE_MONEY"|"MTN_MOMO"|"CASH"|"BANK_TRANSFER","requestedBouquet":null|string,"promisedPayDaysFromNow":null|number,"summary":"résumé court en français"}`,
      ].join('\n');

      const model = env.GEMINI_MODEL || 'gemini-flash-latest';
      const resp = await axios.post(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`,
        {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        },
        { timeout: 6000 }
      );
      const rawText = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const cleaned = rawText.replace(/```json|```/g, '').trim();
      const parsed = AiCanalIntentSchema.safeParse(JSON.parse(cleaned));
      if (parsed.success) {
        const d = parsed.data;
        return {
          intent: d.intent,
          paymentMethod: d.paymentMethod || null,
          requestedBouquet: d.requestedBouquet || null,
          promisedPayDateIso:
            typeof d.promisedPayDaysFromNow === 'number'
              ? new Date(Date.now() + d.promisedPayDaysFromNow * 86_400_000).toISOString()
              : null,
          summary: d.summary,
          confidence: 'medium',
          source: 'ai',
        };
      }
    } catch {
      // Silencieux : fallback déterministe ci-dessous
    }
  }

  return {
    intent: 'PENDING_REPLY',
    summary: `Réponse reçue à vérifier : "${params.inboundText.trim().slice(0, 120)}"`,
    confidence: 'low',
    source: 'rules',
  };
}
