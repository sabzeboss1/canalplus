import { z } from 'zod';
import { prisma } from '../../plugins/prisma.js';

export const ReviewSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  googleReviewUrl: z.string().max(500).default(''),
  trustpilotReviewUrl: z.string().max(500).default(''),
  publicBaseUrl: z.string().max(300).default(''),
  defaultPlatformMode: z.enum(['GOOGLE', 'TRUSTPILOT', 'ROTATION']).default('ROTATION'),
  googleSharePercent: z.coerce.number().int().min(0).max(100).default(70),
  defaultFlowMode: z.enum(['TWO_STEP', 'DIRECT']).default('TWO_STEP'),
  autoTriggerOnChatPurchase: z.boolean().default(true),
  autoTriggerOnCanalRenewal: z.boolean().default(true),
  autoTriggerDelayHours: z.coerce.number().int().min(0).max(168).default(24),
  onlyOncePerCustomer: z.boolean().default(true),
  cooldownDays: z.coerce.number().int().min(7).max(730).default(180),
  maxPerDay: z.coerce.number().int().min(1).max(200).default(12),
  minGapSeconds: z.coerce.number().int().min(30).max(3600).default(120),
  maxGapSeconds: z.coerce.number().int().min(60).max(7200).default(300),
  quietStartHour: z.coerce.number().int().min(0).max(23).default(20),
  quietEndHour: z.coerce.number().int().min(0).max(23).default(9),
  timezone: z.string().default('Africa/Douala'),
  verifyWhatsAppBeforeSend: z.boolean().default(true),
  includeStopFooter: z.boolean().default(true),
  stopFooter: z.string().max(200).default('_Répondez STOP pour ne plus recevoir ce type de message._'),
  templatesFeedbackPrompt: z
    .array(z.string().min(10).max(1200))
    .min(1)
    .max(6)
    .default([
      "Bonjour {prenom} 👋 Merci encore pour votre confiance !\nEn 1 chiffre de *1 à 5* (ou en quelques mots), comment avez-vous trouvé notre service ?",
      "Salut {prenom} 🙂 Votre avis compte beaucoup pour nous ! Comment évaluez-vous votre expérience avec notre équipe de *1 à 5* ?",
    ]),
  templatesLinkInvite: z
    .array(z.string().min(10).max(1200))
    .min(1)
    .max(6)
    .default([
      "Un grand merci {prenom} 🙏 Votre retour positif nous touche !\nPour aider d'autres clients à nous découvrir, pourriez-vous prendre 30 secondes pour déposer ce même avis sur *{plateforme}* ?\n👉 {lien}",
      "Merci infiniment {prenom} ⭐ Si vous avez 30 secondes, un petit avis sur *{plateforme}* nous aiderait énormément :\n👉 {lien}",
    ]),
  templatesDirectInvite: z
    .array(z.string().min(10).max(1200))
    .min(1)
    .max(6)
    .default([
      "Bonjour {prenom} 👋 Merci pour votre confiance ! Votre avis est précieux pour nous améliorer.\nSi vous avez 30 secondes, laissez-nous une note sur *{plateforme}* :\n👉 {lien}",
    ]),
  negativeApologyTemplate: z
    .string()
    .max(1200)
    .default(
      "Merci pour votre franchise {prenom} 🙏 Nous sommes sincèrement désolés que tout n'ait pas été parfait. Un responsable vient d'être alerté et vous recontacte rapidement pour arranger cela."
    ),
});

export type ReviewSettings = z.infer<typeof ReviewSettingsSchema>;

export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = ReviewSettingsSchema.parse({});

const SETTINGS_KEY = 'reviews.settings';
let cache: { value: ReviewSettings; at: number } | null = null;

export function invalidateReviewSettingsCache() {
  cache = null;
}

export async function getReviewSettings(): Promise<ReviewSettings> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } });
    if (row?.value && typeof row.value === 'object') {
      const parsed = ReviewSettingsSchema.safeParse({
        ...DEFAULT_REVIEW_SETTINGS,
        ...(row.value as Record<string, any>),
      });
      if (parsed.success) {
        cache = { value: parsed.data, at: Date.now() };
        return parsed.data;
      }
    }
  } catch {
    // Fallback tests unitaires
  }
  return DEFAULT_REVIEW_SETTINGS;
}

export async function saveReviewSettings(input: unknown): Promise<ReviewSettings> {
  const current = await getReviewSettings();
  const merged =
    input && typeof input === 'object' ? { ...current, ...(input as Record<string, any>) } : current;
  const value = ReviewSettingsSchema.parse(merged);
  if (value.maxGapSeconds < value.minGapSeconds) {
    value.maxGapSeconds = value.minGapSeconds;
  }

  await prisma.appSetting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, value: value as any },
    update: { value: value as any },
  });
  cache = { value, at: Date.now() };
  return value;
}
