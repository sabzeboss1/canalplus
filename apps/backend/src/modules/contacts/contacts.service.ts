import ExcelJS from 'exceljs';
import { prisma } from '../../plugins/prisma.js';
import { whatsAppService } from '../whatsapp/whatsapp.service.js';
import { ContactCardSettings, getContactCardSettings } from './contacts.settings.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function normalizeContactPhone(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('@lid')) return trimmed;
  let digits = trimmed.split('@')[0].replace(/\D/g, '');
  if ((digits.startsWith('06') || digits.startsWith('07')) && digits.length === 10) {
    digits = '33' + digits.substring(1);
  }
  if (digits.startsWith('6') && digits.length === 9) {
    digits = '237' + digits;
  }
  return digits ? `+${digits}` : '';
}

export function renderContactInvite(template: string, customerName: string, businessName: string): string {
  const firstName = (customerName || '').trim().split(/\s+/)[0] || '';
  return template
    .replace(/\{prenom\}/gi, firstName)
    .replace(/\{nom\}/gi, (customerName || '').trim())
    .replace(/\{entreprise\}/gi, businessName)
    .replace(/[ \t]+([,.])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function buildMultiVcardString(
  contacts: Array<{ fullName: string; phone: string; note?: string }>,
  prefix = ''
): string {
  const cleanPrefix = prefix.trim();
  return contacts
    .map((c) => {
      const digits = c.phone.replace(/\D/g, '');
      if (digits.length < 8) return null;
      const displayName = cleanPrefix ? `${cleanPrefix} ${c.fullName.trim()}` : c.fullName.trim();
      const safeName = displayName.replace(/[\r\n;]/g, ' ').trim();
      return [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `FN:${safeName}`,
        `N:;${safeName};;;`,
        `TEL;TYPE=CELL:+${digits}`,
        c.note ? `NOTE:${c.note.replace(/[\r\n]/g, ' ')}` : '',
        'END:VCARD',
      ]
        .filter(Boolean)
        .join('\r\n');
    })
    .filter(Boolean)
    .join('\r\n');
}

export class ContactsService {
  /**
   * Agrège les contacts uniques depuis CanalSubscriber, Lead et StatusContact.
   */
  public async getUnifiedContacts(params?: { search?: string; filter?: 'all' | 'unsaved' | 'card_not_sent' }) {
    const [subs, leads, standalone] = await Promise.all([
      prisma.canalSubscriber.findMany({
        where: { optOut: false },
        select: {
          id: true,
          phone: true,
          realPhone: true,
          fullName: true,
          contactCardSentAt: true,
          savedInPhone: true,
          savedInPhoneAt: true,
          createdAt: true,
        },
      }),
      prisma.lead.findMany({
        where: { optOut: false },
        select: {
          id: true,
          phone: true,
          realPhone: true,
          firstName: true,
          lastName: true,
          contactCardSentAt: true,
          savedInPhone: true,
          savedInPhoneAt: true,
          createdAt: true,
        },
      }),
      prisma.statusContact.findMany({
        where: { optOut: false },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const byPhone = new Map<
      string,
      {
        phone: string;
        fullName: string;
        source: string;
        contactCardSentAt: Date | null;
        savedInPhone: boolean;
        savedInPhoneAt: Date | null;
        createdAt: Date;
      }
    >();

    const upsertEntry = (entry: {
      phone: string;
      fullName: string;
      source: string;
      contactCardSentAt: Date | null;
      savedInPhone: boolean;
      savedInPhoneAt: Date | null;
      createdAt: Date;
    }) => {
      if (!entry.phone || entry.phone.includes('@lid')) return;
      const existing = byPhone.get(entry.phone);
      if (!existing) {
        byPhone.set(entry.phone, entry);
      } else {
        byPhone.set(entry.phone, {
          ...existing,
          fullName: existing.fullName === 'Client' ? entry.fullName : existing.fullName,
          contactCardSentAt: existing.contactCardSentAt || entry.contactCardSentAt,
          savedInPhone: existing.savedInPhone || entry.savedInPhone,
          savedInPhoneAt: existing.savedInPhoneAt || entry.savedInPhoneAt,
        });
      }
    };

    for (const s of subs) {
      upsertEntry({
        phone: normalizeContactPhone(s.realPhone || s.phone),
        fullName: s.fullName || 'Client Canal+',
        source: 'CANAL_SUBSCRIBER',
        contactCardSentAt: s.contactCardSentAt,
        savedInPhone: s.savedInPhone,
        savedInPhoneAt: s.savedInPhoneAt,
        createdAt: s.createdAt,
      });
    }

    for (const l of leads) {
      const fullName = `${l.firstName || ''} ${l.lastName || ''}`.trim() || 'Client Chat';
      upsertEntry({
        phone: normalizeContactPhone(l.realPhone || l.phone),
        fullName,
        source: 'LEAD',
        contactCardSentAt: l.contactCardSentAt,
        savedInPhone: l.savedInPhone,
        savedInPhoneAt: l.savedInPhoneAt,
        createdAt: l.createdAt,
      });
    }

    for (const c of standalone) {
      upsertEntry({
        phone: normalizeContactPhone(c.realPhone || c.phone),
        fullName: c.fullName,
        source: c.source,
        contactCardSentAt: c.contactCardSentAt,
        savedInPhone: c.savedInPhone,
        savedInPhoneAt: c.savedInPhoneAt,
        createdAt: c.createdAt,
      });
    }

    let list = Array.from(byPhone.values()).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    if (params?.search) {
      const q = params.search.trim().toLowerCase();
      list = list.filter((c) => c.fullName.toLowerCase().includes(q) || c.phone.includes(q));
    }

    if (params?.filter === 'unsaved') {
      list = list.filter((c) => !c.savedInPhone);
    } else if (params?.filter === 'card_not_sent') {
      list = list.filter((c) => !c.contactCardSentAt);
    }

    return list;
  }

  public async getStats() {
    const all = await this.getUnifiedContacts();
    const totalContacts = all.length;
    const cardsSent = all.filter((c) => Boolean(c.contactCardSentAt)).length;
    const cardsNotSent = totalContacts - cardsSent;
    const savedInPhone = all.filter((c) => c.savedInPhone).length;
    const unsavedInPhone = totalContacts - savedInPhone;
    const mutualReady = all.filter((c) => Boolean(c.contactCardSentAt) && c.savedInPhone).length;

    return {
      totalContacts,
      cardsSent,
      cardsNotSent,
      savedInPhone,
      unsavedInPhone,
      mutualReady,
    };
  }

  /**
   * Envoie le message d'invitation aux Statuts + la fiche contact cliquable (1 seule fois par numéro).
   */
  public async sendContactCard(params: {
    phone: string;
    fullName: string;
    force?: boolean;
    settingsOverride?: ContactCardSettings;
  }): Promise<{ sent: boolean; skippedReason?: string; error?: string }> {
    const settings = params.settingsOverride || (await getContactCardSettings());
    if (!settings.enabled) return { sent: false, skippedReason: 'Module désactivé' };
    if (!settings.businessPhone?.trim()) {
      return { sent: false, error: 'Configurez votre numéro WhatsApp professionnel dans Paramètres Statuts & Contacts.' };
    }

    const phone = normalizeContactPhone(params.phone);
    if (!phone) return { sent: false, error: 'Numéro client invalide' };

    if (!params.force) {
      const [sub, lead, sc] = await Promise.all([
        prisma.canalSubscriber.findFirst({ where: { OR: [{ phone }, { realPhone: phone }] }, select: { contactCardSentAt: true, optOut: true } }),
        prisma.lead.findFirst({ where: { OR: [{ phone }, { realPhone: phone }] }, select: { contactCardSentAt: true, optOut: true } }),
        prisma.statusContact.findUnique({ where: { phone }, select: { contactCardSentAt: true, optOut: true } }),
      ]);
      if (sub?.optOut || lead?.optOut || sc?.optOut) {
        return { sent: false, skippedReason: 'Client désinscrit (STOP)' };
      }
      if (sub?.contactCardSentAt || lead?.contactCardSentAt || sc?.contactCardSentAt) {
        return { sent: false, skippedReason: 'Fiche contact déjà envoyée à ce numéro' };
      }
    }

    const inviteText = renderContactInvite(
      settings.inviteMessage,
      params.fullName,
      settings.businessDisplayName
    );

    const txtRes = await whatsAppService.sendWhatsAppMessage(phone, inviteText, { typingDelayMs: 1400 });
    const contactRes = await whatsAppService.sendWhatsAppContact({
      phone,
      fullName: settings.businessDisplayName,
      contactPhone: settings.businessPhone,
      organization: settings.businessOrganization || undefined,
      email: settings.businessEmail || undefined,
    });

    const sentOk = !txtRes?.simulated && !contactRes?.simulated;
    if (sentOk) {
      const now = new Date();
      await Promise.all([
        prisma.canalSubscriber
          .updateMany({ where: { OR: [{ phone }, { realPhone: phone }] }, data: { contactCardSentAt: now } })
          .catch(() => undefined),
        prisma.lead
          .updateMany({ where: { OR: [{ phone }, { realPhone: phone }] }, data: { contactCardSentAt: now } })
          .catch(() => undefined),
        prisma.statusContact
          .upsert({
            where: { phone },
            create: { phone, realPhone: phone, fullName: params.fullName || 'Client', contactCardSentAt: now },
            update: { contactCardSentAt: now },
          })
          .catch(() => undefined),
      ]);
    }

    return {
      sent: sentOk,
      error: sentOk ? undefined : String(contactRes?.error || txtRes?.error || 'WhatsApp déconnecté'),
    };
  }

  /**
   * Lance l'envoi d'une petite vague anti-ban aux clients qui n'ont pas encore reçu la fiche contact.
   */
  public async launchContactCardWave(limitOverride?: number) {
    const settings = await getContactCardSettings();
    const limit = Math.min(limitOverride || settings.maxPerBatch, 50);
    const targets = (await this.getUnifiedContacts({ filter: 'card_not_sent' })).slice(0, limit);

    let sent = 0;
    let skipped = 0;
    for (let i = 0; i < targets.length; i++) {
      if (i > 0) await sleep(Math.min(settings.minGapSeconds, 60) * 1000);
      const res = await this.sendContactCard({
        phone: targets[i].phone,
        fullName: targets[i].fullName,
        settingsOverride: settings,
      });
      if (res.sent) sent++;
      else skipped++;
    }

    return { totalTargeted: targets.length, sent, skipped };
  }

  /**
   * Génère un fichier .vcf multi-contacts pour importer rapidement les clients dans votre téléphone / Google Contacts.
   */
  public async exportVcf(opts?: { onlyUnsaved?: boolean; markSaved?: boolean }): Promise<{ vcf: string; count: number }> {
    const settings = await getContactCardSettings();
    const list = await this.getUnifiedContacts({
      filter: opts?.onlyUnsaved ? 'unsaved' : 'all',
    });

    const vcf = buildMultiVcardString(
      list.map((c) => ({ fullName: c.fullName, phone: c.phone, note: `Source: ${c.source}` })),
      settings.exportPrefix
    );

    if (opts?.markSaved !== false && list.length > 0) {
      const phones = list.map((c) => c.phone);
      const now = new Date();
      await Promise.all([
        prisma.canalSubscriber
          .updateMany({ where: { OR: [{ phone: { in: phones } }, { realPhone: { in: phones } }] }, data: { savedInPhone: true, savedInPhoneAt: now } })
          .catch(() => undefined),
        prisma.lead
          .updateMany({ where: { OR: [{ phone: { in: phones } }, { realPhone: { in: phones } }] }, data: { savedInPhone: true, savedInPhoneAt: now } })
          .catch(() => undefined),
        prisma.statusContact
          .updateMany({ where: { phone: { in: phones } }, data: { savedInPhone: true, savedInPhoneAt: now } })
          .catch(() => undefined),
      ]);
    }

    return { vcf, count: list.length };
  }

  public async addManualContact(fullName: string, rawPhone: string) {
    const phone = normalizeContactPhone(rawPhone);
    if (!phone || phone.includes('@lid')) throw new Error('Numéro de téléphone invalide');
    return prisma.statusContact.upsert({
      where: { phone },
      create: { phone, realPhone: phone, fullName: fullName.trim() || 'Client', source: 'MANUAL' },
      update: { fullName: fullName.trim() || 'Client' },
    });
  }

  public async importFromExcelBuffer(buffer: Buffer) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as any);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error('Feuille Excel vide');

    const headers: string[] = [];
    sheet.getRow(1).eachCell((cell, colNumber) => {
      headers[colNumber] = String(cell.value || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    });

    const findCol = (patterns: string[]) => headers.findIndex((h) => h && patterns.some((p) => h.includes(p)));
    const colName = findCol(['nom', 'client', 'name']);
    const colPhone = findCol(['tel', 'phone', 'whatsapp', 'numero']);
    if (colPhone < 1) throw new Error('Colonne Telephone manquante');

    let imported = 0;
    for (let r = 2; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const rawPhone = String(row.getCell(colPhone).value || '').trim();
      const phone = normalizeContactPhone(rawPhone);
      if (!phone || phone.includes('@lid')) continue;
      const fullName = colName >= 1 ? String(row.getCell(colName).value || 'Client').trim() : 'Client';
      await prisma.statusContact.upsert({
        where: { phone },
        create: { phone, realPhone: phone, fullName: fullName || 'Client', source: 'IMPORT' },
        update: { fullName: fullName || 'Client' },
      });
      imported++;
    }

    return { imported };
  }
}

export const contactsService = new ContactsService();
