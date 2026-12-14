import { z } from 'zod';
import axios from 'axios';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../../config/env.js';
import { agentService } from '../agent/agent.service.js';
import { CanalSettings } from './subscriptions.settings.js';

export type CanalRenewalIntent =
  | 'WILL_PAY'
  | 'CHANGE_BOUQUET'
  | 'POSTPONED'
  | 'REFUSED'
  | 'OPT_IN_CONFIRMED'
  | 'DATE_PROVIDED'
  | 'QUESTION'
  | 'SAV_SIGNAL'
  | 'PENDING_REPLY';

export interface DetectedCanalIntent {
  intent: CanalRenewalIntent;
  paymentMethod?: 'ORANGE_MONEY' | 'MTN_MOMO' | 'CASH' | 'BANK_TRANSFER' | null;
  requestedBouquet?: string | null;
  extractedBouquet?: string | null;
  extractedStartDateIso?: string | null;
  extractedEndDateIso?: string | null;
  extractedDecoderNumber?: string | null;
  promisedPayDateIso?: string | null;
  replyMessage?: string | null;
  summary: string;
  confidence: 'high' | 'medium' | 'low';
  source: 'rules' | 'ai';
}

const AiCanalAnalysisSchema = z.object({
  intent: z.enum([
    'WILL_PAY',
    'CHANGE_BOUQUET',
    'POSTPONED',
    'REFUSED',
    'OPT_IN_CONFIRMED',
    'DATE_PROVIDED',
    'QUESTION',
    'SAV_SIGNAL',
    'PENDING_REPLY',
  ]),
  paymentMethod: z.enum(['ORANGE_MONEY', 'MTN_MOMO', 'CASH', 'BANK_TRANSFER']).nullable().optional(),
  requestedBouquet: z.string().nullable().optional(),
  extractedBouquet: z.string().nullable().optional(),
  extractedStartDate: z.string().nullable().optional(), // YYYY-MM-DD
  extractedEndDate: z.string().nullable().optional(),   // YYYY-MM-DD
  extractedDecoderNumber: z.string().nullable().optional(),
  promisedPayDaysFromNow: z.number().int().min(0).max(60).nullable().optional(),
  replyMessage: z.string().nullable().optional(),
  summary: z.string(),
});

const FRENCH_MONTHS: Record<string, number> = {
  janvier: 1,
  janv: 1,
  jan: 1,
  fevrier: 2,
  fevr: 2,
  fev: 2,
  mars: 3,
  mar: 3,
  avril: 4,
  avr: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  juil: 7,
  aout: 8,
  septembre: 9,
  sept: 9,
  sep: 9,
  octobre: 10,
  oct: 10,
  novembre: 11,
  nov: 11,
  decembre: 12,
  dec: 12,
};

function normalizeText(text: string): string {
  return (text || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function addMonthsSafe(base: Date, months: number): Date {
  const d = new Date(base.getTime());
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) d.setDate(0);
  return d;
}

function makeUtcDate(year: number, month1to12: number, day: number): Date | null {
  if (month1to12 < 1 || month1to12 > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month1to12 - 1, day, 12, 0, 0));
  if (d.getUTCMonth() !== month1to12 - 1 || d.getUTCDate() !== day) return null;
  return d;
}

/**
 * Extrait une date de début (souscription) ou de fin (expiration / jours restants)
 * à partir d'un message WhatsApp en français.
 */
