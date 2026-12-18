import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Star,
  Plus,
  Search,
  Send,
  MousePointerClick,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Upload,
  Settings2,
  Save,
  RefreshCw,
  X,
  Trash2,
  Pause,
  Play,
  Megaphone,
  ExternalLink,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { getSocket } from '../lib/socket';

const STATUS_META: Record<string, { label: string; cls: string }> = {
  PENDING: { label: 'Planifié', cls: 'bg-slate-800 text-slate-300 border-slate-700' },
  AWAITING_FEEDBACK: { label: 'Attente note 1-5', cls: 'bg-purple-500/20 text-purple-300 border-purple-500/40' },
  LINK_SENT: { label: 'Lien envoyé', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  CLICKED: { label: 'Lien cliqué', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  NEGATIVE_ALERT: { label: 'Insatisfait (SAV)', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  OPTED_OUT: { label: 'STOP', cls: 'bg-slate-800 text-slate-500 border-slate-700' },
  SKIPPED: { label: 'Ignoré', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  FAILED: { label: 'Échec', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
};

const SOURCE_LABELS: Record<string, string> = {
  MANUAL: 'Manuel',
  IMPORT: 'Import Excel',
  CAMPAIGN: 'Campagne',
  CHAT_PURCHASE: 'Achat Chat',
  CANAL_RENEWAL: 'Réabo Canal+',
};

export const Reviews: React.FC = () => {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<'requests' | 'campaigns' | 'settings'>('requests');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [singleOpen, setSingleOpen] = useState(false);
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const { data: stats } = useQuery({
    queryKey: ['reviews-stats'],
    queryFn: async () => (await api.get('/api/reviews/stats')).data,
    refetchInterval: 15000,
  });

  const { data: settingsData } = useQuery({
    queryKey: ['reviews-settings'],
    queryFn: async () => (await api.get('/api/reviews/settings')).data,
  });

  const { data: requestsData, isLoading } = useQuery({
    queryKey: ['reviews-requests', { statusFilter, search, page }],
    queryFn: async () =>
      (
        await api.get('/api/reviews/requests', {
          params: { status: statusFilter, search: search || undefined, page, limit: 25 },
        })
      ).data,
    enabled: tab === 'requests',
    refetchInterval: 15000,
  });

  const { data: campaigns = [] } = useQuery({
    queryKey: ['reviews-campaigns'],
    queryFn: async () => (await api.get('/api/reviews/campaigns')).data,
    enabled: tab === 'campaigns',
    refetchInterval: 15000,
  });

  useEffect(() => {
    const socket = getSocket();
    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ['reviews-stats'] });
      queryClient.invalidateQueries({ queryKey: ['reviews-requests'] });
      queryClient.invalidateQueries({ queryKey: ['reviews-campaigns'] });
    };
    socket.on('review:updated', refresh);
    socket.on('review:negative_alert', refresh);
    return () => {
      socket.off('review:updated', refresh);
      socket.off('review:negative_alert', refresh);
    };
  }, [queryClient]);

  const [singleForm, setSingleForm] = useState({
    customerName: '',
    phone: '',
    platformMode: 'ROTATION' as 'GOOGLE' | 'TRUSTPILOT' | 'ROTATION',
    flowMode: 'TWO_STEP' as 'TWO_STEP' | 'DIRECT',
    sendNow: true,
    force: false,
  });

  const [campaignForm, setCampaignForm] = useState({
    name: '',
    targetType: 'CANAL_SUBSCRIBERS' as 'CHAT_CLIENTS' | 'CANAL_SUBSCRIBERS' | 'CUSTOM_CONTACTS',
    platformMode: 'ROTATION' as 'GOOGLE' | 'TRUSTPILOT' | 'ROTATION',
    flowMode: 'TWO_STEP' as 'TWO_STEP' | 'DIRECT',
    maxPerDay: 12,
    rawContactsText: '',
  });

  const [settingsForm, setSettingsForm] = useState<any | null>(null);
  useEffect(() => {
    if (settingsData && !settingsForm) setSettingsForm(settingsData);
  }, [settingsData, settingsForm]);

  const notify = (type: 'ok' | 'err', text: string) => {
    setActionMsg({ type, text });
    setTimeout(() => setActionMsg(null), 6000);
  };

  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post('/api/reviews/requests', singleForm);
      if (res.data?.created === false) {
        notify('err', res.data?.skippedReason || 'Client déjà sollicité');
        return;
      }
      setSingleOpen(false);
      setSingleForm({ ...singleForm, customerName: '', phone: '' });
      queryClient.invalidateQueries({ queryKey: ['reviews-requests'] });
      queryClient.invalidateQueries({ queryKey: ['reviews-stats'] });
      notify('ok', 'Demande d’avis créée / envoyée.');
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Impossible de créer la demande');
    }
  };

  const handleCampaignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const contacts =
        campaignForm.targetType === 'CUSTOM_CONTACTS'
          ? campaignForm.rawContactsText
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => {
                const parts = line.split(/[;,]/).map((p) => p.trim());
                return parts.length >= 2
                  ? { customerName: parts[0], phone: parts[1] }
                  : { customerName: 'Client', phone: parts[0] };
              })
          : undefined;

      const res = await api.post('/api/reviews/campaigns', {
        name: campaignForm.name,
        targetType: campaignForm.targetType,
        platformMode: campaignForm.platformMode,
        flowMode: campaignForm.flowMode,
        maxPerDay: campaignForm.maxPerDay,
        contacts,
      });
      setCampaignOpen(false);
      setCampaignForm({ ...campaignForm, name: '', rawContactsText: '' });
      setTab('campaigns');
      queryClient.invalidateQueries({ queryKey: ['reviews-campaigns'] });
      queryClient.invalidateQueries({ queryKey: ['reviews-stats'] });
      notify(
        'ok',
        `Campagne lancée : ${res.data?.queued || 0} client(s) planifié(s), ${
          res.data?.skipped || 0
        } ignoré(s) (déjà sollicités ou doublons).`
      );
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur création campagne');
    }
  };

  const handleImportExcel = async (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await api.post('/api/reviews/import', { fileBase64: reader.result });
        notify(
          'ok',
          `Import terminé : ${res.data?.queued || 0} client(s) planifié(s), ${
            res.data?.skipped || 0
          } ignoré(s) (déjà sollicités).`
        );
        queryClient.invalidateQueries({ queryKey: ['reviews-requests'] });
        queryClient.invalidateQueries({ queryKey: ['reviews-campaigns'] });
      } catch (err: any) {
        notify('err', err?.response?.data?.error || 'Erreur import Excel');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRunNow = async () => {
    try {
      const res = await api.post('/api/reviews/run-now', { ignoreQuietHours: true });
      notify(
        'ok',
        `Cycle terminé : ${res.data?.sent || 0} envoyé(s), ${res.data?.skipped || 0} ignoré(s). ${
          res.data?.reason || ''
        }`
      );
      queryClient.invalidateQueries({ queryKey: ['reviews-requests'] });
      queryClient.invalidateQueries({ queryKey: ['reviews-stats'] });
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur exécution');
    }
  };

  const handleToggleCampaign = async (c: any) => {
    const next = c.status === 'RUNNING' ? 'PAUSED' : 'RUNNING';
    await api.patch(`/api/reviews/campaigns/${c.id}`, { status: next });
    queryClient.invalidateQueries({ queryKey: ['reviews-campaigns'] });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.put('/api/reviews/settings', settingsForm);
      setSettingsForm(res.data);
      queryClient.invalidateQueries({ queryKey: ['reviews-settings'] });
      notify('ok', 'Paramètres Avis Google & Trustpilot enregistrés.');
    } catch (err: any) {
      notify('err', err?.response?.data?.error || 'Erreur sauvegarde paramètres');
    }
  };

  const handleDeleteReq = async (id: string) => {
    if (!window.confirm('Supprimer cette demande d’avis ?')) return;
    await api.delete(`/api/reviews/requests/${id}`);
    queryClient.invalidateQueries({ queryKey: ['reviews-requests'] });
    queryClient.invalidateQueries({ queryKey: ['reviews-stats'] });
  };

  const items: any[] = requestsData?.items || [];

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center shadow-lg shadow-amber-950/50">
            <Star className="w-6 h-6 text-white fill-white" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              Avis Clients — Google & Trustpilot
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              Module indépendant : envoi lissé anti-filtre, tracking de clics, hook post-achat (Chat & Canal+) strictement limité à 1 fois par client.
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
                title="Excel : colonnes Nom, Telephone"
              >
                <Upload className="w-4 h-4 text-sky-400" />
                <span>Importer Excel</span>
              </button>
              <button
                onClick={() => setCampaignOpen(true)}
                className="px-3 py-2 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-xs font-semibold text-purple-300 flex items-center gap-1.5"
              >
                <Megaphone className="w-4 h-4" />
                <span>Nouvelle Campagne</span>
              </button>
              <button
                onClick={handleRunNow}
                className="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-semibold text-amber-300 flex items-center gap-1.5"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Traiter file</span>
              </button>
            </>
          )}
          <button
            onClick={() => setSingleOpen(true)}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs sm:text-sm font-bold text-white flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Demander un avis</span>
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
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
        <div className="bg-[#111b21] border border-slate-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>En file d’attente</span>
            <Clock className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-black text-white mt-1">{stats?.pendingQueue ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Total envoyés : {stats?.totalSent ?? 0}</p>
        </div>

        <div className="bg-[#111b21] border border-slate-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Attente note 1–5</span>
            <Star className="w-4 h-4 text-purple-400" />
          </div>
          <p className="text-2xl font-black text-purple-300 mt-1">{stats?.awaitingFeedback ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Prise de température</p>
        </div>

        <div className="bg-[#111b21] border border-sky-500/30 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-sky-300 font-semibold">
            <span>Liens envoyés</span>
            <Send className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-2xl font-black text-sky-300 mt-1">{stats?.linkSent ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Google & Trustpilot</p>
        </div>

        <div className="bg-[#111b21] border border-emerald-500/30 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-emerald-300 font-semibold">
            <span>Clics mesurés</span>
            <MousePointerClick className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-black text-emerald-400 mt-1">{stats?.clicked ?? 0}</p>
          <p className="text-[11px] text-emerald-400 mt-0.5">Taux clic : {stats?.clickRatePercent ?? 0}%</p>
        </div>

        <div className="bg-[#111b21] border border-rose-500/30 rounded-2xl p-4 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-xs text-rose-300 font-semibold">
            <span>Alertes insatisfaits</span>
            <AlertTriangle className="w-4 h-4 text-rose-400" />
          </div>
          <p className="text-2xl font-black text-rose-400 mt-1">{stats?.negativeAlerts ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">À rappeler en interne</p>
        </div>
      </div>

      {/* Onglets */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[#111b21] border border-slate-800 rounded-2xl p-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'requests', label: 'Demandes & Suivi' },
            { id: 'campaigns', label: 'Campagnes Lissées' },
            ...(isAdmin ? [{ id: 'settings', label: 'Liens Google / Trustpilot & Règles' }] : []),
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as any)}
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

        {tab === 'requests' && (
          <div className="flex flex-wrap gap-2">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white"
            >
              <option value="all">Tous les statuts</option>
              <option value="PENDING">Planifiés</option>
              <option value="AWAITING_FEEDBACK">Attente note 1–5</option>
              <option value="LINK_SENT">Lien envoyé</option>
              <option value="CLICKED">Lien cliqué</option>
              <option value="NEGATIVE_ALERT">Insatisfait (SAV)</option>
            </select>
            <div className="relative w-56">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Nom, téléphone..."
                className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>
          </div>
        )}
      </div>

      {/* Onglet Paramètres */}
      {tab === 'settings' && settingsForm && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-[#111b21] border border-slate-800 rounded-2xl p-5 space-y-5 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Settings2 className="w-5 h-5 text-amber-400" />
              <h2 className="font-bold text-white text-sm sm:text-base">
                Configuration Liens Avis, Déclencheurs & Anti-Spam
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">
                Lien direct Google Avis (Place ID / g.page)
              </label>
              <input
                value={settingsForm.googleReviewUrl || ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, googleReviewUrl: e.target.value })}
                placeholder="https://g.page/r/XXXXX/review"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Lien direct Trustpilot</label>
              <input
                value={settingsForm.trustpilotReviewUrl || ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, trustpilotReviewUrl: e.target.value })}
                placeholder="https://fr.trustpilot.com/evaluate/votredomaine.com"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">
                Domaine public pour liens courts (/api/r/...)
              </label>
              <input
                value={settingsForm.publicBaseUrl || ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, publicBaseUrl: e.target.value })}
                placeholder="https://canal.bossseo.net"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="flex items-center gap-2.5 bg-emerald-500/10 border border-emerald-500/30 p-3 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.onlyOncePerCustomer)}
                onChange={(e) => setSettingsForm({ ...settingsForm, onlyOncePerCustomer: e.target.checked })}
                className="accent-emerald-500"
              />
              <span className="font-semibold text-emerald-200">
                1 seule fois par client à vie (recommandé)
              </span>
            </label>

            <label className="flex items-center gap-2.5 bg-slate-900/70 border border-slate-800 p-3 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.autoTriggerOnChatPurchase)}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, autoTriggerOnChatPurchase: e.target.checked })
                }
                className="accent-emerald-500"
              />
              <span className="font-semibold text-slate-200">Auto après achat validé (Chat global)</span>
            </label>

            <label className="flex items-center gap-2.5 bg-slate-900/70 border border-slate-800 p-3 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.autoTriggerOnCanalRenewal)}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, autoTriggerOnCanalRenewal: e.target.checked })
                }
                className="accent-emerald-500"
              />
              <span className="font-semibold text-slate-200">Auto après réabonnement Canal+</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Plateforme par défaut</label>
              <select
                value={settingsForm.defaultPlatformMode}
                onChange={(e) => setSettingsForm({ ...settingsForm, defaultPlatformMode: e.target.value })}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              >
                <option value="ROTATION">Rotation Google / Trustpilot</option>
                <option value="GOOGLE">Google uniquement</option>
                <option value="TRUSTPILOT">Trustpilot uniquement</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">% Google (si rotation)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={settingsForm.googleSharePercent}
                onChange={(e) => setSettingsForm({ ...settingsForm, googleSharePercent: Number(e.target.value) })}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Mode parcours</label>
              <select
                value={settingsForm.defaultFlowMode}
                onChange={(e) => setSettingsForm({ ...settingsForm, defaultFlowMode: e.target.value })}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              >
                <option value="TWO_STEP">2 étapes (Note 1-5 → Lien)</option>
                <option value="DIRECT">Envoi direct du lien</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Délai post-achat (heures)</label>
              <input
                type="number"
                min={0}
                max={168}
                value={settingsForm.autoTriggerDelayHours}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, autoTriggerDelayHours: Number(e.target.value) })
                }
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Max envois / jour</label>
              <input
                type="number"
                min={1}
                max={200}
                value={settingsForm.maxPerDay}
                onChange={(e) => setSettingsForm({ ...settingsForm, maxPerDay: Number(e.target.value) })}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">
                Message prise de température (Mode 2 étapes)
              </label>
              <textarea
                rows={3}
                value={(settingsForm.templatesFeedbackPrompt || [])[0] || ''}
                onChange={(e) =>
                  setSettingsForm({
                    ...settingsForm,
                    templatesFeedbackPrompt: [e.target.value, ...(settingsForm.templatesFeedbackPrompt || []).slice(1)],
                  })
                }
                className="w-full p-3 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">
                Message d’envoi du lien ({'{plateforme}'}, {'{lien}'})
              </label>
              <textarea
                rows={3}
                value={(settingsForm.templatesLinkInvite || [])[0] || ''}
                onChange={(e) =>
                  setSettingsForm({
                    ...settingsForm,
                    templatesLinkInvite: [e.target.value, ...(settingsForm.templatesLinkInvite || []).slice(1)],
                  })
                }
                className="w-full p-3 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
          </div>
        </form>
      )}

      {/* Onglet Campagnes */}
      {tab === 'campaigns' && (
        <div className="bg-[#111b21] border border-slate-800 rounded-2xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400 uppercase text-[11px] border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">Campagne</th>
                <th className="px-4 py-3">Plateforme & Mode</th>
                <th className="px-4 py-3">Rythme / jour</th>
                <th className="px-4 py-3">Progression</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {campaigns.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Aucune campagne d’avis créée.
                  </td>
                </tr>
              ) : (
                campaigns.map((c: any) => (
                  <tr key={c.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-3 font-bold text-white">{c.name}</td>
                    <td className="px-4 py-3 text-slate-300">
                      {c.platformMode} • {c.flowMode === 'TWO_STEP' ? '2 étapes' : 'Direct'}
                    </td>
                    <td className="px-4 py-3 text-slate-300">{c.maxPerDay} / jour</td>
                    <td className="px-4 py-3 text-slate-300">
                      {c.sentCount}/{c.totalTargets} envoyés • {c.linkSentCount} liens •{' '}
                      <span className="text-emerald-400 font-bold">{c.clickedCount} clics</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-200 font-semibold">
                        {c.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {isAdmin && (c.status === 'RUNNING' || c.status === 'PAUSED') && (
                        <button
                          onClick={() => handleToggleCampaign(c)}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white inline-flex items-center gap-1"
                        >
                          {c.status === 'RUNNING' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          <span>{c.status === 'RUNNING' ? 'Pause' : 'Reprendre'}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Onglet Demandes */}
      {tab === 'requests' && (
        <div className="bg-[#111b21] border border-slate-800 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/80 text-slate-400 uppercase text-[11px] border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3">Client</th>
                  <th className="px-4 py-3">Origine</th>
                  <th className="px-4 py-3">Plateforme</th>
                  <th className="px-4 py-3">Statut & Satisfaction</th>
                  <th className="px-4 py-3">Clics / Lien</th>
                  <th className="px-4 py-3">Planifié / Envoyé</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {isLoading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                      Chargement...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      Aucune demande d’avis pour le moment. Configurez vos liens Google / Trustpilot dans l’onglet Paramètres.
                    </td>
                  </tr>
                ) : (
                  items.map((r) => {
                    const meta = STATUS_META[r.status] || STATUS_META.PENDING;
                    return (
                      <tr key={r.id} className="hover:bg-slate-900/40">
                        <td className="px-4 py-3">
                          <div className="font-bold text-white">{r.customerName}</div>
                          <div className="text-[11px] text-slate-400">{r.phone}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          <div>{SOURCE_LABELS[r.source] || r.source}</div>
                          {r.campaign?.name && <div className="text-[10px] text-slate-500">{r.campaign.name}</div>}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-200">{r.platform}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${meta.cls}`}>
                            {meta.label}
                          </span>
                          {r.satisfactionScore && (
                            <span className="ml-2 text-amber-300 font-bold">★ {r.satisfactionScore}/5</span>
                          )}
                          {r.feedbackText && (
                            <p className="text-[11px] text-slate-400 mt-1 max-w-[220px] truncate" title={r.feedbackText}>
                              “{r.feedbackText}”
                            </p>
                          )}
                          {r.error && <p className="text-[10px] text-rose-400 mt-0.5">{r.error}</p>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[11px] text-sky-300">/api/r/{r.shortCode}</span>
                            <a
                              href={r.targetUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-slate-400 hover:text-white"
                              title={r.targetUrl}
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                          <div className="text-[11px] text-emerald-400 font-semibold">{r.clickCount} clic(s)</div>
                        </td>
                        <td className="px-4 py-3 text-slate-400 text-[11px]">
                          <div>Prévu : {new Date(r.scheduledAt).toLocaleString('fr-FR')}</div>
                          {r.sentAt && <div className="text-slate-300">Envoyé : {new Date(r.sentAt).toLocaleString('fr-FR')}</div>}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isAdmin && (
                            <button
                              onClick={() => handleDeleteReq(r.id)}
                              className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Demande unitaire */}
      {singleOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSingleSubmit}
            className="w-full max-w-md bg-[#111b21] border border-slate-700 rounded-2xl p-5 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-white text-base">Envoyer une demande d’avis</h3>
              <button type="button" onClick={() => setSingleOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Nom du client *</label>
              <input
                required
                value={singleForm.customerName}
                onChange={(e) => setSingleForm({ ...singleForm, customerName: e.target.value })}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Téléphone WhatsApp *</label>
              <input
                required
                value={singleForm.phone}
                onChange={(e) => setSingleForm({ ...singleForm, phone: e.target.value })}
                placeholder="Ex: 699112233"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Plateforme</label>
                <select
                  value={singleForm.platformMode}
                  onChange={(e) => setSingleForm({ ...singleForm, platformMode: e.target.value as any })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                >
                  <option value="ROTATION">Rotation</option>
                  <option value="GOOGLE">Google</option>
                  <option value="TRUSTPILOT">Trustpilot</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Parcours</label>
                <select
                  value={singleForm.flowMode}
                  onChange={(e) => setSingleForm({ ...singleForm, flowMode: e.target.value as any })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                >
                  <option value="TWO_STEP">2 étapes (Note → Lien)</option>
                  <option value="DIRECT">Lien direct</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSingleOpen(false)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300">
                Annuler
              </button>
              <button type="submit" className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
                Envoyer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Nouvelle Campagne */}
      {campaignOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCampaignSubmit}
            className="w-full max-w-lg bg-[#111b21] border border-slate-700 rounded-2xl p-5 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-white text-base">Nouvelle Campagne Avis (Lissée Anti-Filtre)</h3>
              <button type="button" onClick={() => setCampaignOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Nom de la campagne *</label>
              <input
                required
                value={campaignForm.name}
                onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })}
                placeholder="Ex: Avis clients Canal+ Décembre"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Source des clients</label>
                <select
                  value={campaignForm.targetType}
                  onChange={(e) => setCampaignForm({ ...campaignForm, targetType: e.target.value as any })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                >
                  <option value="CANAL_SUBSCRIBERS">Abonnés Canal+</option>
                  <option value="CHAT_CLIENTS">Clients convertis (Chat)</option>
                  <option value="CUSTOM_CONTACTS">Liste manuelle ci-dessous</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Max / jour (lissage)</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={campaignForm.maxPerDay}
                  onChange={(e) => setCampaignForm({ ...campaignForm, maxPerDay: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Plateforme</label>
                <select
                  value={campaignForm.platformMode}
                  onChange={(e) => setCampaignForm({ ...campaignForm, platformMode: e.target.value as any })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                >
                  <option value="ROTATION">Rotation Google / Trustpilot</option>
                  <option value="GOOGLE">Google uniquement</option>
                  <option value="TRUSTPILOT">Trustpilot uniquement</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Parcours</label>
                <select
                  value={campaignForm.flowMode}
                  onChange={(e) => setCampaignForm({ ...campaignForm, flowMode: e.target.value as any })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                >
                  <option value="TWO_STEP">2 étapes (Note 1-5 → Lien)</option>
                  <option value="DIRECT">Envoi direct du lien</option>
                </select>
              </div>
            </div>
            {campaignForm.targetType === 'CUSTOM_CONTACTS' && (
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">
                  Contacts (1 par ligne : Nom;Téléphone)
                </label>
                <textarea
                  rows={4}
                  value={campaignForm.rawContactsText}
                  onChange={(e) => setCampaignForm({ ...campaignForm, rawContactsText: e.target.value })}
                  placeholder={'Jean Mbarga;699112233\nAlice Fotso;677889900'}
                  className="w-full p-3 bg-slate-900 border border-slate-700 rounded-xl text-white"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCampaignOpen(false)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300">
                Annuler
              </button>
              <button type="submit" className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
                Lancer la campagne
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
