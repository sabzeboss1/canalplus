import { z } from 'zod';
import { prisma } from '../../plugins/prisma.js';

export const BouquetOptionSchema = z.object({
  code: z.string().min(1).max(60),
  label: z.string().min(1).max(80),
  monthlyPriceFcfa: z.coerce.number().int().min(0),
});

export const CanalSettingsSchema = z.object({
  autoRemindersEnabled: z.boolean().default(true),
  reminderDaysBefore: z
    .array(z.coerce.number().int().min(0).max(30))
    .min(1)
    .max(5)
    .default([4, 3, 1]),
  postExpiryDays: z.array(z.coerce.number().int().min(1).max(30)).max(3).default([1]),
  quietStartHour: z.coerce.number().int().min(0).max(23).default(20),
  quietEndHour: z.coerce.number().int().min(0).max(23).default(8),
  timezone: z.string().default('Africa/Douala'),
  minGapSeconds: z.coerce.number().int().min(5).max(3600).default(30),
  maxGapSeconds: z.coerce.number().int().min(10).max(7200).default(90),
  maxPerDay: z.coerce.number().int().min(1).max(1000).default(100),
  autoForwardToManager: z.boolean().default(true),
  defaultPaymentManagerId: z.string().nullable().optional().default(null),
  autoSendPaymentInstructions: z.boolean().default(true),
  paymentInstructions: z
    .string()
    .max(1200)
    .default(
      "Parfait {prenom} ✅ Votre demande de réabonnement pour le décodeur *{decodeur}* ({formule} - {montant}) est bien transmise à notre service paiement.\n\nVous pouvez régler par :\n• Orange Money / MTN MoMo : indiquez votre mode préféré ou envoyez la capture du transfert ici.\nUn conseiller valide votre réactivation immédiatement !"
    ),
  confirmationTemplate: z
    .string()
    .max(1200)
    .default(
      "🎉 Merci {prenom} ! Votre paiement a été validé.\nVotre abonnement Canal+ (*{formule}*, décodeur *{decodeur}*) est réactivé jusqu'au *{date_fin}*.\nBon visionnage ! 📺"
    ),
  includeStopFooter: z.boolean().default(true),
  stopFooter: z.string().max(200).default('_Répondez STOP pour ne plus recevoir de rappels._'),
  templatesBeforeExpiry: z
    .array(z.string().min(10).max(1200))
    .min(1)
    .max(8)
    .default([
      "Bonjour {prenom} 👋 Votre abonnement Canal+ (*{formule}*, décodeur *{decodeur}*) arrive à expiration le *{date_fin}* (dans {jours_restants}).\n\nSouhaitez-vous déjà préparer votre réabonnement ({montant}) ?\nRépondez simplement :\n1️⃣ *OUI* pour payer maintenant\n2️⃣ *CHANGER* de formule\n3️⃣ *PLUS TARD*",
      "Bonjour {prenom} 📺 Petit rappel : votre formule Canal+ *{formule}* (décodeur *{decodeur}*) se termine dans {jours_restants} (le *{date_fin}*).\n\nPour éviter toute coupure, voulez-vous renouveler maintenant ? Répondez *1* (Oui, je paie), *2* (Changer de bouquet) ou *3* (Plus tard).",
      "Salut {prenom} 🙂 Votre réabonnement Canal+ arrive bientôt à échéance le *{date_fin}* pour le décodeur *{decodeur}* (*{formule}* — {montant}).\n\nDites-moi si vous êtes prêt(e) à payer (tapez *1* ou *OUI*) afin que je vous mette en relation avec le gestionnaire de paiement !",
    ]),
  templatesLastDay: z
    .array(z.string().min(10).max(1200))
    .min(1)
    .max(5)
    .default([
      "⏰ Dernier rappel {prenom} : votre abonnement Canal+ (*{formule}*, décodeur *{decodeur}*) expire *demain ({date_fin})*.\nRépondez *1* ou *OUI* pour renouveler sans coupure ({montant}).",
    ]),
  templatesPostExpiry: z
    .array(z.string().min(10).max(1200))
    .min(1)
    .max(5)
    .default([
      "Bonjour {prenom} 📺 Votre abonnement Canal+ (*{formule}*, décodeur *{decodeur}*) a expiré le *{date_fin}*.\nRépondez *1* ou *OUI* si vous souhaitez le réactiver en quelques minutes ({montant}).",
    ]),
  bouquetCatalog: z.array(BouquetOptionSchema).min(1).default([
    { code: 'ACCESS', label: 'Access', monthlyPriceFcfa: 5000 },
    { code: 'ACCESS+', label: 'Access+', monthlyPriceFcfa: 10000 },
    { code: 'EVASION', label: 'Évasion', monthlyPriceFcfa: 10000 },
    { code: 'ESSENTIEL+', label: 'Essentiel+', monthlyPriceFcfa: 15000 },
    { code: 'EVASION+', label: 'Évasion+', monthlyPriceFcfa: 20000 },
    { code: 'TOUT_CANAL', label: 'Tout Canal+', monthlyPriceFcfa: 40000 },
  ]),
});

export type CanalSettings = z.infer<typeof CanalSettingsSchema>;

export const DEFAULT_CANAL_SETTINGS: CanalSettings = CanalSettingsSchema.parse({});

const CANAL_SETTINGS_KEY = 'canalplus.settings';
let cache: { value: CanalSettings; at: number } | null = null;

export function invalidateCanalSettingsCache() {
  cache = null;
}

export async function getCanalSettings(): Promise<CanalSettings> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: CANAL_SETTINGS_KEY } });
    if (row?.value && typeof row.value === 'object') {
      const parsed = CanalSettingsSchema.safeParse({
        ...DEFAULT_CANAL_SETTINGS,
        ...(row.value as Record<string, any>),
      });
      if (parsed.success) {
        cache = { value: parsed.data, at: Date.now() };
        return parsed.data;
      }
    }
  } catch {
    // Fallback si table AppSetting absente lors de tests unitaires
  }
  return DEFAULT_CANAL_SETTINGS;
}

export async function saveCanalSettings(input: unknown): Promise<CanalSettings> {
  const current = await getCanalSettings();
  const merged =
    input && typeof input === 'object' ? { ...current, ...(input as Record<string, any>) } : current;
  const value = CanalSettingsSchema.parse(merged);
  if (value.maxGapSeconds < value.minGapSeconds) {
    value.maxGapSeconds = value.minGapSeconds;
  }
  value.reminderDaysBefore = Array.from(new Set(value.reminderDaysBefore)).sort((a, b) => b - a);
  value.postExpiryDays = Array.from(new Set(value.postExpiryDays)).sort((a, b) => a - b);

  await prisma.appSetting.upsert({
    where: { key: CANAL_SETTINGS_KEY },
    create: { key: CANAL_SETTINGS_KEY, value: value as any },
    update: { value: value as any },
  });
  cache = { value, at: Date.now() };
  return value;
}