export function extractDatesFromFrenchText(
  text: string,
  now = new Date()
): { startDateIso?: string; endDateIso?: string } {
  const norm = normalizeText(text);
  if (!norm) return {};

  const isStartContext = /\b(abonne|souscrit|souscription|paye\s*le|renouvele\s*le|debut|commence|depuis\s*le|pris\s*le)\b/.test(
    norm
  );
  const isEndContext = /\b(fin|finit|expire|expiration|coupure|coupe|echeance|termine|jusqu\s*au|valable)\b/.test(norm);

  // 1. "il me reste X jours" / "dans X jours"
  const remMatch = norm.match(/\b(?:il\s*(?:me\s*)?reste|dans|encore)\s+(\d{1,3})\s+jours?\b/);
  if (remMatch) {
    const days = parseInt(remMatch[1], 10);
    if (days >= 0 && days <= 365) {
      const end = new Date(now.getTime() + days * 86_400_000);
      return {
        endDateIso: end.toISOString(),
        startDateIso: addMonthsSafe(end, -1).toISOString(),
      };
    }
  }

  let parsedDate: Date | null = null;

  // 2. JJ/MM/AAAA ou JJ-MM-AAAA ou JJ/MM
  const numericMatch = norm.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/);
  if (numericMatch) {
    const day = parseInt(numericMatch[1], 10);
    const month = parseInt(numericMatch[2], 10);
    let year = numericMatch[3] ? parseInt(numericMatch[3], 10) : now.getUTCFullYear();
    if (year < 100) year += 2000;
    parsedDate = makeUtcDate(year, month, day);
    // Si aucune année donnée : ajuster l'année selon contexte (souscription passée vs expiration future)
    if (parsedDate && !numericMatch[3]) {
      const diffDays = (parsedDate.getTime() - now.getTime()) / 86_400_000;
      if (isStartContext && diffDays > 15) {
        parsedDate = makeUtcDate(year - 1, month, day);
      } else if (!isStartContext && diffDays < -45) {
        parsedDate = makeUtcDate(year + 1, month, day);
      }
    }
  }

  // 3. "25 décembre 2026" ou "5 dec"
  if (!parsedDate) {
    const monthRegex = new RegExp(`\\b(\\d{1,2})\\s+(${Object.keys(FRENCH_MONTHS).join('|')})(?:\\s+(\\d{4}))?\\b`);
    const mMatch = norm.match(monthRegex);
    if (mMatch) {
      const day = parseInt(mMatch[1], 10);
      const month = FRENCH_MONTHS[mMatch[2]];
      const year = mMatch[3] ? parseInt(mMatch[3], 10) : now.getUTCFullYear();
      parsedDate = makeUtcDate(year, month, day);
      if (parsedDate && !mMatch[3]) {
        const diffDays = (parsedDate.getTime() - now.getTime()) / 86_400_000;
        if (isStartContext && diffDays > 15) {
          parsedDate = makeUtcDate(year - 1, month, day);
        } else if (!isStartContext && diffDays < -45) {
          parsedDate = makeUtcDate(year + 1, month, day);
        }
      }
    }
  }

  // 4. "le 25" (jour du mois sans mois explicite)
  if (!parsedDate) {
    const dayOnly = norm.match(/\ble\s+(\d{1,2})\b/);
    if (dayOnly) {
      const day = parseInt(dayOnly[1], 10);
      if (day >= 1 && day <= 31) {
        const y = now.getUTCFullYear();
        const m = now.getUTCMonth() + 1;
        parsedDate = makeUtcDate(y, m, day);
        if (parsedDate) {
          if (isStartContext && parsedDate > now) {
            // Souscription passée le mois dernier
            const prevMonth = m === 1 ? 12 : m - 1;
            const prevYear = m === 1 ? y - 1 : y;
            parsedDate = makeUtcDate(prevYear, prevMonth, day);
          } else if (!isStartContext && parsedDate < now && now.getUTCDate() - day > 3) {
            // Expiration le mois prochain
            const nextMonth = m === 12 ? 1 : m + 1;
            const nextYear = m === 12 ? y + 1 : y;
            parsedDate = makeUtcDate(nextYear, nextMonth, day);
          }
        }
      }
    }
  }

  if (!parsedDate) return {};

  if (isStartContext && !isEndContext) {
    return {
      startDateIso: parsedDate.toISOString(),
      endDateIso: addMonthsSafe(parsedDate, 1).toISOString(),
    };
  }

  // Par défaut si expiration ou ambiguïté : on considère que la date donnée est la fin d'abonnement
  // si elle est future, sinon si passée de moins de 32 jours sans contexte fin explicite, on vérifie :
  if (!isEndContext && parsedDate < now && (now.getTime() - parsedDate.getTime()) / 86_400_000 <= 32) {
    return {
      startDateIso: parsedDate.toISOString(),
      endDateIso: addMonthsSafe(parsedDate, 1).toISOString(),
    };
  }

  return {
    endDateIso: parsedDate.toISOString(),
    startDateIso: addMonthsSafe(parsedDate, -1).toISOString(),
  };
}

function detectPaymentMethod(norm: string): DetectedCanalIntent['paymentMethod'] {
  if (/\b(om|orange\s*money|orange)\b/.test(norm)) return 'ORANGE_MONEY';
  if (/\b(momo|mtn\s*money|mtn\s*momo|mobile\s*money)\b/.test(norm)) return 'MTN_MOMO';
  if (/\b(cash|espece|especes|agence|boutique)\b/.test(norm)) return 'CASH';
  if (/\b(virement|banque|carte)\b/.test(norm)) return 'BANK_TRANSFER';
  return null;
}

