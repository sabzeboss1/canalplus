import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Contact2,
  Download,
  Upload,
  Send,
  Plus,
  Search,
  CheckCircle2,
  Smartphone,
  Settings2,
  Save,
  Rocket,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth-context';

export const ContactsStatus: React.FC = () => {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<'contacts' | 'settings'>('contacts');
  const [filter, setFilter] = useState<'all' | 'unsaved' | 'card_not_sent'>('all');
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [newContact, setNewContact] = useState({ fullName: '', phone: '' });
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const { data: stats } = useQuery({
    queryKey: ['contacts-stats'],
    queryFn: async () => (await api.get('/api/contacts/stats')).data,
    refetchInterval: 15000,
  });

  const { data: listData, isLoading } = useQuery({
    queryKey: ['contacts-list', { filter, search }],
    queryFn: async () =>
      (await api.get('/api/contacts/status-list', { params: { filter, search: search || undefined } })).data,
    enabled: tab === 'contacts',
    refetchInterval: 15000,
  });

  const { data: settingsData } = useQuery({
    queryKey: ['contacts-settings'],
    queryFn: async () => (await api.get('/api/contacts/settings')).data,
  });

  const [settingsForm, setSettingsForm] = useState<any | null>(null);
  useEffect(() => {
    if (settingsData && !settingsForm) setSettingsForm(settingsData);
  }, [settingsData, settingsForm]);

  const notify = (type: 'ok' | 'err', text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 6000);
  };

  const handleExportVcf = async (onlyUnsaved: boolean) => {
    try {
      const res = await api.get('/api/contacts/export-vcf', {
        params: { onlyUnsaved: String(onlyUnsaved), markSaved: 'true' },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'text/vcard' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `Contacts_Statuts_WhatsApp_${new Date().toISOString().slice(0, 10)}.vcf`;
      a.click();
      window.URL.revokeObjectURL(url);
      queryClient.invalidateQueries({ queryKey: ['contacts-stats'] });
      queryClient.invalidateQueries({ queryKey: ['contacts-list'] });
      notify('ok', 'Fichier .vcf téléchargé ! Ouvrez-le sur votre téléphone ou Google Contacts.');
    } catch {
      notify('err', 'Erreur lors de l’export .vcf');
    }
  };

  const handleSendSingleCard = async (c: { phone: string; fullName: string }) => {
    try {
      const res = await api.post('/api/contacts/send-card', { phone: c.phone, fullName: c.fullName });
      if (res.data?.sent) {
        notify('ok', `Fiche contact envoyée à ${c.fullName}.`);
      } else {
        notify('err', res.data?.skippedReason || res.data?.error || 'Envoi impossible');
      }
      queryClient.invalidateQueries({ queryKey: ['contacts-stats'] });
      queryClient.invalidateQueries({ queryKey: ['contacts-list'] });
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur envoi fiche contact');
    }
  };

  const handleLaunchWave = async () => {
    try {
      const res = await api.post('/api/contacts/launch-cards', {});
      notify('ok', `Vague terminée : ${res.data?.sent || 0} fiche(s) envoyée(s), ${res.data?.skipped || 0} ignorée(s).`);
      queryClient.invalidateQueries({ queryKey: ['contacts-stats'] });
      queryClient.invalidateQueries({ queryKey: ['contacts-list'] });
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur lancement vague');
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/api/contacts/manual', newContact);
      setAddOpen(false);
      setNewContact({ fullName: '', phone: '' });
      queryClient.invalidateQueries({ queryKey: ['contacts-stats'] });
      queryClient.invalidateQueries({ queryKey: ['contacts-list'] });
      notify('ok', 'Contact ajouté.');
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Ajout impossible');
    }
  };

  const handleImportExcel = async (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await api.post('/api/contacts/import', { fileBase64: reader.result });
        notify('ok', `${res.data?.imported || 0} contact(s) importé(s).`);
        queryClient.invalidateQueries({ queryKey: ['contacts-stats'] });
        queryClient.invalidateQueries({ queryKey: ['contacts-list'] });
      } catch (err: any) {
        notify('err', err?.response?.data?.error || 'Erreur import Excel');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.put('/api/contacts/settings', settingsForm);
      setSettingsForm(res.data);
      queryClient.invalidateQueries({ queryKey: ['contacts-settings'] });
      notify('ok', 'Paramètres Statuts & Fiche Contact enregistrés.');
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur sauvegarde paramètres');
    }
  };

  const items: any[] = listData?.items || [];

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center shadow-lg">
            <Contact2 className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              Contacts & Audience Statuts WhatsApp
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              Envoyez votre fiche contact cliquable aux clients (1 fois) et exportez les nouveaux numéros en .vcf pour vos Statuts WhatsApp.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportExcel(f);
              e.target.value = '';
            }}
          />
          {isAdmin && (
            <>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
              >
                <Upload className="w-4 h-4 text-sky-400" />
                <span>Importer Excel</span>
              </button>
              <button
                onClick={handleLaunchWave}
                className="px-3 py-2 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-xs font-semibold text-purple-300 flex items-center gap-1.5"
              >
                <Rocket className="w-4 h-4" />
                <span>Envoyer fiches ({stats?.cardsNotSent ?? 0})</span>
              </button>
            </>
          )}
          <button
            onClick={() => handleExportVcf(true)}
            className="px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" />
            <span>Exporter .vcf nouveaux ({stats?.unsavedInPhone ?? 0})</span>
          </button>
          <button
            onClick={() => setAddOpen(true)}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Ajouter</span>
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs sm:text-sm font-semibold flex items-center justify-between ${
            msg.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          <span>{msg.text}</span>
          <button onClick={() => setMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-[#111b21] border border-slate-800 rounded-2xl p-4">
          <div className="text-xs text-slate-400">Total contacts uniques</div>
          <p className="text-2xl font-black text-white mt-1">{stats?.totalContacts ?? 0}</p>
        </div>
        <div className="bg-[#111b21] border border-purple-500/30 rounded-2xl p-4">
          <div className="text-xs text-purple-300 font-semibold">Fiches contact envoyées</div>
          <p className="text-2xl font-black text-purple-300 mt-1">{stats?.cardsSent ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Restants : {stats?.cardsNotSent ?? 0}</p>
        </div>
        <div className="bg-[#111b21] border border-sky-500/30 rounded-2xl p-4">
          <div className="text-xs text-sky-300 font-semibold">À importer dans votre téléphone</div>
          <p className="text-2xl font-black text-sky-300 mt-1">{stats?.unsavedInPhone ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Exportés : {stats?.savedInPhone ?? 0}</p>
        </div>
        <div className="bg-[#111b21] border border-emerald-500/30 rounded-2xl p-4">
          <div className="text-xs text-emerald-300 font-semibold">Audience Statuts prête (Réciproque)</div>
          <p className="text-2xl font-black text-emerald-400 mt-1">{stats?.mutualReady ?? 0}</p>
        </div>
      </div>

      {/* Onglets */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[#111b21] border border-slate-800 rounded-2xl p-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setTab('contacts')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              tab === 'contacts'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Liste Contacts
          </button>
          {isAdmin && (
            <button
              onClick={() => setTab('settings')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
                tab === 'settings'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Paramètres Fiche Contact & Statuts
            </button>
          )}
        </div>

        {tab === 'contacts' && (
          <div className="flex flex-wrap gap-2">
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as any)}
              className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white"
            >
              <option value="all">Tous</option>
              <option value="card_not_sent">Fiche contact non envoyée</option>
              <option value="unsaved">Non exportés (.vcf)</option>
            </select>
            <div className="relative w-56">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Nom, numéro..."
                className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>
          </div>
        )}
      </div>

      {tab === 'settings' && settingsForm ? (
        <form
          onSubmit={handleSaveSettings}
          className="bg-[#111b21] border border-slate-800 rounded-2xl p-5 space-y-5 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Settings2 className="w-5 h-5 text-sky-400" />
              <h2 className="font-bold text-white text-sm sm:text-base">
                Votre Fiche Contact WhatsApp (vCard)
              </h2>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              <span>Enregistrer</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Nom à enregistrer par le client *</label>
              <input
                required
                value={settingsForm.businessDisplayName || ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, businessDisplayName: e.target.value })}
                placeholder="Ex: Espace Canal+"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Votre numéro WhatsApp *</label>
              <input
                required
                value={settingsForm.businessPhone || ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, businessPhone: e.target.value })}
                placeholder="Ex: +237699112233"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Entreprise / Organisation</label>
              <input
                value={settingsForm.businessOrganization || ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, businessOrganization: e.target.value })}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Préfixe export .vcf (Google Contacts)</label>
              <input
                value={settingsForm.exportPrefix || ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, exportPrefix: e.target.value })}
                placeholder="Ex: C+"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-center gap-2.5 bg-slate-900/70 border border-slate-800 p-3 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.autoSendAfterCanalReply)}
                onChange={(e) => setSettingsForm({ ...settingsForm, autoSendAfterCanalReply: e.target.checked })}
                className="accent-emerald-500"
              />
              <span className="font-semibold text-slate-200">
                Envoyer auto (1 seule fois) après réponse d’un abonné Canal+
              </span>
            </label>
            <label className="flex items-center gap-2.5 bg-slate-900/70 border border-slate-800 p-3 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.autoSendAfterLeadConversion)}
                onChange={(e) => setSettingsForm({ ...settingsForm, autoSendAfterLeadConversion: e.target.checked })}
                className="accent-emerald-500"
              />
              <span className="font-semibold text-slate-200">
                Envoyer auto (1 seule fois) après achat validé dans le Chat global
              </span>
            </label>
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-semibold">
              Message d’invitation aux Statuts WhatsApp (envoyé juste avant la fiche cliquable)
            </label>
            <textarea
              rows={3}
              value={settingsForm.inviteMessage || ''}
              onChange={(e) => setSettingsForm({ ...settingsForm, inviteMessage: e.target.value })}
              className="w-full p-3 bg-slate-900 border border-slate-700 rounded-xl text-white"
            />
          </div>
        </form>
      ) : (
        <div className="bg-[#111b21] border border-slate-800 rounded-2xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400 uppercase text-[11px] border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">Client</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Fiche envoyée au client</th>
                <th className="px-4 py-3">Exporté vers votre téléphone</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    Chargement...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    Aucun contact trouvé.
                  </td>
                </tr>
              ) : (
                items.map((c) => (
                  <tr key={c.phone} className="hover:bg-slate-900/40">
                    <td className="px-4 py-3">
                      <div className="font-bold text-white">{c.fullName}</div>
                      <div className="text-[11px] text-slate-400">{c.phone}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{c.source}</td>
                    <td className="px-4 py-3">
                      {c.contactCardSentAt ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Oui ({new Date(c.contactCardSentAt).toLocaleDateString('fr-FR')})</span>
                        </span>
                      ) : (
                        <span className="text-slate-500">Pas encore</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {c.savedInPhone ? (
                        <span className="inline-flex items-center gap-1 text-sky-400 font-semibold">
                          <Smartphone className="w-3.5 h-3.5" />
                          <span>Exporté .vcf</span>
                        </span>
                      ) : (
                        <span className="text-amber-300">À exporter</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => handleSendSingleCard(c)}
                        className="px-2.5 py-1.5 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 font-semibold inline-flex items-center gap-1"
                      >
                        <Send className="w-3 h-3" />
                        <span>{c.contactCardSentAt ? 'Renvoyer' : 'Envoyer fiche'}</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {addOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleAddContact}
            className="w-full max-w-sm bg-[#111b21] border border-slate-700 rounded-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-white text-base">Ajouter un contact</h3>
              <button type="button" onClick={() => setAddOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Nom *</label>
              <input
                required
                value={newContact.fullName}
                onChange={(e) => setNewContact({ ...newContact, fullName: e.target.value })}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Téléphone WhatsApp *</label>
              <input
                required
                value={newContact.phone}
                onChange={(e) => setNewContact({ ...newContact, phone: e.target.value })}
                placeholder="Ex: 699112233"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300">
                Annuler
              </button>
              <button type="submit" className="px-5 py-2 rounded-xl bg-emerald-600 text-white font-bold">
                Ajouter
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
