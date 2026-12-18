import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  buildShortLink,
  normalizeReviewPhone,
  renderReviewTemplate,
  resolvePlatformTarget,
  reviewsService,
} from '../src/modules/reviews/reviews.service.js';
import { detectReviewFeedbackByRules } from '../src/modules/reviews/reviews.intent.js';
import { DEFAULT_REVIEW_SETTINGS } from '../src/modules/reviews/reviews.settings.js';
import { prisma } from '../src/plugins/prisma.js';

describe('Module Avis Google & Trustpilot — Utilitaires & Liens', () => {
  it('normalise les numéros de téléphone WhatsApp', () => {
    expect(normalizeReviewPhone('699112233')).toBe('+237699112233');
    expect(normalizeReviewPhone('0612345678')).toBe('+33612345678');
  });

  it('sélectionne la plateforme cible selon le mode et les URLs disponibles', () => {
    const settings = {
      ...DEFAULT_REVIEW_SETTINGS,
      googleReviewUrl: 'https://g.page/r/test/review',
      trustpilotReviewUrl: 'https://fr.trustpilot.com/evaluate/test.cm',
      googleSharePercent: 100,
    };

    expect(resolvePlatformTarget('GOOGLE', settings)?.platform).toBe('GOOGLE');
    expect(resolvePlatformTarget('TRUSTPILOT', settings)?.platform).toBe('TRUSTPILOT');
    expect(resolvePlatformTarget('ROTATION', settings)?.platform).toBe('GOOGLE');

    const onlyGoogle = { ...settings, trustpilotReviewUrl: '' };
    expect(resolvePlatformTarget('TRUSTPILOT', onlyGoogle)?.platform).toBe('GOOGLE');

    const noUrl = { ...settings, googleReviewUrl: '', trustpilotReviewUrl: '' };
    expect(resolvePlatformTarget('ROTATION', noUrl)).toBeNull();
  });

  it('formate les messages et liens courts traçables /api/r/:code', () => {
    const link = buildShortLink('abc123', {
      ...DEFAULT_REVIEW_SETTINGS,
      publicBaseUrl: 'https://canal.bossseo.net/',
    });
    expect(link).toBe('https://canal.bossseo.net/api/r/abc123');

    const msg = renderReviewTemplate('Merci {prenom}, donnez votre avis sur {plateforme} : {lien}', {
      customerName: 'Cyrille Sabze',
      platform: 'TRUSTPILOT',
      shortLink: link,
    });
    expect(msg).toContain('Merci Cyrille');
    expect(msg).toContain('Trustpilot');
    expect(msg).toContain('https://canal.bossseo.net/api/r/abc123');
  });
});

describe('Module Avis — Analyse de satisfaction & Règle 1 fois par client', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('détecte les notes 1-5 et les retours positifs / négatifs', () => {
    expect(detectReviewFeedbackByRules('5')?.sentiment).toBe('POSITIVE');
    expect(detectReviewFeedbackByRules('4/5')?.sentiment).toBe('POSITIVE');
    expect(detectReviewFeedbackByRules('2')?.sentiment).toBe('NEGATIVE');
    expect(detectReviewFeedbackByRules('Super service, rapide et pro !')?.sentiment).toBe('POSITIVE');
    expect(detectReviewFeedbackByRules('Je ne suis pas satisfait, trop lent')?.sentiment).toBe('NEGATIVE');
  });

  it('bloque une deuxième sollicitation si le client a déjà reçu une demande (onlyOncePerCustomer)', async () => {
    const findFirstSpy = vi
      .spyOn(prisma.reviewRequest, 'findFirst')
      .mockResolvedValueOnce(null as any) // pas d'opt-out
      .mockResolvedValueOnce({ id: 'rev_1', phone: '+237699112233', status: 'LINK_SENT' } as any);

    const res = await reviewsService.hasCustomerAlreadyBeenSolicited('699112233', {
      ...DEFAULT_REVIEW_SETTINGS,
      onlyOncePerCustomer: true,
    });

    expect(findFirstSpy).toHaveBeenCalledTimes(2);
    expect(res.blocked).toBe(true);
    expect(res.reason).toContain('1 fois');
  });

  it("autorise la sollicitation si le client n'a jamais été contacté", async () => {
    vi.spyOn(prisma.reviewRequest, 'findFirst').mockResolvedValue(null as any);

    const res = await reviewsService.hasCustomerAlreadyBeenSolicited('699112233', {
      ...DEFAULT_REVIEW_SETTINGS,
      onlyOncePerCustomer: true,
    });

    expect(res.blocked).toBe(false);
  });
});
