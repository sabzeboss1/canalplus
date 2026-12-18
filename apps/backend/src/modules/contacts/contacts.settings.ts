import { z } from 'zod';
import { prisma } from '../../plugins/prisma.js';

export const ContactCardSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  businessDisplayName: z.string().min(1).max(80).default('Espace Canal+'),
  businessPhone: z.string().max(30).default(''),
  businessOrganization: z.string().max(100).default('Espace Canal+ Service Client'),
  businessEmail: z.string().max(120).default(''),
  exportPrefix: z.string().max(20).default('C+'),
  autoSendAfterCanalReply: z.boolean().default(true),
  autoSendAfterLeadConversion: z.boolean().default(true),
  inviteMessage: z
    .string()
    .max(1000)
    .default(
      "Astuce {prenom} 📌 Enregistrez notre numéro *{entreprise}* dans vos contacts pour voir nos promos, programmes et offres exclusives en *Statut WhatsApp* !\n\nAppuyez simplement sur la fiche ci-dessous pour nous enregistrer en 1 seconde 👇"
    ),
  minGapSeconds: z.coerce.number().int().min(20).max(3600).default(45),
  maxPerBatch: z.coerce.number().int().min(1).max(100).default(20),
});

export type ContactCardSettings = z.infer<typeof ContactCardSettingsSchema>;

export const DEFAULT_CONTACT_SETTINGS: ContactCardSettings = ContactCardSettingsSchema.parse({});

const SETTINGS_KEY = 'contacts.vcard.settings';
let cache: { value: ContactCardSettings; at: number } | null = null;

export async function getContactCardSettings(): Promise<ContactCardSettings> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } });
    if (row?.value && typeof row.value === 'object') {
      const parsed = ContactCardSettingsSchema.safeParse({
        ...DEFAULT_CONTACT_SETTINGS,
        ...(row.value as Record<string, any>),
      });
      if (parsed.success) {
        cache = { value: parsed.data, at: Date.now() };
        return parsed.data;
      }
    }
  } catch {
    // Fallback tests
  }
  return DEFAULT_CONTACT_SETTINGS;
}

export async function saveContactCardSettings(input: unknown): Promise<ContactCardSettings> {
  const current = await getContactCardSettings();
  const merged =
    input && typeof input === 'object' ? { ...current, ...(input as Record<string, any>) } : current;
  const value = ContactCardSettingsSchema.parse(merged);

  await prisma.appSetting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, value: value as any },
    update: { value: value as any },
  });
  cache = { value, at: Date.now() };
  return value;
}
