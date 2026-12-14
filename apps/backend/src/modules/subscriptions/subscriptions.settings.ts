import { z } from 'zod';
import { prisma } from '../../plugins/prisma.js';

export const BouquetOptionSchema = z.object({
  code: z.string().min(1).max(60),
  label: z.string().min(1).max(80),
  monthlyPriceFcfa: z.coerce.number().int().min(0),
});

export const CanalSettingsSchema = z.object({
  autoRemindersEnabled: z.boolean().default(true),
  autoSendOnboardingOnCreate: z.boolean().default(false),
  verifyWhatsAppBeforeSend: z.boolean().default(true),
  reminderDaysBefore: z
    .array(z.coerce.number().int().min(0).max(30))
    .min(1)
    .max(5)
    .default([3, 1]),
  postExpiryDays: z.array(z.coerce.number().int().min(1).max(30)).max(3).default([1]),
  quietStartHour: z.coerce.number().int().min(0).max(23).default(20),
  quietEndHour: z.coerce.number().int().min(0).max(23).default(8),
  timezone: z.string().default('Africa/Douala'),
  minGapSeconds: z.coerce.number().int().min(15).max(3600).default(45),
  maxGapSeconds: z.coerce.number().int().min(20).max(7200).default(120),
  maxPerDay: z.coerce.number().int().min(1).max(1000).default(80),
  maxOnboardingPerDay: z.coerce.number().int().min(1).max(500).default(25),
  managerAlertDelayHours: z.coerce.number().int().min(1).max(48).default(2),
  autoForwardToManager: z.boolean().default(true),
  defaultPaymentManagerId: z.string().nullable().optional().default(null),
  autoSendPaymentInstructions: z.boolean().default(true),
  onboardingTemplateKnownDates: z
    .string()
    .max(1200)
    .default(
      "Bonjour {prenom} 👋 Bienvenue dans votre Espace Canal+.\nVotre décodeur *{decodeur}* (*{formule}*) est enregistré chez nous avec une échéance au *{date_fin}*.\n\nSouhaitez-vous recevoir un rappel WhatsApp gratuit 3 jours avant coupure pour renouveler facilement ?\nRépondez *OUI* pour activer le suivi ou *STOP* pour refuser."
    ),
  onboardingTemplateUnknownDates: z
    .string()
    .max(1200)
    .default(
      "Bonjour {prenom} 👋 C'est votre Espace Canal+.\nPour vous accompagner sur votre décodeur *{decodeur}* et vous prévenir à temps avant toute coupure, nous avons besoin de mettre à jour votre dossier.\n\nPouvez-vous nous indiquer :\n1️⃣ Votre *date d'abonnement ou de fin actuelle* (ex: 25/12/2026 ou « il reste 10 jours »)\n2️⃣ Votre *formule actuelle* (si différente de *{formule}*)\n\n_(Répondez STOP si vous ne souhaitez pas de suivi.)_"
    ),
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
  aiSystemPrompt: z
    .string()
    .max(4000)
    .default(
      "Tu es Aïcha, l'assistante WhatsApp officielle de l'Espace Canal+. Tu représentes EXCLUSIVEMENT le service d'abonnement et de réabonnement Canal+ (ne parle jamais de tourisme ou d'un autre secteur).\n\nTES MISSIONS :\n1. Accueillir chaleureusement les abonnés Canal+ avec des réponses courtes, claires et adaptées au mobile.\n2. Si le numéro de décodeur (14 chiffres) ou les dates d'abonnement/expiration du client manquent, lui demander poliment ces informations.\n3. Répondre précisément aux questions sur les formules Canal+ et leurs tarifs mensuels (en utilisant le catalogue fourni).\n4. Dès que le client veut se réabonner ou demande comment payer, classer en WILL_PAY (ou CHANGE_BOUQUET s'il veut changer de formule) pour transmettre immédiatement au gestionnaire de paiement.\n5. Si le client signale un écran noir, code erreur E16/E30 ou paiement déjà effectué non réactivé, classer en SAV_SIGNAL.\n6. Ne confirme jamais qu'un paiement est validé tant que le gestionnaire humain ne l'a pas encaissé."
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
