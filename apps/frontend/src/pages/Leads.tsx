import React, { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import {
  Search,
  Users,
  RotateCw,
  ChevronRight,
  X,
  Flame,
  Calendar,
  Lock,
  Download,
  FileSpreadsheet,
  BellRing,
  MessageSquare,
  Coins,
  Tag,
  Check,
  Clock,
  PauseCircle,
  Ban,
  Send,
  Save,
  UserCheck,
  Award,
  TrendingUp,
  BadgeCheck,
  Shuffle,
  PhoneCall,
  CheckSquare,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { getLeadDisplayName, isLidAccount } from '../lib/lead-utils';

export const Leads: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { user, isAdmin } = useAuth();
  const [searchParams] = useSearchParams();

  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '');
  const [stageFilter, setStageFilter] = useState(searchParams.get('stage') || '');
  const [offerFilter, setOfferFilter] = useState(searchParams.get('offer') || '');
  const [closerFilter, setCloserFilter] = useState(searchParams.get('closerId') || '');
  const [clientStatusFilter, setClientStatusFilter] = useState(searchParams.get('clientStatus') || '');
  const [followUpFilter, setFollowUpFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('updatedAt');
  const [page, setPage] = useState(1);

  const [selectedLead, setSelectedLead] = useState<any | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [resyncing, setResyncing] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'xlsx' | null>(null);
  const [distributing, setDistributing] = useState(false);
  const [bulkCloserId, setBulkCloserId] = useState('');

  // Modale de conversion « Prospect » -> « Client » avec validation du montant réellement encaissé
  const [convertModalLead, setConvertModalLead] = useState<any | null>(null);
  const [convertClosedAmount, setConvertClosedAmount] = useState('');
  const [convertPaymentRef, setConvertPaymentRef] = useState('');
  const [convertCloserId, setConvertCloserId] = useState('');
  const [convertNotes, setConvertNotes] = useState('');
  const [convertingClient, setConvertingClient] = useState(false);

  // Modale d'enregistrement rapide d'un appel depuis la liste des leads
  const [callModalLead, setCallModalLead] = useState<any | null>(null);
  const [callChannel, setCallChannel] = useState('CALL_OUTBOUND');
  const [callOutcome, setCallOutcome] = useState('ANSWERED_INTERESTED');
  const [callSummary, setCallSummary] = useState('');
  const [callNextCallback, setCallNextCallback] = useState('');
  const [savingCall, setSavingCall] = useState(false);

  // Édition rapide dans le tiroir (Drawer)
  const [editOffer, setEditOffer] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editParticipants, setEditParticipants] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editBudget, setEditBudget] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingCriteria, setSavingCriteria] = useState(false);
  const [savedToast, setSavedToast] = useState(false);

  // Relance rapide (unitaire ou groupée)
  const [followUpModal, setFollowUpModal] = useState<{ mode: 'single' | 'bulk'; lead?: any } | null>(null);
  const [followUpMessage, setFollowUpMessage] = useState('');
  const [followUpWhen, setFollowUpWhen] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);

  useEffect(() => {
    if (selectedLead) {
      setEditOffer(selectedLead.recommendedOffer || '');
      setEditPrice(selectedLead.quotedPrice || '');
      setEditAmount(selectedLead.estimatedAmount ? String(selectedLead.estimatedAmount) : '');
      setEditParticipants(selectedLead.participantsCount ? String(selectedLead.participantsCount) : '');
      setEditDate(selectedLead.preferredDate || '');
      setEditBudget(selectedLead.budget || '');
      setEditNotes(selectedLead.closingNotes || '');
    }
  }, [selectedLead]);

  const { data: leadsData, isLoading } = useQuery({
    queryKey: [
      'leads',
      {
        search,
        statusFilter,
        stageFilter,
        offerFilter,
        closerFilter,
        clientStatusFilter,
        followUpFilter,
        dateFrom,
        dateTo,
        sortBy,
        page,
      },
    ],
    queryFn: async () => {
      const res = await api.get('/api/leads', {
        params: {
          search: search || undefined,
          status: statusFilter || undefined,
          stage: stageFilter || undefined,
          offer: offerFilter || undefined,
          assignedAgentId: isAdmin ? closerFilter || undefined : undefined,
          clientStatus: clientStatusFilter || undefined,
          followUp: followUpFilter || undefined,
          from: dateFrom || undefined,
          to: dateTo || undefined,
          sort: sortBy,
          order: 'desc',
          page,
          limit: 20,
        },
      });
      return res.data;
    },
    refetchInterval: 15000,
  });

  // KPIs en temps réel (pour le closer connecté ou la vue globale/filtrée de l'admin)
  const { data: closersPerf } = useQuery({
    queryKey: ['stats-closers', isAdmin ? closerFilter : user?.id],
    queryFn: async () => {
      const res = await api.get('/api/stats/closers', {
        params: {
          closerId: isAdmin && closerFilter && closerFilter !== 'unassigned' ? closerFilter : undefined,
        },
      });
      return res.data;
    },
    refetchInterval: 15000,
  });

  // Liste des closers pour les filtres et attributions
  const { data: closersList } = useQuery({
    queryKey: ['closers-list'],
    queryFn: async () => {
      const res = await api.get('/api/closers/list');
      return res.data as Array<{
        id: string;
        name: string;
        email: string;
        isActive: boolean;
        customCommissionRate: number | null;
      }>;
    },
  });

  const openConvertModal = (lead: any, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const initialAmt = lead.closedAmount ?? lead.estimatedAmount ?? '';
    setConvertClosedAmount(initialAmt ? String(initialAmt) : '');
    setConvertPaymentRef(lead.paymentReference || '');
    setConvertCloserId(lead.assignedAgentId || ( !isAdmin ? user?.id || '' : '' ));
    setConvertNotes(lead.closingNotes || '');
    setConvertModalLead(lead);
  };

  const openCallModal = (lead: any, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setCallChannel('CALL_OUTBOUND');
    setCallOutcome('ANSWERED_INTERESTED');
    setCallSummary('');
    setCallNextCallback('');
    setCallModalLead(lead);
  };

  const handleSaveCallFromLeads = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!callModalLead) return;
    setSavingCall(true);
    try {
      const res = await api.post(`/api/leads/${callModalLead.id}/calls`, {
        channel: callChannel,
        outcome: callOutcome,
        summary: callSummary.trim() || 'Appel commercial effectué.',
        nextCallbackAt: callNextCallback || undefined,
      });
      if (selectedLead?.id === callModalLead.id && res.data?.lead) {
        setSelectedLead({ ...selectedLead, ...res.data.lead });
      }
      setCallModalLead(null);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['closer-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks-badge'] });
      queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
    } catch (err: any) {
      alert(err.response?.data?.error || "Erreur lors de l'enregistrement de l'appel");
    } finally {
      setSavingCall(false);
    }
  };

  const handleConfirmConvertClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertModalLead) return;
    setConvertingClient(true);
    try {
      const cleanAmt = convertClosedAmount ? parseInt(String(convertClosedAmount).replace(/\D/g, ''), 10) : 0;
      const res = await api.post(`/api/leads/${convertModalLead.id}/convert-client`, {
        closedAmount: isNaN(cleanAmt) ? 0 : cleanAmt,
        assignedAgentId: isAdmin ? convertCloserId || null : undefined,
        paymentReference: convertPaymentRef.trim() || null,
        closingNotes: convertNotes.trim() || null,
      });
      if (selectedLead?.id === convertModalLead.id) {
        setSelectedLead({ ...selectedLead, ...res.data });
      }
      setConvertModalLead(null);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers'] });
      queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur lors de la conversion en client');
    } finally {
      setConvertingClient(false);
    }
  };

  const handleRevertToProspect = async (leadId: string) => {
    if (!window.confirm('Voulez-vous repasser ce client au statut Prospect ?')) return;
    try {
      const res = await api.post(`/api/leads/${leadId}/revert-prospect`);
      if (selectedLead?.id === leadId) {
        setSelectedLead({ ...selectedLead, ...res.data });
      }
      setConvertModalLead(null);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers'] });
      queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur lors du changement de statut');
    }
  };

  const handleDistributeRoundRobin = async () => {
    setDistributing(true);
    try {
      const res = await api.post('/api/leads/distribute-round-robin');
      alert(
        res.data.assignedCount > 0
          ? `✓ ${res.data.assignedCount} prospect(s) attribué(s) automatiquement à tour de rôle entre ${res.data.closersCount} closer(s) actif(s).`
          : 'Aucun prospect sans closer à attribuer (ou aucun closer actif).'
      );
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers'] });
    } catch (err: any) {
      alert(err.response?.data?.error || "Erreur lors de l'attribution à tour de rôle");
    } finally {
      setDistributing(false);
    }
  };

  const handleBulkAssignCloser = async (targetCloserId: string) => {
    if (!selectedIds.length) return;
    try {
      await api.post('/api/leads/bulk-assign', {
        leadIds: selectedIds,
        assignedAgentId: targetCloserId === 'unassigned' ? null : targetCloserId,
      });
      setSelectedIds([]);
      setBulkCloserId('');
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers'] });
    } catch (err: any) {
      alert(err.response?.data?.error || "Erreur lors de l'attribution");
    }
  };

  const handleExport = async (format: 'xlsx' | 'csv') => {
    setExporting(format);
    try {
      const res = await api.get('/api/leads/export', {
        params: {
          format,
          search: search || undefined,
          status: statusFilter || undefined,
          stage: stageFilter || undefined,
          offer: offerFilter || undefined,
          followUp: followUpFilter || undefined,
          from: dateFrom || undefined,
          to: dateTo || undefined,
          ids: selectedIds.length ? selectedIds.join(',') : undefined,
        },
        responseType: 'blob',
      });
      const blob = new Blob([res.data], {
        type:
          format === 'csv'
            ? 'text/csv;charset=utf-8'
            : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const dateStr = new Date().toISOString().slice(0, 10);
      a.download = `Leads_ICT_${dateStr}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (e: any) {
      alert(e.response?.data?.error || "Erreur lors de l'extraction des données");
    } finally {
      setExporting(null);
    }
  };

  const handleSaveCriteria = async () => {
    if (!selectedLead) return;
    setSavingCriteria(true);
    try {
      const res = await api.patch(`/api/leads/${selectedLead.id}`, {
        recommendedOffer: editOffer.trim() || null,
        quotedPrice: editPrice.trim() || null,
        estimatedAmount: editAmount ? parseInt(editAmount.replace(/\D/g, ''), 10) || null : null,
        participantsCount: editParticipants ? parseInt(editParticipants, 10) || null : null,
        preferredDate: editDate.trim() || null,
        budget: editBudget.trim() || null,
        closingNotes: editNotes.trim() || null,
      });
      setSelectedLead({ ...selectedLead, ...res.data });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2000);
    } catch (e: any) {
      alert(e.response?.data?.error || 'Erreur sauvegarde');
    } finally {
      setSavingCriteria(false);
    }
  };

  const handleTogglePauseFollowUp = async (lead: any) => {
    try {
      const res = await api.patch(`/api/leads/${lead.id}`, { followUpPaused: !lead.followUpPaused });
      if (selectedLead?.id === lead.id) setSelectedLead({ ...selectedLead, ...res.data });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    } catch (e) {
      console.error(e);
    }
  };

  const openSingleFollowUp = (lead: any, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const fn = lead.firstName && lead.firstName !== 'Prospect' ? ` ${lead.firstName}` : '';
    const offer = lead.recommendedOffer ? ` concernant *${lead.recommendedOffer}*` : ' concernant votre projet de séjour au Cameroun';
    setFollowUpMessage(
      `Bonjour${fn} 👋 Je reviens vers vous${offer}. Avez-vous des questions ou souhaitez-vous que nous bloquions vos dates${lead.preferredDate ? ` (${lead.preferredDate})` : ''} ?`
    );
    setFollowUpWhen('');
    setFollowUpModal({ mode: 'single', lead });
  };

  const openBulkFollowUp = () => {
    setFollowUpMessage(
      'Bonjour {prenom} 👋 Je reviens vers vous concernant {offre}. Souhaitez-vous que je vérifie les disponibilités pour finaliser votre projet ? 😊'
    );
    setFollowUpWhen('');
    setFollowUpModal({ mode: 'bulk' });
  };

  const handleSubmitFollowUp = async () => {
    if (!followUpMessage.trim()) return;
    setSendingFollowUp(true);
    try {
      if (followUpModal?.mode === 'single' && followUpModal.lead) {
        await api.post(`/api/leads/${followUpModal.lead.id}/followups`, {
          message: followUpMessage.trim(),
          scheduledAt: followUpWhen || undefined,
        });
      } else if (followUpModal?.mode === 'bulk') {
        const res = await api.post('/api/followups/bulk', {
          leadIds: selectedIds,
          message: followUpMessage.trim(),
          scheduledAt: followUpWhen || undefined,
        });
        alert(
          `${res.data.created} relance(s) programmée(s) avec étalement anti-spam.${
            res.data.rejected?.length ? `\n${res.data.rejected.length} ignorée(s) (STOP ou sans message entrant).` : ''
          }`
        );
        setSelectedIds([]);
      }
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['followups'] });
      setFollowUpModal(null);
    } catch (e: any) {
      alert(e.response?.data?.error || 'Erreur lors de la programmation de la relance');
    } finally {
      setSendingFollowUp(false);
    }
  };

  const handleResync = async (leadId: string) => {
    setResyncing(true);
    try {
      await api.post(`/api/leads/${leadId}/resync-hubspot`);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      if (selectedLead && selectedLead.id === leadId) {
        const updated = await api.get(`/api/leads/${leadId}`);
        setSelectedLead(updated.data);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setResyncing(false);
    }
  };

  const toggleSelect = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const allCurrentIds: string[] = (leadsData?.data || []).map((l: any) => l.id);
  const allSelected = allCurrentIds.length > 0 && allCurrentIds.every((id) => selectedIds.includes(id));
  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds((prev) => prev.filter((id) => !allCurrentIds.includes(id)));
    else setSelectedIds((prev) => Array.from(new Set([...prev, ...allCurrentIds])));
  };

  const isLeadConverted = (lead: any) =>
    Boolean(lead?.isClient || lead?.leadStatus === 'Client converti' || lead?.conversationStage === 'CUSTOMER');

  const getStatusBadge = (status: string, lead?: any) => {
    if (lead && isLeadConverted(lead)) {
      return (
        <span className="text-[11px] bg-emerald-500 text-slate-950 font-extrabold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 shadow-sm shadow-emerald-500/30">
          <BadgeCheck className="w-3.5 h-3.5" /> Client Converti
        </span>
      );
    }
    switch (status) {
      case 'Client converti':
        return (
          <span className="text-[11px] bg-emerald-500 text-slate-950 font-extrabold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1">
            <BadgeCheck className="w-3.5 h-3.5" /> Client Converti
          </span>
        );
      case 'Opportunite chaude':
        return (
          <span className="text-[11px] bg-rose-500/20 text-rose-300 font-bold px-2 py-0.5 rounded-full border border-rose-500/30 inline-flex items-center gap-1">
            <Flame className="w-3 h-3" /> Chaud
          </span>
        );
      case 'Prospect qualifie':
        return (
          <span className="text-[11px] bg-emerald-500/20 text-emerald-300 font-bold px-2 py-0.5 rounded-full border border-emerald-500/30">
            Qualifié
          </span>
        );
      case 'Prospect tiede':
        return (
          <span className="text-[11px] bg-amber-500/20 text-amber-300 font-bold px-2 py-0.5 rounded-full border border-amber-500/30">
            Tiède
          </span>
        );
      default:
        return (
          <span className="text-[11px] bg-slate-500/20 text-slate-400 font-medium px-2 py-0.5 rounded-full">
            Froid
          </span>
        );
    }
  };

  const formatRelDate = (d?: string | null) => {
    if (!d) return null;
    const date = new Date(d);
    if (isNaN(date.getTime())) return null;
    const diffH = Math.round((date.getTime() - Date.now()) / 3600000);
    if (diffH < -24) return `il y a ${Math.round(Math.abs(diffH) / 24)}j`;
    if (diffH < 0) return `il y a ${Math.abs(diffH)}h`;
    if (diffH === 0) return 'imminent';
    if (diffH < 24) return `dans ${diffH}h`;
    return `dans ${Math.round(diffH / 24)}j`;
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto space-y-5">
      {/* En-tête + Boutons d'Extraction Connectée */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
            Leads & Prospects — Vue Closing Enrichie
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Critères de choix complets (offre, prix, participants, date) affichés instantanément sans ouvrir chaque fiche, avec extraction directe.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && selectedIds.length > 0 && (
            <div className="flex items-center gap-1.5 bg-slate-900 border border-emerald-500/40 rounded-xl px-2.5 py-1.5 text-xs">
              <span className="text-slate-400 font-semibold">Attribuer ({selectedIds.length}) :</span>
              <select
                value={bulkCloserId}
                onChange={(e) => {
                  const val = e.target.value;
                  setBulkCloserId(val);
                  if (val) handleBulkAssignCloser(val);
                }}
                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="">Choisir un closer...</option>
                {closersList?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="unassigned">— Retirer l'attribution —</option>
              </select>
            </div>
          )}

          {isAdmin && (closersPerf?.summary?.unassignedProspectsCount || 0) > 0 && (
            <button
              onClick={handleDistributeRoundRobin}
              disabled={distributing}
              className="flex items-center gap-1.5 bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow-lg shadow-indigo-500/20 transition-all"
              title="Répartir automatiquement les prospects non attribués à tour de rôle entre les closers actifs"
            >
              <Shuffle className="w-4 h-4" />
              <span>
                {distributing
                  ? 'Répartition...'
                  : `Distribuer à tour de rôle (${closersPerf?.summary?.unassignedProspectsCount})`}
              </span>
            </button>
          )}

          {selectedIds.length > 0 && (
            <button
              onClick={openBulkFollowUp}
              className="flex items-center gap-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-3.5 py-2 rounded-xl text-xs shadow-lg shadow-amber-500/20 transition-all"
            >
              <BellRing className="w-4 h-4" />
              <span>Relancer la sélection ({selectedIds.length})</span>
            </button>
          )}

          <button
            onClick={() => handleExport('xlsx')}
            disabled={exporting !== null}
            className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold px-3.5 py-2 rounded-xl text-xs shadow-lg shadow-emerald-500/20 transition-all"
            title="Exporter vers Excel (.xlsx) avec feuille de synthèse et filtres"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>
              {exporting === 'xlsx'
                ? 'Export Excel...'
                : selectedIds.length
                ? `Extraire Excel (${selectedIds.length})`
                : 'Extraire Excel (.xlsx)'}
            </span>
          </button>

          <button
            onClick={() => handleExport('csv')}
            disabled={exporting !== null}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 font-semibold px-3.5 py-2 rounded-xl text-xs border border-slate-700 transition-all"
            title="Exporter en CSV UTF-8 (séparateur point-virgule compatible Excel FR)"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>{exporting === 'csv' ? 'Export CSV...' : 'Extraire CSV'}</span>
          </button>
        </div>
      </div>

      {/* Bandeau KPIs Closer / Équipe en temps réel : Prospects • Ventes • Taux Conversion • CA Réalisé vs Estimé • Commissions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="glass-panel p-4 rounded-2xl border border-slate-800 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              {isAdmin ? 'Prospects Reçus' : 'Mon Portefeuille'}
            </p>
            <p className="text-2xl font-black text-white mt-1">
              {closersPerf?.summary?.totalProspects ?? leadsData?.total ?? 0}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {isAdmin
                ? `${closersPerf?.summary?.unassignedProspectsCount || 0} non attribué(s)`
                : 'Prospects attribués'}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-slate-800 text-emerald-400 flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl border border-emerald-500/30 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">Ventes Conclues</p>
            <p className="text-2xl font-black text-white mt-1">
              {closersPerf?.summary?.salesCount ?? 0}
            </p>
            <p className="text-[11px] text-emerald-300/90 mt-0.5">Clients convertis & payés</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
            <BadgeCheck className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl border border-indigo-500/30 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-400">Taux de Conversion</p>
            <p className="text-2xl font-black text-white mt-1">
              {closersPerf?.summary?.conversionRate ?? 0}%
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {closersPerf?.summary?.salesCount || 0} vente(s) / {closersPerf?.summary?.totalProspects || 0} prospect(s)
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center">
            <TrendingUp className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl border border-amber-500/30 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">CA Réalisé (Validé)</p>
            <p className="text-lg font-black text-white mt-1">
              {(closersPerf?.summary?.realizedRevenueFcfa || 0).toLocaleString('fr-FR')} FCFA
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              vs Estimé : {(closersPerf?.summary?.estimatedRevenueFcfa || 0).toLocaleString('fr-FR')} FCFA
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center">
            <Coins className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl border border-purple-500/40 bg-purple-500/5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-purple-300">
              Commissions Acquises ({closersPerf?.config?.defaultCommissionRate ?? 5}%)
            </p>
            <p className="text-lg font-black text-purple-200 mt-1">
              {(closersPerf?.summary?.totalCommissionFcfa || 0).toLocaleString('fr-FR')} FCFA
            </p>
            <p className="text-[11px] text-purple-300/80 mt-0.5">Calculées sur ventes validées</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-purple-500/20 text-purple-300 flex items-center justify-center">
            <Award className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Barre de Filtres & Recherche */}
      <div className="glass-panel p-4 rounded-2xl border border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[230px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Rechercher nom, téléphone, entreprise, offre, date..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full bg-slate-900 border border-slate-700/80 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <select
            value={clientStatusFilter}
            onChange={(e) => {
              setClientStatusFilter(e.target.value);
              setPage(1);
            }}
            className="bg-slate-900 border border-emerald-500/40 rounded-xl px-3 py-2 text-xs text-emerald-300 font-semibold focus:outline-none focus:border-emerald-500"
          >
            <option value="">Prospects & Clients (Tous)</option>
            <option value="prospect">Prospects en cours uniquement</option>
            <option value="client">✓ Clients convertis (Ventes validées)</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="">Tous les statuts</option>
            <option value="Client converti">✓ Client converti (Payé)</option>
            <option value="Opportunite chaude">Opportunité chaude (≥ 80)</option>
            <option value="Prospect qualifie">Prospect qualifié (61-79)</option>
            <option value="Prospect tiede">Prospect tiède (30-60)</option>
            <option value="Prospect froid">Prospect froid (&lt; 30)</option>
          </select>

          <select
            value={offerFilter}
            onChange={(e) => {
              setOfferFilter(e.target.value);
              setPage(1);
            }}
            className="bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="">Toutes les offres</option>
            <option value="ILE_EDING">Île Eding</option>
            <option value="Kribi">Kribi & Chutes de la Lobé</option>
            <option value="Ebogo">Écotourisme Ebogo & Pirogue</option>
            <option value="Mont Cameroun">Ascension Mont Cameroun</option>
            <option value="Limb">Limbé & Sémé Beach</option>
            <option value="AVIP">Assistance Voyage (AVIP)</option>
            <option value="Inside School">Inside School & Team Building</option>
            <option value="Turquie">Sourcing Turquie</option>
          </select>

          {isAdmin && (
            <select
              value={closerFilter}
              onChange={(e) => {
                setCloserFilter(e.target.value);
                setPage(1);
              }}
              className="bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="">Tous les closers</option>
              <option value="unassigned">Non attribués</option>
              {closersList?.map((c) => (
                <option key={c.id} value={c.id}>
                  Closer : {c.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={stageFilter}
            onChange={(e) => {
              setStageFilter(e.target.value);
              setPage(1);
            }}
            className="bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="">Toutes les étapes</option>
            <option value="NEW_CONTACT">Nouveau contact</option>
            <option value="DISCOVERY">Découverte</option>
            <option value="QUALIFICATION">Qualification</option>
            <option value="RECOMMENDATION">Recommandation</option>
            <option value="OBJECTION_HANDLING">Objections</option>
            <option value="CONVERSION">Conversion</option>
            <option value="CUSTOMER">Client</option>
          </select>

          <select
            value={followUpFilter}
            onChange={(e) => {
              setFollowUpFilter(e.target.value);
              setPage(1);
            }}
            className="bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="">Suivi / Relances (tous)</option>
            <option value="waiting">À relancer (en attente de réponse)</option>
            <option value="paused">Relances auto en pause</option>
            <option value="optout">Désinscrits (STOP)</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="updatedAt">Tri : Activité récente</option>
            <option value="qualificationScore">Tri : Score décroissant</option>
            <option value="closedAmount">Tri : Montant encaissé validé</option>
            <option value="estimatedAmount">Tri : Montant estimé</option>
            <option value="participantsCount">Tri : Nb participants</option>
            <option value="createdAt">Tri : Date de création</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            <span>Période :</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="bg-slate-900 border border-slate-700/80 rounded-lg px-2.5 py-1 text-xs text-white"
            />
            <span>→</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="bg-slate-900 border border-slate-700/80 rounded-lg px-2.5 py-1 text-xs text-white"
            />
            {(search ||
              statusFilter ||
              stageFilter ||
              offerFilter ||
              closerFilter ||
              clientStatusFilter ||
              followUpFilter ||
              dateFrom ||
              dateTo) && (
              <button
                onClick={() => {
                  setSearch('');
                  setStatusFilter('');
                  setStageFilter('');
                  setOfferFilter('');
                  setCloserFilter('');
                  setClientStatusFilter('');
                  setFollowUpFilter('');
                  setDateFrom('');
                  setDateTo('');
                  setPage(1);
                }}
                className="text-rose-400 hover:text-rose-300 font-semibold ml-2"
              >
                Réinitialiser filtres
              </button>
            )}
          </div>
          <div>
            <strong className="text-white">{leadsData?.total || 0}</strong> prospect(s) correspondant aux critères
          </div>
        </div>
      </div>

      {/* Tableau enrichi des Leads — affiche instantanément Offre, Prix, Participants, Date */}
      <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/90 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3.5 px-3 w-8">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-0"
                  />
                </th>
                <th className="py-3.5 px-3">Prospect</th>
                <th className="py-3.5 px-3">Offre sélectionnée</th>
                <th className="py-3.5 px-3">Prix & Budget</th>
                <th className="py-3.5 px-3">Participants</th>
                <th className="py-3.5 px-3">Date choisie</th>
                <th className="py-3.5 px-3">Score & Statut</th>
                <th className="py-3.5 px-3">Suivi / Relance</th>
                <th className="py-3.5 px-3 text-right">Actions rapides</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-200">
              {isLoading ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-500">
                    Chargement des prospects...
                  </td>
                </tr>
              ) : leadsData?.data?.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-500">
                    Aucun prospect ne correspond aux critères
                  </td>
                </tr>
              ) : (
                leadsData?.data?.map((lead: any) => {
                  const isChecked = selectedIds.includes(lead.id);
                  const lastMsg = lead.messages?.[0];
                  return (
                    <tr
                      key={lead.id}
                      onClick={() => setSelectedLead(lead)}
                      className={`hover:bg-slate-800/40 cursor-pointer transition-colors ${
                        isChecked ? 'bg-emerald-500/5' : ''
                      }`}
                    >
                      <td className="py-3.5 px-3" onClick={(e) => toggleSelect(lead.id, e)}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {}}
                          className="rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-0"
                        />
                      </td>

                      {/* Prospect */}
                      <td className="py-3.5 px-3">
                        <div className="font-bold text-white flex items-center gap-1.5">
                          <span>{getLeadDisplayName(lead)}</span>
                          {lead.isB2B && (
                            <span className="bg-amber-500/20 text-amber-300 font-bold text-[9px] px-1.5 py-0.5 rounded">
                              B2B
                            </span>
                          )}
                          {lead.isVip && (
                            <span className="bg-purple-500/20 text-purple-300 font-bold text-[9px] px-1.5 py-0.5 rounded">
                              VIP
                            </span>
                          )}
                          {isLidAccount(lead) && (
                            <span
                              className="inline-flex items-center text-[9px] text-amber-400 bg-amber-500/10 px-1 py-0.5 rounded border border-amber-500/20"
                              title="Identifiant masqué WhatsApp (LID)"
                            >
                              <Lock className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {lead.realPhone ? (
                            <span className="text-emerald-400 font-mono font-medium">{lead.realPhone}</span>
                          ) : isLidAccount(lead) ? (
                            <span className="text-amber-400/90">ID WhatsApp masqué</span>
                          ) : (
                            <span className="font-mono">{lead.phone}</span>
                          )}
                          {lead.customerType && lead.customerType !== 'Inconnu' ? ` • ${lead.customerType}` : ''}
                        </div>
                        {lead.company && <div className="text-[10px] text-amber-400 font-semibold">{lead.company}</div>}
                        {lead.assignedAgent && (
                          <div className="text-[10px] text-indigo-300 font-semibold mt-0.5 flex items-center gap-1">
                            <UserCheck className="w-3 h-3 text-indigo-400" />
                            <span>Closer : {lead.assignedAgent.name}</span>
                          </div>
                        )}
                      </td>

                      {/* Offre sélectionnée */}
                      <td className="py-3.5 px-3 max-w-[230px]">
                        {lead.recommendedOffer ? (
                          <div className="font-semibold text-emerald-300 flex items-start gap-1.5">
                            <Tag className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            <span className="line-clamp-2">{lead.recommendedOffer}</span>
                          </div>
                        ) : (
                          <span className="text-slate-500 italic">En découverte</span>
                        )}
                        {lead.need && (
                          <p className="text-[10px] text-slate-400 truncate mt-0.5" title={lead.need}>
                            {lead.need}
                          </p>
                        )}
                      </td>

                      {/* Prix & Budget (+ Montant encaissé validé et commission closer) */}
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {isLeadConverted(lead) && typeof lead.closedAmount === 'number' ? (
                          <div>
                            <div className="font-extrabold text-emerald-400 flex items-center gap-1">
                              <BadgeCheck className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Encaissé : {lead.closedAmount.toLocaleString('fr-FR')} FCFA</span>
                            </div>
                            <div className="text-[10px] text-purple-300 font-semibold mt-0.5">
                              Commission ({lead.commissionRate ?? closersPerf?.config?.defaultCommissionRate ?? 5}%) :{' '}
                              {(lead.commissionAmount ?? 0).toLocaleString('fr-FR')} FCFA
                            </div>
                            {lead.estimatedAmount ? (
                              <div className="text-[10px] text-slate-500">
                                Estimé init. : {lead.estimatedAmount.toLocaleString('fr-FR')} FCFA
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <>
                            {lead.quotedPrice ? (
                              <div className="font-bold text-white flex items-center gap-1">
                                <Coins className="w-3.5 h-3.5 text-amber-400" />
                                <span>{lead.quotedPrice}</span>
                              </div>
                            ) : lead.budget ? (
                              <div className="font-semibold text-slate-200" title="Budget annoncé par le prospect">
                                Budget : {lead.budget}
                              </div>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                            {lead.estimatedAmount ? (
                              <div className="text-[10px] text-emerald-400 font-semibold mt-0.5">
                                Total ≈ {lead.estimatedAmount.toLocaleString('fr-FR')} FCFA
                              </div>
                            ) : lead.quotedPrice && lead.budget ? (
                              <div className="text-[10px] text-slate-400 mt-0.5">Budget : {lead.budget}</div>
                            ) : null}
                          </>
                        )}
                      </td>

                      {/* Participants */}
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {lead.participantsCount ? (
                          <span className="inline-flex items-center gap-1.5 bg-slate-800/90 border border-slate-700 text-white font-bold px-2.5 py-1 rounded-lg">
                            <Users className="w-3.5 h-3.5 text-emerald-400" />
                            {lead.participantsCount} pers.
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>

                      {/* Date choisie */}
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {lead.preferredDate ? (
                          <span className="inline-flex items-center gap-1.5 bg-slate-800/90 border border-slate-700 text-amber-200 font-semibold px-2.5 py-1 rounded-lg">
                            <Calendar className="w-3.5 h-3.5 text-amber-400" />
                            {lead.preferredDate}
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>

                      {/* Score & Statut */}
                      <td className="py-3.5 px-3">
                        <div className="flex items-center gap-2 mb-1">
                          {getStatusBadge(lead.leadStatus, lead)}
                          <span className="font-extrabold text-emerald-400">{lead.qualificationScore}/100</span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Étape : <span className="text-slate-300 font-medium">{lead.nextStep || 'Nurturing'}</span>
                        </div>
                      </td>

                      {/* Suivi / Relance */}
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {lead.optOut ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded-full border border-rose-500/20">
                            <Ban className="w-3 h-3" /> STOP
                          </span>
                        ) : lead.nextFollowUpAt ? (
                          <div className="text-[11px] text-amber-300 font-semibold flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <span>Relance {formatRelDate(lead.nextFollowUpAt)}</span>
                          </div>
                        ) : lead.awaitingReply ? (
                          <span className="text-[11px] text-slate-300">En attente client</span>
                        ) : (
                          <span className="text-[11px] text-emerald-400">À jour</span>
                        )}
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {lead.callsCount > 0 ? (
                            <span className="text-indigo-300 font-semibold mr-1.5">
                              📞 {lead.callsCount} appel(s)
                            </span>
                          ) : null}
                          {Array.isArray(lead.checklist) ? (
                            <span className="text-emerald-400/90 font-semibold mr-1.5">
                              ✓ {lead.checklist.filter((s: any) => s.done).length}/{lead.checklist.length} étapes
                            </span>
                          ) : null}
                          {lead.followUpCount > 0 ? `${lead.followUpCount} relance(s)` : ''}
                          {lastMsg ? ` • msg ${formatRelDate(lastMsg.createdAt) || ''}` : ''}
                        </div>
                      </td>

                      {/* Actions rapides */}
                      <td className="py-3.5 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          {isLeadConverted(lead) ? (
                            <button
                              onClick={(e) => openConvertModal(lead, e)}
                              title="Client converti — Modifier le montant encaissé ou la vente"
                              className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-bold text-[11px] inline-flex items-center gap-1 transition-colors"
                            >
                              <BadgeCheck className="w-3.5 h-3.5" />
                              <span>Client ✓</span>
                            </button>
                          ) : (
                            <button
                              onClick={(e) => openConvertModal(lead, e)}
                              title="Convertir ce Prospect en Client et valider le montant encaissé"
                              className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[11px] inline-flex items-center gap-1 shadow-sm shadow-emerald-500/20 transition-all"
                            >
                              <BadgeCheck className="w-3.5 h-3.5" />
                              <span>Convertir en Client</span>
                            </button>
                          )}
                          <button
                            onClick={(e) => openCallModal(lead, e)}
                            title="Enregistrer un appel téléphonique & programmer un rappel"
                            className="p-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 transition-colors"
                          >
                            <PhoneCall className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => openSingleFollowUp(lead, e)}
                            disabled={lead.optOut}
                            title="Relancer ce prospect sur WhatsApp"
                            className="p-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 disabled:opacity-30 transition-colors"
                          >
                            <BellRing className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => navigate(`/conversations?leadId=${lead.id}`)}
                            title="Ouvrir la conversation"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                          <Link
                            to={`/leads/${lead.id}`}
                            className="inline-flex items-center gap-0.5 text-emerald-400 hover:text-emerald-300 font-semibold pl-1"
                          >
                            <span>Fiche</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {leadsData && leadsData.totalPages > 1 && (
          <div className="p-4 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <span>
              Page {leadsData.page} sur {leadsData.totalPages} ({leadsData.total} prospects)
            </span>
            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(p - 1, 1))}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 rounded-lg text-white"
              >
                Précédent
              </button>
              <button
                disabled={page >= leadsData.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 rounded-lg text-white"
              >
                Suivant
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Panneau latéral escamotable (Drawer Closing Rapide) */}
      {selectedLead && (
        <div className="fixed inset-y-0 right-0 w-full sm:w-[440px] bg-[#111b21] border-l border-slate-800 shadow-2xl z-50 flex flex-col p-5 sm:p-6 overflow-y-auto animate-in slide-in-from-right duration-200">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                Fiche Closing Instantanée
              </span>
              <h2 className="text-base font-extrabold text-white mt-0.5">{getLeadDisplayName(selectedLead)}</h2>
              <p className="text-xs text-slate-400 font-mono">
                {selectedLead.realPhone || selectedLead.phone}
                {selectedLead.email ? ` • ${selectedLead.email}` : ''}
              </p>
            </div>
            <button onClick={() => setSelectedLead(null)} className="text-slate-400 hover:text-white p-1">
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="py-5 space-y-5 flex-1 text-xs">
            {/* Bouton de Conversion Prospect -> Client dans le Drawer */}
            <div
              className={`p-4 rounded-2xl border space-y-2.5 ${
                isLeadConverted(selectedLead)
                  ? 'bg-emerald-500/10 border-emerald-500/40'
                  : 'bg-gradient-to-r from-emerald-500/15 to-teal-500/10 border-emerald-500/30'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <BadgeCheck className="w-4 h-4 text-emerald-400" />
                  <span>{isLeadConverted(selectedLead) ? 'Vente Conclue (Statut Client)' : 'Conversion Vente & Paiement'}</span>
                </span>
                {isLeadConverted(selectedLead) && (
                  <span className="text-[10px] bg-emerald-500 text-slate-950 font-extrabold px-2 py-0.5 rounded-full">
                    CLIENT PAYÉ
                  </span>
                )}
              </div>

              {isLeadConverted(selectedLead) ? (
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-300">
                    <span>Montant réellement encaissé :</span>
                    <strong className="text-emerald-400">
                      {(selectedLead.closedAmount ?? selectedLead.estimatedAmount ?? 0).toLocaleString('fr-FR')} FCFA
                    </strong>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Commission closer ({selectedLead.commissionRate ?? closersPerf?.config?.defaultCommissionRate ?? 5}%) :</span>
                    <strong className="text-purple-300">
                      {(selectedLead.commissionAmount ?? 0).toLocaleString('fr-FR')} FCFA
                    </strong>
                  </div>
                  <div className="flex items-center gap-2 pt-1.5">
                    <button
                      onClick={() => openConvertModal(selectedLead)}
                      className="flex-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-bold py-1.5 rounded-xl border border-emerald-500/30 text-xs"
                    >
                      Ajuster le montant encaissé
                    </button>
                    <button
                      onClick={() => handleRevertToProspect(selectedLead.id)}
                      className="px-2.5 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 rounded-xl border border-rose-500/30 text-[11px]"
                    >
                      Annuler
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-[11px] text-slate-300">
                    Basculez ce prospect au statut <strong>Client</strong> dès réception du paiement et validez le chiffre d'affaires réel.
                  </p>
                  <button
                    onClick={() => openConvertModal(selectedLead)}
                    className="w-full flex items-center justify-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold py-2.5 rounded-xl shadow-lg shadow-emerald-500/20 transition-all"
                  >
                    <BadgeCheck className="w-4 h-4" />
                    <span>Convertir en Client & Valider le montant</span>
                  </button>
                </div>
              )}
            </div>

            {/* Score et Statut */}
            <div className="glass-panel p-4 rounded-2xl border border-slate-800 space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-slate-300 font-semibold">Score IA</span>
                <span className="text-base font-black text-emerald-400">{selectedLead.qualificationScore}/100</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">Statut :</span>
                {getStatusBadge(selectedLead.leadStatus, selectedLead)}
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">Prochaine étape :</span>
                <span className="font-bold text-amber-300">{selectedLead.nextStep || 'Nurturing'}</span>
              </div>
            </div>

            {/* Critères de choix éditables en direct (sans ouvrir la fiche complète) */}
            <div className="bg-slate-900/70 p-4 rounded-2xl border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-emerald-400 uppercase tracking-wider text-[11px]">
                  Critères de Choix & Closing
                </h4>
                {savedToast && (
                  <span className="text-[11px] text-emerald-400 flex items-center gap-1 font-semibold">
                    <Check className="w-3.5 h-3.5" /> Enregistré
                  </span>
                )}
              </div>

              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Offre sélectionnée / recommandée</label>
                <input
                  type="text"
                  value={editOffer}
                  onChange={(e) => setEditOffer(e.target.value)}
                  placeholder="Ex: Escapade Balnéaire Kribi & Chutes de la Lobé"
                  className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Prix communiqué</label>
                  <input
                    type="text"
                    value={editPrice}
                    onChange={(e) => setEditPrice(e.target.value)}
                    placeholder="75 000 FCFA / pers"
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Total estimé (FCFA)</label>
                  <input
                    type="number"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    placeholder="300000"
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Nombre de participants</label>
                  <input
                    type="number"
                    value={editParticipants}
                    onChange={(e) => setEditParticipants(e.target.value)}
                    placeholder="Ex: 4"
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Date choisie</label>
                  <input
                    type="text"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    placeholder="Ex: 15-17 décembre"
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Budget annoncé par le prospect</label>
                <input
                  type="text"
                  value={editBudget}
                  onChange={(e) => setEditBudget(e.target.value)}
                  placeholder="Ex: 500 000 FCFA"
                  className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Notes internes de closing</label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Notes pour l'équipe commerciale (non visibles par le client)..."
                  className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <button
                onClick={handleSaveCriteria}
                disabled={savingCriteria}
                className="w-full flex items-center justify-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold py-2 rounded-xl transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingCriteria ? 'Enregistrement...' : 'Enregistrer les critères'}</span>
              </button>
            </div>

            {/* Actions de Relance rapide */}
            <div className="glass-panel p-4 rounded-2xl border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">Suivi & Relances WhatsApp</span>
                <span className="text-[11px] text-slate-400">{selectedLead.followUpCount || 0} envoyée(s)</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => openSingleFollowUp(selectedLead)}
                  disabled={selectedLead.optOut}
                  className="flex-1 flex items-center justify-center gap-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold py-2 rounded-xl transition-colors"
                >
                  <BellRing className="w-3.5 h-3.5" />
                  <span>Relancer</span>
                </button>
                <button
                  onClick={() => handleTogglePauseFollowUp(selectedLead)}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold flex items-center gap-1"
                >
                  <PauseCircle className="w-3.5 h-3.5" />
                  <span>{selectedLead.followUpPaused ? 'Reprendre auto' : 'Pause auto'}</span>
                </button>
              </div>
            </div>

            {/* HubSpot */}
            <div className="glass-panel p-4 rounded-2xl border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">HubSpot CRM</span>
                <span className="font-semibold text-emerald-400">{selectedLead.hubspotSyncStatus}</span>
              </div>
              <button
                onClick={() => handleResync(selectedLead.id)}
                disabled={resyncing}
                className="w-full flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold py-2 rounded-xl border border-slate-700"
              >
                <RotateCw className={`w-3.5 h-3.5 ${resyncing ? 'animate-spin' : ''}`} />
                <span>Resynchroniser HubSpot</span>
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800 flex items-center gap-2.5">
            <Link
              to={`/conversations?leadId=${selectedLead.id}`}
              className="flex-1 bg-slate-800 hover:bg-slate-700 text-white font-bold py-2.5 rounded-xl text-xs text-center border border-slate-700"
            >
              Chat Live
            </Link>
            <Link
              to={`/leads/${selectedLead.id}`}
              className="flex-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold py-2.5 rounded-xl text-xs text-center"
            >
              Fiche complète
            </Link>
          </div>
        </div>
      )}

      {/* Modal de Relance (unitaire ou groupée) */}
      {followUpModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111b21] border border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <BellRing className="w-5 h-5 text-amber-400" />
                <span>
                  {followUpModal.mode === 'single'
                    ? `Relancer ${getLeadDisplayName(followUpModal.lead)}`
                    : `Relance groupée (${selectedIds.length} prospects)`}
                </span>
              </h3>
              <button onClick={() => setFollowUpModal(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              Variables disponibles : <code className="text-emerald-400">{'{prenom}'}</code>,{' '}
              <code className="text-emerald-400">{'{offre}'}</code>,{' '}
              <code className="text-emerald-400">{'{date}'}</code>,{' '}
              <code className="text-emerald-400">{'{participants}'}</code>,{' '}
              <code className="text-emerald-400">{'{prix}'}</code>. Les envois sont automatiquement espacés et limités aux heures ouvrées pour protéger votre numéro WhatsApp.
            </p>

            <div>
              <label className="text-xs text-slate-300 font-semibold block mb-1.5">Message WhatsApp</label>
              <textarea
                rows={4}
                value={followUpMessage}
                onChange={(e) => setFollowUpMessage(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-xs text-slate-300 font-semibold block mb-1.5">
                Date d'envoi (laisser vide pour envoyer dès le prochain cycle)
              </label>
              <input
                type="datetime-local"
                value={followUpWhen}
                onChange={(e) => setFollowUpWhen(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                onClick={() => setFollowUpModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Annuler
              </button>
              <button
                onClick={handleSubmitFollowUp}
                disabled={sendingFollowUp || !followUpMessage.trim()}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-bold"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sendingFollowUp ? 'Programmation...' : followUpWhen ? 'Programmer la relance' : 'Envoyer la relance'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale de Conversion « Prospect » -> « Client » & Validation du Montant Encaissé */}
      {convertModalLead && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111b21] border border-emerald-500/40 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400">
                  Validation de Vente & Commission
                </span>
                <h3 className="text-base font-extrabold text-white flex items-center gap-2 mt-0.5">
                  <BadgeCheck className="w-5 h-5 text-emerald-400" />
                  <span>Convertir {getLeadDisplayName(convertModalLead)} en Client</span>
                </h3>
              </div>
              <button onClick={() => setConvertModalLead(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmConvertClient} className="space-y-4 text-xs">
              {/* Rappel du budget / montant initialement estimé */}
              <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 grid grid-cols-2 gap-3">
                <div>
                  <span className="text-[10px] text-slate-400 block">Offre sélectionnée</span>
                  <strong className="text-emerald-300">{convertModalLead.recommendedOffer || 'Séjour ICT'}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">Budget / Montant estimé initial</span>
                  <strong className="text-amber-300">
                    {convertModalLead.estimatedAmount
                      ? `${convertModalLead.estimatedAmount.toLocaleString('fr-FR')} FCFA`
                      : convertModalLead.quotedPrice || convertModalLead.budget || 'Non chiffré'}
                  </strong>
                </div>
              </div>

              {/* Montant réellement encaissé */}
              <div>
                <label className="text-xs text-white font-bold block mb-1.5">
                  Montant réellement encaissé validé (en FCFA) *
                </label>
                <input
                  type="number"
                  required
                  min={0}
                  step={500}
                  value={convertClosedAmount}
                  onChange={(e) => setConvertClosedAmount(e.target.value)}
                  placeholder="Ex: 60000"
                  className="w-full bg-slate-950 border border-emerald-500/50 rounded-xl px-3.5 py-2.5 text-sm font-extrabold text-white focus:border-emerald-400 focus:outline-none"
                  autoFocus
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Confirmez ou ajustez le chiffre d'affaires réel payé par le client par rapport au budget estimé.
                </p>
              </div>

              {/* Calcul automatique de la commission en direct */}
              {(() => {
                const parsedAmt = parseInt(String(convertClosedAmount || '0').replace(/\D/g, ''), 10) || 0;
                const selectedCloserObj = closersList?.find((c) => c.id === convertCloserId);
                const rate =
                  selectedCloserObj?.customCommissionRate ??
                  closersPerf?.config?.defaultCommissionRate ??
                  5;
                const comm = Math.round(parsedAmt * (rate / 100));
                return (
                  <div className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-bold text-purple-300 block">
                        Commission Closer calculée automatiquement ({rate}%)
                      </span>
                      <span className="text-[10px] text-slate-400">
                        Ajoutée en temps réel au tableau de bord du closer
                      </span>
                    </div>
                    <span className="text-base font-black text-purple-200">
                      {comm.toLocaleString('fr-FR')} FCFA
                    </span>
                  </div>
                );
              })()}

              {/* Attribution Closer (visible pour Admin) */}
              {isAdmin && (
                <div>
                  <label className="text-xs text-slate-300 font-semibold block mb-1">
                    Closer responsable de la vente
                  </label>
                  <select
                    value={convertCloserId}
                    onChange={(e) => setConvertCloserId(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">— Aucun closer spécifique (Vente directe) —</option>
                    {closersList?.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.email})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-semibold block mb-1">
                    Mode / Référence de paiement
                  </label>
                  <input
                    type="text"
                    value={convertPaymentRef}
                    onChange={(e) => setConvertPaymentRef(e.target.value)}
                    placeholder="Ex: Orange Money / MTN / Espèces"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-semibold block mb-1">
                    Note de validation
                  </label>
                  <input
                    type="text"
                    value={convertNotes}
                    onChange={(e) => setConvertNotes(e.target.value)}
                    placeholder="Acompte ou solde réglé..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setConvertModalLead(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={convertingClient}
                  className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold shadow-lg shadow-emerald-500/20"
                >
                  <BadgeCheck className="w-4 h-4" />
                  <span>
                    {convertingClient ? 'Validation en cours...' : 'Valider le paiement & Convertir en Client'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modale d'enregistrement rapide d'un Appel Téléphonique & Programmation de Rappel */}
      {callModalLead && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111b21] border border-indigo-500/40 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-400">
                  Suivi par Appel Closer
                </span>
                <h3 className="text-base font-extrabold text-white flex items-center gap-2 mt-0.5">
                  <PhoneCall className="w-5 h-5 text-indigo-400" />
                  <span>Enregistrer un appel — {getLeadDisplayName(callModalLead)}</span>
                </h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  Tél : {callModalLead.realPhone || callModalLead.phone}
                </p>
              </div>
              <button onClick={() => setCallModalLead(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCallFromLeads} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Canal utilisé</label>
                  <select
                    value={callChannel}
                    onChange={(e) => setCallChannel(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  >
                    <option value="CALL_OUTBOUND">📞 Appel téléphonique sortant</option>
                    <option value="WHATSAPP_CALL">🟢 Appel WhatsApp</option>
                    <option value="CALL_INBOUND">📲 Appel entrant client</option>
                    <option value="MEETING">🤝 Rendez-vous / Visio</option>
                    <option value="NOTE">📝 Note de suivi</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Résultat de l'appel *</label>
                  <select
                    value={callOutcome}
                    onChange={(e) => setCallOutcome(e.target.value)}
                    className="w-full bg-slate-950 border border-indigo-500/50 rounded-xl px-3 py-2 text-white font-bold"
                  >
                    <option value="ANSWERED_INTERESTED">✅ Répondu — Intéressé (Avance)</option>
                    <option value="ANSWERED_CALLBACK">📅 Répondu — À rappeler</option>
                    <option value="ANSWERED_OBJECTION">🤔 Répondu — Hésitation / Objection</option>
                    <option value="CLOSED_WON">🏆 Accord de paiement confirmé !</option>
                    <option value="NO_ANSWER">📵 Pas de réponse / Messagerie</option>
                    <option value="UNREACHABLE">❌ Numéro injoignable</option>
                    <option value="CLOSED_LOST">🚫 Refus / Abandon</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Compte-rendu de l'appel *
                </label>
                <textarea
                  rows={3}
                  required
                  value={callSummary}
                  onChange={(e) => setCallSummary(e.target.value)}
                  placeholder="Résumé de l'appel avec le prospect..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Date & Heure du prochain rappel (Crée automatiquement une tâche dans votre To-Do List)
                </label>
                <input
                  type="datetime-local"
                  value={callNextCallback}
                  onChange={(e) => setCallNextCallback(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCallModalLead(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingCall}
                  className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold"
                >
                  <Check className="w-4 h-4" />
                  <span>{savingCall ? 'Enregistrement...' : "Enregistrer l'appel"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