function detectBouquetMention(norm: string): string | null {
  if (/tout\s*canal/.test(norm)) return 'TOUT CANAL+';
  if (/evasion\s*\+|evasion\s*plus/.test(norm)) return 'EVASION+';
  if (/evasion/.test(norm)) return 'EVASION';
  if (/essentiel\s*\+|essentiel\s*plus/.test(norm)) return 'ESSENTIEL+';
  if (/access\s*\+|access\s*plus/.test(norm)) return 'ACCESS+';
  if (/access/.test(norm)) return 'ACCESS';
  return null;
}

function detectDecoderMention(text: string): string | null {
  const m = text.match(/\b(\d{10,16})\b/);
  return m ? m[1] : null;
}

/**
 * Détection déterministe rapide d'intention de paiement & extraction de date Canal+.
 * Retourne null si le message nécessite l'analyse IA (question ouverte ou phrase complexe).
 */
export function detectCanalIntentByRules(
  text: string,
  opts?: { datesConfirmed?: boolean; awaitingOnboarding?: boolean }
): DetectedCanalIntent | null {
  const norm = normalizeText(text);
  if (!norm) return null;

  const paymentMethod = detectPaymentMethod(norm);
  const bouquetMention = detectBouquetMention(norm);
  const extractedDecoderNumber = detectDecoderMention(text);
  const dates = extractDatesFromFrenchText(text);

  // Si le client fournit sa date (notamment quand datesConfirmed = false)
  if (dates.endDateIso || dates.startDateIso) {
    return {
      intent: 'DATE_PROVIDED',
      extractedStartDateIso: dates.startDateIso || null,
      extractedEndDateIso: dates.endDateIso || null,
      extractedBouquet: bouquetMention,
      extractedDecoderNumber,
      paymentMethod,
      summary: `Date d'abonnement récupérée (${(dates.endDateIso || dates.startDateIso || '').slice(0, 10)})`,
      confidence: 'high',
      source: 'rules',
    };
  }

  // Choix numériques explicites (1, 2, 3)
  if (/^[1️⃣\s.!]+$/.test(text.trim()) || /^1\b/.test(norm)) {
    return {
      intent: 'WILL_PAY',
      paymentMethod,
      requestedBouquet: bouquetMention,
      summary: 'Client prêt à payer (réponse 1)',
      confidence: 'high',
      source: 'rules',
    };
  }
  if (/^[2️⃣\s.!]+$/.test(text.trim()) || /^2\b/.test(norm)) {
    return {
      intent: 'CHANGE_BOUQUET',
      paymentMethod,
      requestedBouquet: bouquetMention,
      summary: bouquetMention
        ? `Demande de changement vers ${bouquetMention}`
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
      summary: 'Client ne souhaite pas renouveler / refuse le suivi',
      confidence: 'high',
      source: 'rules',
    };
  }

  // Réponse OUI / OK à un message de démarrage (sans mention directe de paiement immédiat)
  if (
    opts?.awaitingOnboarding &&
    /^(oui|ok|okay|daccord|d'accord|yes|avec plaisir|volontiers|bien sur|je veux bien)[.!\s]*$/.test(norm)
  ) {
    return {
      intent: 'OPT_IN_CONFIRMED',
      summary: 'Accord client confirmé pour le suivi Canal+',
      confidence: 'high',
      source: 'rules',
    };
  }

  // Signalement panne / SAV
  if (/\b(image\s*coupee|chaine\s*bloquee|erreur\s*e?\d+|signal|decodeur\s*bloque|deja\s*paye)\b/.test(norm)) {
    return {
      intent: 'SAV_SIGNAL',
      summary: `Signalement SAV / vérification paiement : "${text.trim().slice(0, 100)}"`,
      confidence: 'medium',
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
      requestedBouquet: bouquetMention,
      summary: bouquetMention
        ? `Souhaite passer à ${bouquetMention}`
        : `Souhaite changer de formule : "${text.trim().slice(0, 100)}"`,
      confidence: 'high',
      source: 'rules',
    };
  }

  // Intention claire de paiement (hors simple question sur prix)
  const looksLikePriceQuestion = /\b(combien|quel\s*prix|tarif|coute)\b/.test(norm) && !/\b(je\s*paie|envoyer|numero)\b/.test(norm);
  if (
    !looksLikePriceQuestion &&
    (/^(oui|ok|okay|daccord|d'accord|yes|cest bon|c'est bon|je veux|go)\b/.test(norm) ||
      /\b(je\s*(vais|veux)\s*payer|je\s*paie|je\s*regle|envoie\s*(le\s*)?(numero|code|compte)|quel\s*numero|comment\s*payer|depot|transfert|reabonne|renouveler\s*maintenant|paye\s*(par|avec)?\s*(om|momo|orange|mtn|cash))\b/.test(
        norm
      ) ||
      Boolean(paymentMethod))
  ) {
    const tomorrow = /\bdemain\b/.test(norm);
    return {
      intent: 'WILL_PAY',
      paymentMethod,
      requestedBouquet: bouquetMention,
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

async function callMultiProviderAiForCanal(prompt: string): Promise<string | null> {
  // 1. Gemini multi-modèles via agentService (utilise ai_config persisté en base)
  if (env.GEMINI_API_KEY && (env.AI_PROVIDER === 'gemini' || (!env.OPENAI_API_KEY && !env.ANTHROPIC_API_KEY))) {
    const models = agentService.getCandidateGeminiModels();
    for (const model of models) {
      try {
        const resp = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`,
          {
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.15, responseMimeType: 'application/json' },
          },
          { timeout: 8000 }
        );
        const text = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return text;
      } catch {
        // Essayer le modèle candidat suivant
      }
    }
  }

  // 2. Fallback OpenAI
  if (env.OPENAI_API_KEY) {
    try {
      const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });
      const completion = await openai.chat.completions.create({
        model: env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0.15,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }],
      });
      const content = completion.choices?.[0]?.message?.content;
      if (content) return content;
    } catch {
      // Ignorer
    }
  }

  // 3. Fallback Anthropic
  if (env.ANTHROPIC_API_KEY) {
    try {
      const anthropic = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
      const msg = await anthropic.messages.create({
        model: env.ANTHROPIC_MODEL || 'claude-3-5-haiku-20241022',
        max_tokens: 500,
        temperature: 0.15,
        messages: [{ role: 'user', content: prompt }],
      });
      const firstBlock: any = msg.content?.[0];
      if (firstBlock?.text) return firstBlock.text;
    } catch {
      // Ignorer
    }
  }

  return null;
}

function isStrictQuickShortcut(text: string): boolean {
  const clean = (text || '').trim();
  const norm = normalizeText(clean);
  if (!norm) return false;
  return /^[123][️⃣.!?\s]*$/.test(clean) || /^(oui|ok|okay|daccord|d'accord|non|non merci)[.!?\s]*$/.test(norm);
}

/**
 * Analyse intelligente d'une réponse WhatsApp Canal+ :
 * - Micro-raccourcis stricts (1 / 2 / 3 / Oui / Non) pour réponse instantanée
 * - Priorité à l'IA (Gemini multi-modèles / OpenAI / Anthropic) avec Prompt Canal+ pour bien comprendre le besoin
 * - Enrichissement déterministe des dates + filet de sécurité par règles si l'IA est indisponible
 */
export async function analyzeCanalPaymentIntent(params: {
  inboundText: string;
  subscriberName?: string;
  decoderNumber?: string;
  bouquet?: string;
  amountFcfa?: number;
  datesConfirmed?: boolean;
  awaitingOnboarding?: boolean;
  recentMessages?: Array<{ direction: string; content: string }>;
  settings?: CanalSettings;
}): Promise<DetectedCanalIntent> {
  if (isStrictQuickShortcut(params.inboundText)) {
    const quick = detectCanalIntentByRules(params.inboundText, {
      datesConfirmed: params.datesConfirmed,
      awaitingOnboarding: params.awaitingOnboarding,
    });
    if (quick) return quick;
  }

  const hasAnyAiKey = Boolean(env.GEMINI_API_KEY || env.OPENAI_API_KEY || env.ANTHROPIC_API_KEY);
  const todayIso = new Date().toISOString().slice(0, 10);
  const bouquetsText = (params.settings?.bouquetCatalog || [])
    .map((b) => `- ${b.label}: ${b.monthlyPriceFcfa} FCFA/mois`)
    .join('\n');
  const historyText = (params.recentMessages || [])
    .slice(-5)
    .map((m) => `${m.direction === 'outbound' ? 'Assistant' : 'Client'}: ${m.content}`)
    .join('\n');

  const prompt = [
    params.settings?.aiSystemPrompt ||
      "Tu es l'assistant WhatsApp de l'Espace Canal+. Analyse le message client, extrais toute date d'abonnement ou d'expiration, et réponds utilement si besoin.",
    '',
    `Date du jour: ${todayIso}`,
    `Client: ${params.subscriberName || 'Abonné'} | Décodeur: ${params.decoderNumber || 'N/A'} | Formule: ${params.bouquet || 'N/A'} (${params.amountFcfa || 0} FCFA)`,
    `Dates connues en base: ${params.datesConfirmed ? 'OUI' : 'NON (à récupérer)'}`,
    bouquetsText ? `Catalogue bouquets:\n${bouquetsText}` : '',
    historyText ? `Historique récent:\n${historyText}` : '',
    `Dernier message client: """${params.inboundText}"""`,
    '',
    `Retourne STRICTEMENT un JSON valide avec ces champs:`,
    `{"intent":"WILL_PAY|CHANGE_BOUQUET|POSTPONED|REFUSED|OPT_IN_CONFIRMED|DATE_PROVIDED|QUESTION|SAV_SIGNAL|PENDING_REPLY","paymentMethod":null|"ORANGE_MONEY"|"MTN_MOMO"|"CASH"|"BANK_TRANSFER","requestedBouquet":null|string,"extractedBouquet":null|string,"extractedStartDate":null|"YYYY-MM-DD","extractedEndDate":null|"YYYY-MM-DD","extractedDecoderNumber":null|string,"promisedPayDaysFromNow":null|number,"replyMessage":null|string,"summary":"résumé court en français"}`,
  ]
    .filter(Boolean)
    .join('\n');

  const rawAi = hasAnyAiKey ? await callMultiProviderAiForCanal(prompt) : null;
  if (rawAi) {
    try {
      const cleaned = rawAi.replace(/```json|```/g, '').trim();
      const parsed = AiCanalAnalysisSchema.safeParse(JSON.parse(cleaned));
      if (parsed.success) {
        const d = parsed.data;
        const regexDates = extractDatesFromFrenchText(params.inboundText);
        const startDate = d.extractedStartDate
          ? new Date(`${d.extractedStartDate}T12:00:00.000Z`)
          : regexDates.startDateIso
          ? new Date(regexDates.startDateIso)
          : null;
        let endDate = d.extractedEndDate
          ? new Date(`${d.extractedEndDate}T12:00:00.000Z`)
          : regexDates.endDateIso
          ? new Date(regexDates.endDateIso)
          : null;
        if (startDate && !isNaN(startDate.getTime()) && (!endDate || isNaN(endDate.getTime()))) {
          endDate = addMonthsSafe(startDate, 1);
        }
        return {
          intent: d.intent,
          paymentMethod: d.paymentMethod || detectPaymentMethod(normalizeText(params.inboundText)) || null,
          requestedBouquet: d.requestedBouquet || null,
          extractedBouquet: d.extractedBouquet || detectBouquetMention(normalizeText(params.inboundText)) || null,
          extractedStartDateIso: startDate && !isNaN(startDate.getTime()) ? startDate.toISOString() : null,
          extractedEndDateIso: endDate && !isNaN(endDate.getTime()) ? endDate.toISOString() : null,
          extractedDecoderNumber: d.extractedDecoderNumber || detectDecoderMention(params.inboundText) || null,
          promisedPayDateIso:
            typeof d.promisedPayDaysFromNow === 'number'
              ? new Date(Date.now() + d.promisedPayDaysFromNow * 86_400_000).toISOString()
              : null,
          replyMessage: d.replyMessage || null,
          summary: d.summary,
          confidence: 'high',
          source: 'ai',
        };
      }
    } catch {
      // Fallback règles déterministes ci-dessous
    }
  }

  const byRules = detectCanalIntentByRules(params.inboundText, {
    datesConfirmed: params.datesConfirmed,
    awaitingOnboarding: params.awaitingOnboarding,
  });
  if (byRules) return byRules;

  return {
    intent: 'PENDING_REPLY',
    summary: `Réponse reçue à vérifier : "${params.inboundText.trim().slice(0, 120)}"`,
    confidence: 'low',
    source: 'rules',
  };
}
