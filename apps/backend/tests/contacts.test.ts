import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import {
  buildMultiVcardString,
  normalizeContactPhone,
  renderContactInvite,
} from '../src/modules/contacts/contacts.service.js';
import { whatsAppService } from '../src/modules/whatsapp/whatsapp.service.js';

describe('Module Contacts & Statuts WhatsApp — vCard & Utilitaires', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('normalise les numéros et génère un message d’invitation propre', () => {
    expect(normalizeContactPhone('699112233')).toBe('+237699112233');
    const msg = renderContactInvite('Astuce {prenom}, enregistrez {entreprise} !', 'Jean Mbarga', 'Espace Canal+');
    expect(msg).toBe('Astuce Jean, enregistrez Espace Canal+ !');
  });

  it('génère un fichier vCard 3.0 (.vcf) multi-contacts valide avec préfixe', () => {
    const vcf = buildMultiVcardString(
      [
        { fullName: 'Jean Mbarga', phone: '+237699112233', note: 'Canal+' },
        { fullName: 'Alice Fotso', phone: '+237677889900' },
      ],
      'C+'
    );
    expect(vcf).toContain('BEGIN:VCARD');
    expect(vcf).toContain('FN:C+ Jean Mbarga');
    expect(vcf).toContain('TEL;TYPE=CELL:+237699112233');
    expect(vcf).toContain('FN:C+ Alice Fotso');
    expect(vcf).toContain('END:VCARD');
  });

  it('envoie les fichiers Evolution API en base64 brut (sans préfixe data URI) et bascule en Data URI si HTTP 400', async () => {
    const postSpy = vi
      .spyOn(axios, 'post')
      .mockRejectedValueOnce({ response: { status: 400, data: { message: 'need data uri' } } })
      .mockResolvedValueOnce({ data: { key: { id: 'ok-1' } } });

    const res = await whatsAppService.sendWhatsAppMedia({
      phone: '+237699112233',
      mediaBase64OrUrl: 'data:application/pdf;base64,JVBERi0xLjQ=',
      mediatype: 'document',
      mimetype: 'application/pdf',
      fileName: 'test.pdf',
      caption: 'Test',
    });

    expect(postSpy).toHaveBeenCalledTimes(2);
    expect((postSpy.mock.calls[0][1] as any).media).toBe('JVBERi0xLjQ=');
    expect((postSpy.mock.calls[1][1] as any).media).toBe('data:application/pdf;base64,JVBERi0xLjQ=');
    expect(res?.key?.id).toBe('ok-1');
  });
});
