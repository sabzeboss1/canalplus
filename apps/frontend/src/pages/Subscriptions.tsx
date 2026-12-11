import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Tv,
  Plus,
  Search,
  Send,
  UserCheck,
  CreditCard,
  Clock,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Upload,
  Download,
  MessageCircle,
  Settings2,
  RefreshCw,
  X,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { getSocket } from '../lib/socket';

function formatFcfa(v?: number | null) {
  return `${Math.round(v || 0).toLocaleString('fr-FR')} FCFA`;
}

function formatDate(d?: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('fr-FR');
}

function addMonthsIso(startIso: string, months: number) {
  if (!startIso) return '';
  const d = new Date(startIso);
  if (isNaN(d.getTime())) return '';
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) d.setDate(0);
  return d.toISOString().slice(0, 10);
}

const INTENT_META: Record<string, { label: string; cls: string }> = {
  WILL_PAY: { label: 'Prêt à payer', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  CHANGE_BOUQUET: { label: 'Changement formule', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  POSTPONED: { label: 'Reporté', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  REFUSED: { label: 'Ne renouvelle pas', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  PENDING_REPLY: { label: 'Rappel envoyé', cls: 'bg-purple-500/20 text-purple-300 border-purple-500/40' },
  PAID_CONFIRMED: { label: 'Payé & Réabonné', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  NONE: { label: 'En attente', cls: 'bg-slate-800 text-slate-400 border-slate-700' },
};

export const Subscriptions: React.FC = () => {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<'all' | 'expiring' | 'ready_to_pay' | 'expired' | 'renewed' | 'settings'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [renewSub, setRenewSub] = useState<any | null>(null);
  const [drawerSubId, setDrawerSubId] = useState<string | null>(null);
  const [manualReply, setManualReply] = useState('');
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const { data: stats } = useQuery({
    queryKey: ['canal-stats'],
    queryFn: async () => (await api.get('/api/subscriptions/stats')).data,
    refetchInterval: 15000,
  });

  const { data: settingsData } = useQuery({
    queryKey: ['canal-settings'],
    queryFn: async () => (await api.get('/api/subscriptions/settings')).data,
  });

  const { data: closersList = [] } = useQuery({
    queryKey: ['closers-list'],
    queryFn: async () => (await api.get('/api/closers/list')).data,
  });

  const { data: listData, isLoading } = useQuery({
    queryKey: ['canal-subscriptions', { tab, search, page }],
    queryFn: async () =>
      (
        await api.get('/api/subscriptions', {
          params: {
            filter: tab === 'settings' ? 'all' : tab,
            search: search || undefined,
            page,
            limit: 25,
          },
        })
      ).data,
    enabled: tab !== 'settings',
    refetchInterval: 15000,
  });

  const { data: drawerDetail, refetch: refetchDrawer } = useQuery({
    queryKey: ['canal-detail', drawerSubId],
    queryFn: async () => (await api.get(`/api/subscriptions/${drawerSubId}`)).data,
    enabled: Boolean(drawerSubId),
    refetchInterval: 8000,
  });

  useEffect(() => {
    const socket = getSocket();
    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ['canal-subscriptions'] });
      queryClient.invalidateQueries({ queryKey: ['canal-stats'] });
      if (drawerSubId) refetchDrawer();
    };
    socket.on('canal:updated', refresh);
    socket.on('canal:intent_detected', refresh);
    return () => {
      socket.off('canal:updated', refresh);
      socket.off('canal:intent_detected', refresh);
    };
  }, [queryClient, drawerSubId, refetchDrawer]);

  const bouquets = useMemo(() => settingsData?.bouquetCatalog || [], [settingsData]);

  // Formulaire Nouvel Abonné
  const todayIso = new Date().toISOString().slice(0, 10);
  const [newForm, setNewForm] = useState({
    fullName: '',
    phone: '',
    decoderNumber: '',
    bouquet: 'ACCESS',
    durationMonths: 1,
    amountFcfa: 5000,
    startDate: todayIso,
    endDate: addMonthsIso(todayIso, 1),
    paymentManagerId: '',
    notes: '',
  });

  // Formulaire Réabonnement
  const [renewForm, setRenewForm] = useState({
    paidAmountFcfa: 5000,
    paymentMethod: 'ORANGE_MONEY',
    paymentReference: '',
    bouquet: 'ACCESS',
    durationMonths: 1,
    sendConfirmationWhatsApp: true,
  });

  // Formulaire Paramètres
  const [settingsForm, setSettingsForm] = useState<any | null>(null);
  useEffect(() => {
    if (settingsData && !settingsForm) {
      setSettingsForm(settingsData);
    }
  }, [settingsData, settingsForm]);

  const notify = (type: 'ok' | 'err', text: string) => {
    setActionMsg({ type, text });
    setTimeout(() => setActionMsg(null), 5000);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/api/subscriptions', {
        ...newForm,
        paymentManagerId: newForm.paymentManagerId || null,
      });
      setCreateOpen(false);
      setNewForm({
        fullName: '',
        phone: '',
        decoderNumber: '',
        bouquet: bouquets[0]?.label || 'Access',
        durationMonths: 1,
        amountFcfa: bouquets[0]?.monthlyPriceFcfa || 5000,
        startDate: todayIso,
        endDate: addMonthsIso(todayIso, 1),
        paymentManagerId: '',
        notes: '',
      });
      queryClient.invalidateQueries({ queryKey: ['canal-subscriptions'] });
      queryClient.invalidateQueries({ queryKey: ['canal-stats'] });
      notify('ok', 'Abonné Canal+ enregistré avec succès.');
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Impossible de créer l’abonnement');
    }
  };

  const handleSendReminder = async (id: string) => {
    try {
      const res = await api.post(`/api/subscriptions/${id}/remind`, {});
      if (res.data?.sent) {
        notify('ok', 'Notification WhatsApp envoyée au client.');
      } else {
        notify('err', res.data?.error || res.data?.reason || 'WhatsApp non connecté');
      }
      queryClient.invalidateQueries({ queryKey: ['canal-subscriptions'] });
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur envoi rappel');
    }
  };

  const handleForward = async (id: string, managerId?: string) => {
    try {
      await api.post(`/api/subscriptions/${id}/forward`, { paymentManagerId: managerId || undefined });
      notify('ok', 'Transmis au gestionnaire de paiement.');
      queryClient.invalidateQueries({ queryKey: ['canal-subscriptions'] });
      queryClient.invalidateQueries({ queryKey: ['canal-stats'] });
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur transmission');
    }
  };

  const openRenewModal = (sub: any) => {
    setRenewSub(sub);
    setRenewForm({
      paidAmountFcfa: sub.amountFcfa || 5000,
      paymentMethod: sub.paymentMethod || sub.subscriber?.preferredPaymentMethod || 'ORANGE_MONEY',
      paymentReference: '',
      bouquet: sub.requestedBouquet || sub.bouquet,
      durationMonths: sub.durationMonths || 1,
      sendConfirmationWhatsApp: true,
    });
  };

  const handleRenewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewSub) return;
    try {
      await api.post(`/api/subscriptions/${renewSub.id}/renew`, renewForm);
      setRenewSub(null);
      notify('ok', 'Paiement validé et nouveau cycle d’abonnement activé !');
      queryClient.invalidateQueries({ queryKey: ['canal-subscriptions'] });
      queryClient.invalidateQueries({ queryKey: ['canal-stats'] });
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur lors du réabonnement');
    }
  };

  const handleImportExcel = async (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await api.post('/api/subscriptions/import', { fileBase64: reader.result });
        notify('ok', `Import terminé : ${res.data?.created || 0} abonnement(s) importé(s).`);
        queryClient.invalidateQueries({ queryKey: ['canal-subscriptions'] });
        queryClient.invalidateQueries({ queryKey: ['canal-stats'] });
      } catch (err: any) {
        notify('err', err?.response?.data?.error || 'Erreur import Excel');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleExportExcel = async () => {
    try {
      const res = await api.get('/api/subscriptions/export', {
        params: { filter: tab === 'settings' ? 'all' : tab },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `Abonnes_CanalPlus_${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      notify('err', 'Erreur lors de l’export Excel');
    }
  };

  const handleRunRemindersNow = async () => {
    try {
      const res = await api.post('/api/subscriptions/reminders/run-now', { ignoreQuietHours: true });
      notify(
        'ok',
        `Cycle terminé : ${res.data?.sent || 0} rappel(s) envoyé(s), ${res.data?.skipped || 0} ignoré(s). ${
          res.data?.reason || ''
        }`
      );
      queryClient.invalidateQueries({ queryKey: ['canal-subscriptions'] });
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur lancement rappels');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.put('/api/subscriptions/settings', settingsForm);
      setSettingsForm(res.data);
      queryClient.invalidateQueries({ queryKey: ['canal-settings'] });
      notify('ok', 'Configuration Canal+ enregistrée.');
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur sauvegarde paramètres');
    }
  };

  const handleSendManualMsg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawerSubId || !manualReply.trim()) return;
    try {
      await api.post(`/api/subscriptions/${drawerSubId}/messages`, { content: manualReply });
      setManualReply('');
      refetchDrawer();
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Envoi impossible');
    }
  };

  const handleDeleteSub = async (id: string) => {
    if (!window.confirm('Supprimer cet abonnement Canal+ ?')) return;
    try {
      await api.delete(`/api/subscriptions/${id}`);
      queryClient.invalidateQueries({ queryKey: ['canal-subscriptions'] });
      queryClient.invalidateQueries({ queryKey: ['canal-stats'] });
      notify('ok', 'Abonnement supprimé.');
    } catch {
      notify('err', 'Suppression impossible');
    }
  };

  const items: any[] = listData?.items || [];

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      {/* En-tête */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-950/50">
            <Tv className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              Gestion Abonnés Canal+ & Réabonnements
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              Rappels automatiques J-4 / J-3 par WhatsApp, détection d’intention de paiement et transmission au gestionnaire.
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
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
            title="Colonnes : Nom, Telephone, Decodeur, Formule, Montant, Date_Debut, Date_Fin"
          >
            <Upload className="w-4 h-4 text-sky-400" />
            <span>Importer Excel</span>
          </button>
          <button
            onClick={handleExportExcel}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>Exporter</span>
          </button>
          {isAdmin && (
            <button
              onClick={handleRunRemindersNow}
              className="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-semibold text-amber-300 flex items-center gap-1.5"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Lancer rappels</span>
            </button>
          )}
          <button
            onClick={() => setCreateOpen(true)}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs sm:text-sm font-bold text-white flex items-center gap-1.5 shadow-lg shadow-emerald-950/50"
          >
            <Plus className="w-4 h-4" />
            <span>Nouvel Abonné</span>
          </button>
        </div>
      </div>

      {actionMsg && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs sm:text-sm font-semibold flex items-center justify-between ${
            actionMsg.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          <span>{actionMsg.text}</span>
          <button onClick={() => setActionMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-[#111b21] border border-slate-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Expirent sous 4 jours</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-2xl font-black text-amber-300 mt-1">{stats?.expiringSoonCount ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Actifs totaux : {stats?.activeCount ?? 0}</p>
        </div>

        <div className="bg-[#111b21] border border-emerald-500/30 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-emerald-300 font-semibold">
            <span>Prêts à payer (À encaisser)</span>
            <Sparkles className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-black text-emerald-400 mt-1">{stats?.readyToPayCount ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Intention détectée sur WhatsApp</p>
        </div>

        <div className="bg-[#111b21] border border-slate-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Expirés à reconquérir</span>
            <AlertTriangle className="w-4 h-4 text-rose-400" />
          </div>
          <p className="text-2xl font-black text-rose-400 mt-1">{stats?.expiredCount ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Coupés en attente de réactivation</p>
        </div>

        <div className="bg-[#111b21] border border-slate-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Renouvelés ce mois</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-xl font-black text-white mt-1">{formatFcfa(stats?.revenueThisMonthFcfa)}</p>
          <p className="text-[11px] text-emerald-400 mt-0.5">
            {stats?.renewedThisMonthCount ?? 0} réabo(s) • Taux {stats?.renewalRatePercent ?? 0}%
          </p>
        </div>
      </div>

      {/* Onglets + Recherche */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[#111b21] border border-slate-800 rounded-2xl p-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all', label: 'Tous' },
            { id: 'expiring', label: 'Expirent ≤ 4j' },
            { id: 'ready_to_pay', label: '💰 Prêts à payer' },
            { id: 'expired', label: 'Expirés' },
            { id: 'renewed', label: 'Renouvelés' },
            ...(isAdmin ? [{ id: 'settings', label: 'Paramètres Canal+' }] : []),
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTab(t.id as any);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                tab === t.id
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab !== 'settings' && (
          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Nom, téléphone, décodeur..."
              className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
        )}
      </div>

      {/* Contenu principal : Paramètres OU Tableau */}
      {tab === 'settings' && settingsForm ? (
        <form
          onSubmit={handleSaveSettings}
          className="bg-[#111b21] border border-slate-800 rounded-2xl p-5 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Settings2 className="w-5 h-5 text-emerald-400" />
              <h2 className="font-bold text-white text-sm sm:text-base">
                Paramètres des Rappels Canal+ & Paiement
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label className="flex items-center gap-2.5 bg-slate-900/70 p-3 rounded-xl border border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.autoRemindersEnabled)}
                onChange={(e) => setSettingsForm({ ...settingsForm, autoRemindersEnabled: e.target.checked })}
                className="accent-emerald-500"
              />
              <span className="font-semibold text-slate-200">Activer les rappels WhatsApp automatiques</span>
            </label>

            <label className="flex items-center gap-2.5 bg-slate-900/70 p-3 rounded-xl border border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.autoForwardToManager)}
                onChange={(e) => setSettingsForm({ ...settingsForm, autoForwardToManager: e.target.checked })}
                className="accent-emerald-500"
              />
              <span className="font-semibold text-slate-200">Transmettre auto au gestionnaire si prêt à payer</span>
            </label>

            <label className="flex items-center gap-2.5 bg-slate-900/70 p-3 rounded-xl border border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.autoSendPaymentInstructions)}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, autoSendPaymentInstructions: e.target.checked })
                }
                className="accent-emerald-500"
              />
              <span className="font-semibold text-slate-200">Envoyer auto les instructions OM / MoMo</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Jours avant fin (séparés par virgule)</label>
              <input
                value={(settingsForm.reminderDaysBefore || []).join(',')}
                onChange={(e) =>
                  setSettingsForm({
                    ...settingsForm,
                    reminderDaysBefore: e.target.value
                      .split(',')
                      .map((x) => parseInt(x.trim(), 10))
                      .filter((n) => !isNaN(n)),
                  })
                }
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Heures autorisées (début → fin)</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={settingsForm.quietEndHour}
                  onChange={(e) => setSettingsForm({ ...settingsForm, quietEndHour: Number(e.target.value) })}
                  className="w-1/2 px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                />
                <input
                  type="number"
                  value={settingsForm.quietStartHour}
                  onChange={(e) => setSettingsForm({ ...settingsForm, quietStartHour: Number(e.target.value) })}
                  className="w-1/2 px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Plafond / jour (anti-ban)</label>
              <input
                type="number"
                value={settingsForm.maxPerDay}
                onChange={(e) => setSettingsForm({ ...settingsForm, maxPerDay: Number(e.target.value) })}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Gestionnaire paiement par défaut</label>
              <select
                value={settingsForm.defaultPaymentManagerId || ''}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, defaultPaymentManagerId: e.target.value || null })
                }
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              >
                <option value="">Tour de rôle automatique</option>
                {closersList.map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">
                Message envoyé quand le client confirme vouloir payer (OM / MoMo)
              </label>
              <textarea
                rows={4}
                value={settingsForm.paymentInstructions || ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, paymentInstructions: e.target.value })}
                className="w-full p-3 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">
                Message de confirmation après réabonnement validé
              </label>
              <textarea
                rows={4}
                value={settingsForm.confirmationTemplate || ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, confirmationTemplate: e.target.value })}
                className="w-full p-3 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
          </div>
        </form>
      ) : (
        <div className="bg-[#111b21] border border-slate-800 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/80 text-slate-400 uppercase text-[11px] border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3">Client & WhatsApp</th>
                  <th className="px-4 py-3">Décodeur / Formule</th>
                  <th className="px-4 py-3">Début → Fin</th>
                  <th className="px-4 py-3">Échéance</th>
                  <th className="px-4 py-3">Intention Paiement</th>
                  <th className="px-4 py-3">Gestionnaire</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {isLoading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                      Chargement des abonnements Canal+...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      Aucun abonnement trouvé. Cliquez sur « Nouvel Abonné » ou importez votre fichier Excel.
                    </td>
                  </tr>
                ) : (
                  items.map((sub) => {
                    const intentInfo = INTENT_META[sub.renewalIntent] || INTENT_META.NONE;
                    const days = sub.daysRemaining as number;
                    const dueBadge =
                      sub.status === 'RENEWED'
                        ? { text: 'Renouvelé', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' }
                        : days < 0
                        ? { text: `Expiré (${Math.abs(days)}j)`, cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' }
                        : days === 0
                        ? { text: "Expire aujourd'hui", cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' }
                        : days <= 4
                        ? { text: `Dans ${days} jour(s)`, cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' }
                        : { text: `Dans ${days} jours`, cls: 'bg-slate-800 text-slate-300 border-slate-700' };

                    return (
                      <tr key={sub.id} className="hover:bg-slate-900/40 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-bold text-white">{sub.subscriber?.fullName}</div>
                          <div className="text-[11px] text-slate-400">{sub.subscriber?.phone}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-emerald-300">{sub.decoderNumber}</div>
                          <div className="text-[11px] text-slate-300">
                            {sub.bouquet} • <span className="font-semibold">{formatFcfa(sub.amountFcfa)}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          <div>{formatDate(sub.startDate)}</div>
                          <div className="font-semibold text-white">→ {formatDate(sub.endDate)}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold border ${dueBadge.cls}`}>
                            {dueBadge.text}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold border ${intentInfo.cls}`}>
                            {intentInfo.label}
                          </span>
                          {sub.intentSummary && (
                            <p className="text-[11px] text-slate-400 mt-1 max-w-[200px] truncate" title={sub.intentSummary}>
                              {sub.intentSummary}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {sub.paymentManager ? (
                            <span className="text-slate-200 font-medium">{sub.paymentManager.name}</span>
                          ) : (
                            <span className="text-slate-500 italic">Non attribué</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => setDrawerSubId(sub.id)}
                              title="Messages & Historique"
                              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </button>
                            {sub.status !== 'RENEWED' && (
                              <>
                                <button
                                  onClick={() => handleSendReminder(sub.id)}
                                  title="Envoyer rappel WhatsApp maintenant"
                                  className="p-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handleForward(sub.id)}
                                  title="Transmettre au gestionnaire de paiement"
                                  className="p-2 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => openRenewModal(sub)}
                                  title="Valider paiement & Réabonner"
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1"
                                >
                                  <CreditCard className="w-3.5 h-3.5" />
                                  <span>Réabonner</span>
                                </button>
                              </>
                            )}
                            {isAdmin && (
                              <button
                                onClick={() => handleDeleteSub(sub.id)}
                                title="Supprimer"
                                className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {listData && listData.totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-slate-800 text-xs text-slate-400">
              <span>
                Page {listData.page} / {listData.totalPages} ({listData.total} résultats)
              </span>
              <div className="flex gap-2">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 rounded-lg bg-slate-800 disabled:opacity-40 text-white"
                >
                  Précédent
                </button>
                <button
                  disabled={page >= listData.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 rounded-lg bg-slate-800 disabled:opacity-40 text-white"
                >
                  Suivant
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal Nouvel Abonné Canal+ */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-lg bg-[#111b21] border border-slate-700 rounded-2xl p-5 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-white text-base">Nouvel Abonné / Décodeur Canal+</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Nom du client *</label>
                <input
                  required
                  value={newForm.fullName}
                  onChange={(e) => setNewForm({ ...newForm, fullName: e.target.value })}
                  placeholder="Ex: Jean Mbarga"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Numéro WhatsApp *</label>
                <input
                  required
                  value={newForm.phone}
                  onChange={(e) => setNewForm({ ...newForm, phone: e.target.value })}
                  placeholder="Ex: 699112233 ou +237..."
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">N° Décodeur / Carte Canal+ *</label>
                <input
                  required
                  value={newForm.decoderNumber}
                  onChange={(e) => setNewForm({ ...newForm, decoderNumber: e.target.value })}
                  placeholder="Ex: 24100123456789"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Formule / Bouquet</label>
                <select
                  value={newForm.bouquet}
                  onChange={(e) => {
                    const b = bouquets.find((x: any) => x.label === e.target.value || x.code === e.target.value);
                    setNewForm({
                      ...newForm,
                      bouquet: e.target.value,
                      amountFcfa: (b?.monthlyPriceFcfa || newForm.amountFcfa) * newForm.durationMonths,
                    });
                  }}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                >
                  {bouquets.map((b: any) => (
                    <option key={b.code} value={b.label}>
                      {b.label} ({formatFcfa(b.monthlyPriceFcfa)}/mois)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Jour d'abonnement (Début) *</label>
                <input
                  type="date"
                  required
                  value={newForm.startDate}
                  onChange={(e) =>
                    setNewForm({
                      ...newForm,
                      startDate: e.target.value,
                      endDate: addMonthsIso(e.target.value, newForm.durationMonths),
                    })
                  }
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Date de fin (Échéance) *</label>
                <input
                  type="date"
                  required
                  value={newForm.endDate}
                  onChange={(e) => setNewForm({ ...newForm, endDate: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Durée (mois) & Montant FCFA</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={newForm.durationMonths}
                    onChange={(e) => {
                      const m = Math.max(1, Number(e.target.value));
                      const b = bouquets.find((x: any) => x.label === newForm.bouquet || x.code === newForm.bouquet);
                      setNewForm({
                        ...newForm,
                        durationMonths: m,
                        endDate: addMonthsIso(newForm.startDate, m),
                        amountFcfa: b ? b.monthlyPriceFcfa * m : newForm.amountFcfa,
                      });
                    }}
                    className="w-1/3 px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                  />
                  <input
                    type="number"
                    min={0}
                    value={newForm.amountFcfa}
                    onChange={(e) => setNewForm({ ...newForm, amountFcfa: Number(e.target.value) })}
                    className="w-2/3 px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Gestionnaire assigné</label>
                <select
                  value={newForm.paymentManagerId}
                  onChange={(e) => setNewForm({ ...newForm, paymentManagerId: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                >
                  <option value="">Automatique / Non assigné</option>
                  {closersList.map((c: any) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
              >
                Enregistrer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Valider Paiement & Réabonner */}
      {renewSub && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleRenewSubmit}
            className="w-full max-w-md bg-[#111b21] border border-emerald-500/40 rounded-2xl p-5 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-white text-base">Valider Paiement & Réabonner</h3>
                <p className="text-slate-400 text-[11px]">
                  {renewSub.subscriber?.fullName} • Décodeur {renewSub.decoderNumber}
                </p>
              </div>
              <button type="button" onClick={() => setRenewSub(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Formule activée</label>
                <select
                  value={renewForm.bouquet}
                  onChange={(e) => setRenewForm({ ...renewForm, bouquet: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                >
                  {bouquets.map((b: any) => (
                    <option key={b.code} value={b.label}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Durée (mois)</label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={renewForm.durationMonths}
                  onChange={(e) => setRenewForm({ ...renewForm, durationMonths: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Montant encaissé (FCFA)</label>
                <input
                  type="number"
                  min={0}
                  value={renewForm.paidAmountFcfa}
                  onChange={(e) => setRenewForm({ ...renewForm, paidAmountFcfa: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white font-bold"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Mode de paiement</label>
                <select
                  value={renewForm.paymentMethod}
                  onChange={(e) => setRenewForm({ ...renewForm, paymentMethod: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                >
                  <option value="ORANGE_MONEY">Orange Money</option>
                  <option value="MTN_MOMO">MTN Mobile Money</option>
                  <option value="CASH">Espèces / Agence</option>
                  <option value="BANK_TRANSFER">Virement / Carte</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Référence transaction / Reçu Canal+</label>
              <input
                value={renewForm.paymentReference}
                onChange={(e) => setRenewForm({ ...renewForm, paymentReference: e.target.value })}
                placeholder="Ex: MP261210.1530.A12345"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>

            <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={renewForm.sendConfirmationWhatsApp}
                onChange={(e) => setRenewForm({ ...renewForm, sendConfirmationWhatsApp: e.target.checked })}
                className="accent-emerald-500"
              />
              <span>Envoyer la confirmation de réactivation par WhatsApp au client</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRenewSub(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
              >
                Valider & Réabonner
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tiroir Latéral : Historique WhatsApp & Rappels */}
      {drawerSubId && drawerDetail && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[#111b21] border-l border-slate-800 h-full flex flex-col">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-white text-sm">{drawerDetail.subscriber?.fullName}</h3>
                <p className="text-xs text-slate-400">
                  {drawerDetail.subscriber?.phone} • Décodeur {drawerDetail.decoderNumber}
                </p>
              </div>
              <button onClick={() => setDrawerSubId(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              {(drawerDetail.subscriber?.messages || []).length === 0 ? (
                <p className="text-slate-500 text-center py-8">Aucun échange WhatsApp enregistré pour cet abonné.</p>
              ) : (
                drawerDetail.subscriber.messages.map((m: any) => (
                  <div
                    key={m.id}
                    className={`p-3 rounded-2xl max-w-[85%] ${
                      m.direction === 'outbound'
                        ? 'ml-auto bg-emerald-900/40 border border-emerald-700/40 text-slate-100'
                        : 'mr-auto bg-slate-800 border border-slate-700 text-slate-100'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{m.content}</p>
                    <div className="flex items-center justify-between gap-3 mt-1.5 text-[10px] text-slate-400">
                      <span>{new Date(m.createdAt).toLocaleString('fr-FR')}</span>
                      {m.detectedIntent && (
                        <span className="text-emerald-300 font-semibold">{m.detectedIntent}</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendManualMsg} className="p-3 border-t border-slate-800 flex gap-2">
              <input
                value={manualReply}
                onChange={(e) => setManualReply(e.target.value)}
                placeholder="Écrire un message WhatsApp..."
                className="flex-1 px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white"
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Envoyer</span>
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
