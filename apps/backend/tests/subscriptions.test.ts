import { describe, it, expect } from 'vitest';
import {
  addMonthsToDate,
  computeDaysRemaining,
  computeLiveStatus,
  normalizeCanalPhone,
  renderCanalTemplate,
  resolveReminderTypeForDays,
} from '../src/modules/subscriptions/subscriptions.service.js';
import { detectCanalIntentByRules } from '../src/modules/subscriptions/subscriptions.intent.js';
import { DEFAULT_CANAL_SETTINGS } from '../src/modules/subscriptions/subscriptions.settings.js';

describe('Module Canal+ — Utilitaires Dates, Templates & Rappels', () => {
  it('normalise les numéros camerounais et français au format E.164', () => {
    expect(normalizeCanalPhone('699112233')).toBe('+237699112233');
    expect(normalizeCanalPhone('237699112233@s.whatsapp.net')).toBe('+237699112233');
    expect(normalizeCanalPhone('0612345678')).toBe('+33612345678');
  });

  it('ajoute correctement N mois en gérant les fins de mois', () => {
    const jan31 = new Date('2026-01-31T00:00:00.000Z');
    const feb = addMonthsToDate(jan31, 1);
    expect(feb.toISOString().slice(0, 10)).toBe('2026-02-28');

    const dec10 = new Date('2026-12-10T00:00:00.000Z');
    const mar10 = addMonthsToDate(dec10, 3);
    expect(mar10.toISOString().slice(0, 10)).toBe('2027-03-10');
  });

  it('calcule les jours restants et sélectionne le bon palier J-4 / J-3 / J-1 / J+1', () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    const in3Days = new Date('2026-12-13T10:00:00.000Z');
    const in4Days = new Date('2026-12-14T10:00:00.000Z');
    const yesterday = new Date('2026-12-09T10:00:00.000Z');

    expect(computeDaysRemaining(in3Days, now, 'UTC')).toBe(3);
    expect(computeDaysRemaining(in4Days, now, 'UTC')).toBe(4);
    expect(computeDaysRemaining(yesterday, now, 'UTC')).toBe(-1);

    expect(resolveReminderTypeForDays(4, DEFAULT_CANAL_SETTINGS)).toBe('J_MINUS_4');
    expect(resolveReminderTypeForDays(3, DEFAULT_CANAL_SETTINGS)).toBe('J_MINUS_3');
    expect(resolveReminderTypeForDays(1, DEFAULT_CANAL_SETTINGS)).toBe('J_MINUS_1');
    expect(resolveReminderTypeForDays(-1, DEFAULT_CANAL_SETTINGS)).toBe('J_PLUS_1');
    expect(resolveReminderTypeForDays(10, DEFAULT_CANAL_SETTINGS)).toBeNull();

    expect(computeLiveStatus({ status: 'ACTIVE', endDate: in3Days }, now)).toBe('EXPIRING_SOON');
    expect(computeLiveStatus({ status: 'ACTIVE', endDate: yesterday }, now)).toBe('EXPIRED');
    expect(computeLiveStatus({ status: 'RENEWED', endDate: yesterday }, now)).toBe('RENEWED');
  });

  it('remplace proprement les variables du message WhatsApp Canal+', () => {
    const msg = renderCanalTemplate(
      'Bonjour {prenom}, décodeur {decodeur} ({formule}) expire le {date_fin} dans {jours_restants} pour {montant}.',
      {
        fullName: 'Jean Mbarga',
        decoderNumber: '24100123456789',
        bouquet: 'Évasion+',
        endDate: new Date('2026-12-14T12:00:00.000Z'),
        amountFcfa: 20000,
        daysRemaining: 4,
        timezone: 'UTC',
      }
    );

    expect(msg).toContain('Bonjour Jean');
    expect(msg).toContain('24100123456789');
    expect(msg).toContain('Évasion+');
    expect(msg).toContain('14/12/2026');
    expect(msg).toContain('4 jours');
    expect(msg).toContain('FCFA');
  });
});

describe('Module Canal+ — Détection d’intention de paiement', () => {
  it('détecte une intention de paiement immédiate (1, OUI, OM, MoMo)', () => {
    const r1 = detectCanalIntentByRules('1');
    expect(r1?.intent).toBe('WILL_PAY');

    const r2 = detectCanalIntentByRules('Oui je paie par Orange Money ce soir');
    expect(r2?.intent).toBe('WILL_PAY');
    expect(r2?.paymentMethod).toBe('ORANGE_MONEY');

    const r3 = detectCanalIntentByRules('Envoie le numéro MoMo pour le dépôt');
    expect(r3?.intent).toBe('WILL_PAY');
    expect(r3?.paymentMethod).toBe('MTN_MOMO');
  });

  it('détecte un souhait de changement de formule (2, Évasion+, Tout Canal+)', () => {
    const r1 = detectCanalIntentByRules('2');
    expect(r1?.intent).toBe('CHANGE_BOUQUET');

    const r2 = detectCanalIntentByRules('Je veux changer et passer sur Évasion+');
    expect(r2?.intent).toBe('CHANGE_BOUQUET');
    expect(r2?.requestedBouquet).toBe('EVASION+');
  });

  it('détecte un report (3, fin du mois) ou un refus (non merci)', () => {
    expect(detectCanalIntentByRules('3')?.intent).toBe('POSTPONED');
    expect(detectCanalIntentByRules('Je vais payer à la fin du mois')?.intent).toBe('POSTPONED');
    expect(detectCanalIntentByRules('Non merci pas ce mois')?.intent).toBe('REFUSED');
  });
});
