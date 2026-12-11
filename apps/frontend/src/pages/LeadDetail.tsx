import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Calendar,
  Users,
  RotateCw,
  UserCheck,
  Bot,
  MessageSquare,
  Lock,
  Edit2,
  Tag,
  Coins,
  BellRing,
  Save,
  Check,
  X,
  Send,
  PauseCircle,
  Ban,
  BadgeCheck,
  Award,
  PhoneCall,
  CheckSquare,
  CheckCircle2,
  Clock,
  Plus,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { getLeadDisplayName, isLidAccount } from '../lib/lead-utils';

export const LeadDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [updating, setUpdating] = useState(false);
  const [editingPhone, setEditingPhone] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);

  // Modale de conversion Prospect -> Client
  const [showConvertModal, setShowConvertModal] = useState(false);
  const [convertClosedAmount, setConvertClosedAmount] = useState('');
  const [convertPaymentRef, setConvertPaymentRef] = useState('');
  const [convertCloserId, setConvertCloserId] = useState('');
  const [convertingClient, setConvertingClient] = useState(false);

  // Modale de suivi d'appel & communication
  const [showCallModal, setShowCallModal] = useState(false);
  const [callChannel, setCallChannel] = useState('CALL_OUTBOUND');
  const [callOutcome, setCallOutcome] = useState('ANSWERED_INTERESTED');
  const [callSummary, setCallSummary] = useState('');
  const [callNextCallback, setCallNextCallback] = useState('');
  const [savingCall, setSavingCall] = useState(false);

  // Ajout rapide d'une tâche dans la To-Do List de ce prospect
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDueAt, setNewTaskDueAt] = useState('');
  const [addingTask, setAddingTask] = useState(false);

  // Critères de closing éditables
  const [editOffer, setEditOffer] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editParticipants, setEditParticipants] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editBudget, setEditBudget] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savedToast, setSavedToast] = useState(false);

  // Programmation de relance
  const [followUpMsg, setFollowUpMsg] = useState('');
  const [followUpWhen, setFollowUpWhen] = useState('');
  const [scheduling, setScheduling] = useState(false);

  const { data: lead, isLoading } = useQuery({
    queryKey: ['lead', id],
    queryFn: async () => {
      const res = await api.get(`/api/leads/${id}`);
      return res.data;
    },
  });

  const { data: closersList } = useQuery({
    queryKey: ['closers-list'],
    queryFn: async () => {
      const res = await api.get('/api/closers/list');
      return res.data as Array<{
        id: string;
        name: string;
        email: string;
        customCommissionRate: number | null;
      }>;
    },
  });

  const { data: closingConfig } = useQuery({
    queryKey: ['settings-closing'],
    queryFn: async () => {
      const res = await api.get('/api/settings/closing');
      return res.data as { defaultCommissionRate: number };
    },
  });

  const isLeadConverted = Boolean(
    lead?.isClient || lead?.leadStatus === 'Client converti' || lead?.conversationStage === 'CUSTOMER'
  );

  const openConvertModal = () => {
    if (!lead) return;
    const initAmt = lead.closedAmount ?? lead.estimatedAmount ?? '';
    setConvertClosedAmount(initAmt ? String(initAmt) : '');
    setConvertPaymentRef(lead.paymentReference || '');
    setConvertCloserId(lead.assignedAgentId || '');
    setShowConvertModal(true);
  };

  const handleConfirmConvert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setConvertingClient(true);
    try {
      const cleanAmt = convertClosedAmount ? parseInt(String(convertClosedAmount).replace(/\D/g, ''), 10) : 0;
      await api.post(`/api/leads/${id}/convert-client`, {
        closedAmount: isNaN(cleanAmt) ? 0 : cleanAmt,
        assignedAgentId: isAdmin ? convertCloserId || null : undefined,
        paymentReference: convertPaymentRef.trim() || null,
        closingNotes: editNotes.trim() || null,
      });
      setShowConvertModal(false);
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers'] });
      queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur lors de la conversion en client');
    } finally {
      setConvertingClient(false);
    }
  };

  const handleRevertProspect = async () => {
    if (!id || !window.confirm('Voulez-vous repasser ce client au statut Prospect ?')) return;
    try {
      await api.post(`/api/leads/${id}/revert-prospect`);
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur');
    }
  };

  const handleSaveCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setSavingCall(true);
    try {
      await api.post(`/api/leads/${id}/calls`, {
        channel: callChannel,
        outcome: callOutcome,
        summary: callSummary.trim() || 'Appel commercial effectué.',
        nextCallbackAt: callNextCallback || undefined,
      });
      setShowCallModal(false);
      setCallSummary('');
      setCallNextCallback('');
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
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

  const handleToggleChecklistStep = async (stepKey: string, done: boolean) => {
    if (!id) return;
    try {
      await api.patch(`/api/leads/${id}/checklist`, { stepKey, done });
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    } catch (err: any) {
      console.error(err);
    }
  };

  const handleAddQuickTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !newTaskTitle.trim()) return;
    setAddingTask(true);
    try {
      await api.post('/api/tasks', {
        leadId: id,
        title: newTaskTitle.trim(),
        dueAt: newTaskDueAt || undefined,
        priority: 'HIGH',
      });
      setNewTaskTitle('');
      setNewTaskDueAt('');
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['closer-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks-badge'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur ajout tâche');
    } finally {
      setAddingTask(false);
    }
  };

  const handleToggleTaskDone = async (task: any) => {
    try {
      await api.patch(`/api/tasks/${task.id}`, {
        status: task.status === 'DONE' ? 'TODO' : 'DONE',
      });
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['closer-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks-badge'] });
    } catch (err: any) {
      console.error(err);
    }
  };

  useEffect(() => {
    if (lead) {
      setEditOffer(lead.recommendedOffer || '');
      setEditPrice(lead.quotedPrice || '');
      setEditAmount(lead.estimatedAmount ? String(lead.estimatedAmount) : '');
      setEditParticipants(lead.participantsCount ? String(lead.participantsCount) : '');
      setEditDate(lead.preferredDate || '');
      setEditBudget(lead.budget || '');
      setEditNotes(lead.closingNotes || '');
      if (!followUpMsg) {
        const fn = lead.firstName && lead.firstName !== 'Prospect' ? ` ${lead.firstName}` : '';
        const offer = lead.recommendedOffer ? ` concernant *${lead.recommendedOffer}*` : ' concernant votre projet de séjour';
        setFollowUpMsg(
          `Bonjour${fn} 👋 Je reviens vers vous${offer}. Avez-vous des questions ou souhaitez-vous que nous bloquions vos dates ?`
        );
      }
    }
  }, [lead]);

  const handleUpdateField = async (data: any) => {
    if (!id) return;
    setUpdating(true);
    try {
      await api.patch(`/api/leads/${id}`, data);
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    } catch (e) {
      console.error(e);
    } finally {
      setUpdating(false);
    }
  };

  const handleSaveCriteria = async () => {
    await handleUpdateField({
      recommendedOffer: editOffer.trim() || null,
      quotedPrice: editPrice.trim() || null,
      estimatedAmount: editAmount ? parseInt(editAmount.replace(/\D/g, ''), 10) || null : null,
      participantsCount: editParticipants ? parseInt(editParticipants, 10) || null : null,
      preferredDate: editDate.trim() || null,
      budget: editBudget.trim() || null,
      closingNotes: editNotes.trim() || null,
    });
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  };

  const handleScheduleFollowUp = async () => {
    if (!id || !followUpMsg.trim()) return;
    setScheduling(true);
    try {
      await api.post(`/api/leads/${id}/followups`, {
        message: followUpMsg.trim(),
        scheduledAt: followUpWhen || undefined,
      });
      setFollowUpWhen('');
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['followups'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur programmation relance');
    } finally {
      setScheduling(false);
    }
  };

  const handleCancelFollowUp = async (fuId: string) => {
    try {
      await api.delete(`/api/followups/${fuId}`);
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
    } catch (e) {
      console.error(e);
    }
  };

  const handleResyncHubspot = async () => {
    if (!id) return;
    try {
      await api.post(`/api/leads/${id}/resync-hubspot`);
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
    } catch (e) {
      console.error(e);
    }
  };

  const handleSavePhone = async () => {
    if (!id) return;
    setSavingPhone(true);
    try {
      await api.patch(`/api/leads/${id}`, { realPhone: newPhone.trim() });
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      setEditingPhone(false);
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur lors de la mise à jour du numéro');
    } finally {
      setSavingPhone(false);
    }
  };

  if (isLoading) {
    return <div className="p-12 text-center text-slate-500 text-xs">Chargement du profil lead...</div>;
  }

  if (!lead) {
    return <div className="p-12 text-center text-slate-500 text-xs">Prospect introuvable</div>;
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-5">
      {/* Retour */}
      <Link
        to="/leads"
        className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-emerald-400 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Retour au répertoire des leads</span>
      </Link>

      {/* Header Fiche Lead */}
      <div className="glass-panel p-6 rounded-2xl border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-400 flex items-center justify-center font-extrabold text-white text-xl shadow-lg shadow-emerald-900/30">
            {getLeadDisplayName(lead).substring(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-extrabold text-white">{getLeadDisplayName(lead)}</h1>
              {lead.isB2B && (
                <span className="bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs font-bold px-2 py-0.5 rounded-full">
                  B2B
                </span>
              )}
              {lead.isVip && (
                <span className="bg-purple-500/20 text-purple-300 border border-purple-500/30 text-xs font-bold px-2 py-0.5 rounded-full">
                  VIP
                </span>
              )}
              {lead.optOut && (
                <span className="bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                  <Ban className="w-3 h-3" /> Désinscrit (STOP)
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1">
              {lead.realPhone ? (
                <span className="text-emerald-400 font-mono font-medium">{lead.realPhone}</span>
              ) : isLidAccount(lead) ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20 font-medium">
                  <Lock className="w-3 h-3" /> WhatsApp (Numéro masqué)
                </span>
              ) : (
                <span className="font-mono">{lead.phone}</span>
              )}
              {lead.email ? `• ${lead.email}` : ''}
              {lead.company ? `• ${lead.company}` : ''}
              {!editingPhone && (
                <button
                  onClick={() => {
                    setEditingPhone(true);
                    setNewPhone(lead.realPhone || '');
                  }}
                  className="text-emerald-400 hover:text-emerald-300 font-semibold underline text-[11px] ml-1 flex items-center gap-0.5"
                >
                  <Edit2 className="w-2.5 h-2.5" /> {lead.realPhone ? 'Modifier tél.' : 'Renseigner tél.'}
                </button>
              )}
            </div>

            {editingPhone && (
              <div className="flex items-center gap-2 mt-2">
                <input
                  type="text"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="+237 6XX XX XX XX"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-mono"
                  autoFocus
                />
                <button
                  onClick={handleSavePhone}
                  disabled={savingPhone || !newPhone.trim()}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs px-2.5 py-1 rounded-lg font-bold transition-all disabled:opacity-50"
                >
                  {savingPhone ? 'Sauvegarde...' : 'Sauvegarder'}
                </button>
                <button
                  onClick={() => setEditingPhone(false)}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs px-2 py-1 rounded-lg"
                >
                  Annuler
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => setShowCallModal(true)}
            className="flex items-center gap-2 bg-indigo-500 hover:bg-indigo-400 text-white font-extrabold px-4 py-2.5 rounded-xl text-xs transition-colors shadow-lg shadow-indigo-500/20"
          >
            <PhoneCall className="w-4 h-4" />
            <span>Enregistrer un appel ({lead.callsCount || lead.callLogs?.length || 0})</span>
          </button>
          {isLeadConverted ? (
            <button
              onClick={openConvertModal}
              className="flex items-center gap-2 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-extrabold px-4 py-2.5 rounded-xl text-xs transition-all"
            >
              <BadgeCheck className="w-4 h-4 text-emerald-400" />
              <span>
                Client Converti ({(lead.closedAmount ?? lead.estimatedAmount ?? 0).toLocaleString('fr-FR')} FCFA) — Modifier
              </span>
            </button>
          ) : (
            <button
              onClick={openConvertModal}
              className="flex items-center gap-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold px-4 py-2.5 rounded-xl text-xs transition-colors shadow-lg shadow-amber-500/20"
            >
              <BadgeCheck className="w-4 h-4" />
              <span>Convertir en Client & Valider Paiement</span>
            </button>
          )}
          <Link
            to={`/conversations?leadId=${lead.id}`}
            className="flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-4 py-2.5 rounded-xl text-xs transition-colors shadow-lg shadow-emerald-500/20"
          >
            <MessageSquare className="w-4 h-4" />
            <span>Accéder au chat live</span>
          </Link>
        </div>
      </div>

      {/* Bandeau Synthèse Closing : Offre • Prix • Participants • Date */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="glass-panel p-4 rounded-2xl border border-emerald-500/30">
          <div className="flex items-center gap-2 text-xs text-emerald-400 font-bold uppercase tracking-wider">
            <Tag className="w-4 h-4" />
            <span>Offre Sélectionnée</span>
          </div>
          <p className="text-sm font-extrabold text-white mt-1.5 line-clamp-2">
            {lead.recommendedOffer || 'Non encore définie'}
          </p>
          <p className="text-[11px] text-slate-400 mt-1 truncate">{lead.need || 'En cours de qualification'}</p>
        </div>

        <div className="glass-panel p-4 rounded-2xl border border-amber-500/30">
          <div className="flex items-center gap-2 text-xs text-amber-400 font-bold uppercase tracking-wider">
            <Coins className="w-4 h-4" />
            <span>Prix & Montant</span>
          </div>
          <p className="text-sm font-extrabold text-white mt-1.5">
            {lead.quotedPrice || lead.budget || 'À chiffrer'}
          </p>
          <p className="text-[11px] text-emerald-400 font-semibold mt-1">
            {lead.estimatedAmount
              ? `Total estimé : ${lead.estimatedAmount.toLocaleString('fr-FR')} FCFA`
              : lead.budget
              ? `Budget client : ${lead.budget}`
              : 'Montant total non estimé'}
          </p>
        </div>

        <div className="glass-panel p-4 rounded-2xl border border-slate-800">
          <div className="flex items-center gap-2 text-xs text-slate-300 font-bold uppercase tracking-wider">
            <Users className="w-4 h-4 text-emerald-400" />
            <span>Participants</span>
          </div>
          <p className="text-xl font-black text-white mt-1.5">
            {lead.participantsCount ? `${lead.participantsCount} pers.` : 'Non précisé'}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Profil : {lead.customerType || 'Inconnu'}</p>
        </div>

        <div className="glass-panel p-4 rounded-2xl border border-slate-800">
          <div className="flex items-center gap-2 text-xs text-slate-300 font-bold uppercase tracking-wider">
            <Calendar className="w-4 h-4 text-amber-400" />
            <span>Date Choisie</span>
          </div>
          <p className="text-base font-extrabold text-amber-200 mt-1.5">
            {lead.preferredDate || 'Non renseignée'}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            Intention : <strong className="text-slate-200">{lead.purchaseIntent || 'information'}</strong>
          </p>
        </div>
      </div>

      {/* Checklist Guidée de Closing en 6 étapes vers la Vente */}
      {Array.isArray(lead.checklist) && lead.checklist.length > 0 && (
        <div className="glass-panel p-5 sm:p-6 rounded-2xl border border-emerald-500/30 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
                <CheckSquare className="w-4 h-4 text-emerald-400" />
                <span>Parcours Closer : To-Do List de Prospection vers la Vente</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Cochez chaque étape clé au fur et à mesure de vos appels et échanges avec le prospect jusqu'au paiement.
              </p>
            </div>
            {(() => {
              const doneCount = lead.checklist.filter((s: any) => s.done).length;
              const pct = Math.round((doneCount / lead.checklist.length) * 100);
              return (
                <div className="flex items-center gap-3">
                  <div className="w-32 h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-xs font-extrabold text-emerald-400">
                    {doneCount}/{lead.checklist.length} ({pct}%)
                  </span>
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {lead.checklist.map((step: any) => (
              <div
                key={step.key}
                onClick={() => handleToggleChecklistStep(step.key, !step.done)}
                className={`p-3 rounded-xl border cursor-pointer transition-all flex items-start gap-2.5 ${
                  step.done
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-100'
                    : 'bg-slate-900/70 border-slate-800 hover:border-slate-700 text-slate-300'
                }`}
              >
                <div
                  className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                    step.done ? 'bg-emerald-500 border-emerald-500 text-slate-950' : 'border-slate-600'
                  }`}
                >
                  {step.done && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                </div>
                <div>
                  <p className={`font-bold ${step.done ? 'text-emerald-300' : 'text-white'}`}>{step.label}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{step.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Grille principale : Qualification IA, Relances & Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Colonne gauche */}
        <div className="lg:col-span-2 space-y-6">
          {/* Édition des critères de closing */}
          <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                Fiche de Closing (Offre, Tarif, Participants, Date & Notes)
              </h2>
              {savedToast && (
                <span className="text-xs text-emerald-400 font-bold flex items-center gap-1">
                  <Check className="w-4 h-4" /> Modifications enregistrées
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="text-[11px] text-slate-400 block mb-1">Offre sélectionnée / recommandée</label>
                <input
                  type="text"
                  value={editOffer}
                  onChange={(e) => setEditOffer(e.target.value)}
                  placeholder="Ex: Escapade Balnéaire Kribi & Chutes de la Lobé"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Prix communiqué au client</label>
                <input
                  type="text"
                  value={editPrice}
                  onChange={(e) => setEditPrice(e.target.value)}
                  placeholder="Ex: 75 000 FCFA / personne"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Montant total estimé (FCFA)</label>
                <input
                  type="number"
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  placeholder="Ex: 300000"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Nombre de participants</label>
                <input
                  type="number"
                  value={editParticipants}
                  onChange={(e) => setEditParticipants(e.target.value)}
                  placeholder="Ex: 4"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Date choisie / souhaitée</label>
                <input
                  type="text"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  placeholder="Ex: 15-17 décembre 2026"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11px] text-slate-400 block mb-1">Budget déclaré par le prospect</label>
                <input
                  type="text"
                  value={editBudget}
                  onChange={(e) => setEditBudget(e.target.value)}
                  placeholder="Ex: 500 000 FCFA"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11px] text-slate-400 block mb-1">Notes internes de closing</label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Compte-rendu d'appel, préférences d'hébergement, échéance de paiement..."
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                onClick={handleSaveCriteria}
                disabled={updating}
                className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-4 py-2 rounded-xl text-xs transition-colors"
              >
                <Save className="w-4 h-4" />
                <span>{updating ? 'Sauvegarde...' : 'Enregistrer la fiche closing'}</span>
              </button>
            </div>
          </div>

          {/* Journal du Suivi d'Appels & Communications + Tâches To-Do du Prospect */}
          <div className="glass-panel p-6 rounded-2xl border border-indigo-500/30 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
                  <PhoneCall className="w-4 h-4 text-indigo-400" />
                  <span>
                    Suivi d'Appels & Journal de Communication ({lead.callLogs?.length || 0} appel(s))
                  </span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Comptes-rendus des appels téléphoniques et rappels programmés par le closer.
                </p>
              </div>
              <button
                onClick={() => setShowCallModal(true)}
                className="flex items-center gap-1.5 bg-indigo-500 hover:bg-indigo-400 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow-lg shadow-indigo-500/20"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>+ Enregistrer un appel</span>
              </button>
            </div>

            {/* Rappels / Tâches To-Do liés à ce prospect */}
            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>Rappels & Tâches To-Do sur ce prospect</span>
                </span>
              </div>

              {lead.closerTasks?.length > 0 && (
                <div className="space-y-1.5">
                  {lead.closerTasks.map((t: any) => {
                    const isDone = t.status === 'DONE';
                    return (
                      <div
                        key={t.id}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-950/80 border border-slate-800"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <button
                            onClick={() => handleToggleTaskDone(t)}
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              isDone ? 'bg-emerald-500 border-emerald-500 text-slate-950' : 'border-slate-600'
                            }`}
                          >
                            {isDone && <Check className="w-3 h-3" />}
                          </button>
                          <span className={`truncate ${isDone ? 'line-through text-slate-500' : 'text-white font-semibold'}`}>
                            {t.title}
                          </span>
                        </div>
                        <span className="text-[10px] text-amber-300 shrink-0 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(t.dueAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              <form onSubmit={handleAddQuickTask} className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-1">
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="Ajouter un rappel ou une tâche sur ce prospect..."
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="datetime-local"
                  value={newTaskDueAt}
                  onChange={(e) => setNewTaskDueAt(e.target.value)}
                  className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={addingTask || !newTaskTitle.trim()}
                  className="flex items-center gap-1 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold px-3 py-1.5 rounded-lg text-xs shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Ajouter</span>
                </button>
              </form>
            </div>

            {/* Liste chronologique des appels passés */}
            {!lead.callLogs?.length ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                Aucun appel enregistré pour le moment. Cliquez sur « + Enregistrer un appel » après avoir contacté le prospect.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {lead.callLogs.map((call: any) => (
                  <div
                    key={call.id}
                    className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-bold text-[11px]">
                          {call.outcome}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {call.closer?.name ? `par ${call.closer.name}` : ''}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-400">
                        {new Date(call.createdAt).toLocaleString('fr-FR')}
                      </span>
                    </div>
                    <p className="text-slate-200 whitespace-pre-wrap">{call.summary}</p>
                    {call.nextCallbackAt && (
                      <div className="text-[11px] text-amber-300 font-semibold flex items-center gap-1 pt-0.5">
                        <Clock className="w-3 h-3" />
                        <span>Prochain rappel programmé : {new Date(call.nextCallbackAt).toLocaleString('fr-FR')}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Historique des messages de la conversation */}
          <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">
              Historique de la conversation WhatsApp ({lead.messages?.length || 0})
            </h2>
            <div className="space-y-3 max-h-96 overflow-y-auto pr-2">
              {lead.messages?.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">Aucun message échangé.</p>
              ) : (
                lead.messages?.map((m: any) => (
                  <div
                    key={m.id}
                    className={`p-3 rounded-xl text-xs ${
                      m.direction === 'inbound'
                        ? 'bg-slate-900 border border-slate-800 text-slate-200'
                        : m.messageType === 'followup'
                        ? 'bg-amber-950/30 border border-amber-700/40 text-amber-100'
                        : 'bg-emerald-950/40 border border-emerald-800/40 text-emerald-100'
                    }`}
                  >
                    <div className="flex justify-between items-center text-[10px] text-slate-400 mb-1">
                      <span className="font-bold">
                        {m.direction === 'inbound'
                          ? 'Prospect'
                          : m.messageType === 'followup'
                          ? '🔔 Relance WhatsApp'
                          : m.sentByAgentId
                          ? 'Conseiller Humain'
                          : 'Agent IA'}
                      </span>
                      <span>{new Date(m.createdAt).toLocaleString('fr-FR')}</span>
                    </div>
                    <p className="whitespace-pre-wrap">{m.content}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Colonne droite : Relances, Actions de gestion & HubSpot */}
        <div className="space-y-6">
          {/* Module de Relance Prospect */}
          <div className="glass-panel p-6 rounded-2xl border border-amber-500/30 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                <BellRing className="w-4 h-4" />
                <span>Relance Client</span>
              </h3>
              <button
                onClick={() => handleUpdateField({ followUpPaused: !lead.followUpPaused })}
                className="text-[11px] text-slate-300 hover:text-white flex items-center gap-1 bg-slate-800 px-2 py-1 rounded-lg border border-slate-700"
              >
                <PauseCircle className="w-3 h-3" />
                <span>{lead.followUpPaused ? 'Auto en pause' : 'Auto actif'}</span>
              </button>
            </div>

            {lead.nextFollowUpAt && !lead.optOut && (
              <div className="text-[11px] bg-amber-500/10 border border-amber-500/30 text-amber-200 p-2.5 rounded-xl">
                Prochaine relance ({lead.nextFollowUpType === 'manual' ? 'programmée' : 'automatique'}) :{' '}
                <strong>{new Date(lead.nextFollowUpAt).toLocaleString('fr-FR')}</strong>
              </div>
            )}

            <div className="space-y-2.5 text-xs">
              <textarea
                rows={3}
                value={followUpMsg}
                onChange={(e) => setFollowUpMsg(e.target.value)}
                disabled={lead.optOut}
                placeholder="Message de relance WhatsApp..."
                className="w-full bg-slate-900 border border-slate-700/80 rounded-xl p-2.5 text-white focus:border-emerald-500 focus:outline-none"
              />
              <input
                type="datetime-local"
                value={followUpWhen}
                onChange={(e) => setFollowUpWhen(e.target.value)}
                disabled={lead.optOut}
                className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-2.5 py-1.5 text-white focus:border-emerald-500 focus:outline-none"
              />
              <button
                onClick={handleScheduleFollowUp}
                disabled={scheduling || lead.optOut || !followUpMsg.trim()}
                className="w-full flex items-center justify-center gap-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold py-2 rounded-xl transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{scheduling ? 'Programmation...' : followUpWhen ? 'Programmer la relance' : 'Relancer maintenant'}</span>
              </button>
            </div>

            {lead.followUps?.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-slate-800">
                <span className="text-[10px] font-bold uppercase text-slate-400">Historique des relances</span>
                {lead.followUps.slice(0, 5).map((fu: any) => (
                  <div
                    key={fu.id}
                    className="flex items-center justify-between text-[11px] bg-slate-900/70 px-2.5 py-1.5 rounded-lg border border-slate-800"
                  >
                    <div className="truncate pr-2">
                      <span
                        className={`font-bold mr-1.5 ${
                          fu.status === 'sent'
                            ? 'text-emerald-400'
                            : fu.status === 'pending'
                            ? 'text-amber-300'
                            : 'text-slate-500'
                        }`}
                      >
                        [{fu.status}]
                      </span>
                      <span className="text-slate-400">
                        {new Date(fu.sentAt || fu.scheduledAt).toLocaleString('fr-FR', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </span>
                    </div>
                    {fu.status === 'pending' && (
                      <button
                        onClick={() => handleCancelFollowUp(fu.id)}
                        className="text-rose-400 hover:text-rose-300 p-0.5"
                        title="Annuler cette relance"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Actions rapides Conseiller */}
          <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
            <h3 className="text-xs font-bold text-white uppercase tracking-wider">Actions de gestion & Closing</h3>

            {isLeadConverted && (
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-bold text-emerald-300">
                  <span className="flex items-center gap-1">
                    <BadgeCheck className="w-4 h-4" /> Vente validée (Client)
                  </span>
                  <button
                    onClick={handleRevertProspect}
                    className="text-[10px] text-rose-300 hover:underline font-semibold"
                  >
                    Repasser en prospect
                  </button>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Montant encaissé :</span>
                  <strong className="text-white">
                    {(lead.closedAmount ?? lead.estimatedAmount ?? 0).toLocaleString('fr-FR')} FCFA
                  </strong>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Commission closer ({lead.commissionRate ?? closingConfig?.defaultCommissionRate ?? 5}%) :</span>
                  <strong className="text-purple-300">
                    {(lead.commissionAmount ?? 0).toLocaleString('fr-FR')} FCFA
                  </strong>
                </div>
              </div>
            )}

            {isAdmin && (
              <div>
                <label className="text-xs text-slate-400 block mb-1">Closer attribué à ce prospect</label>
                <select
                  value={lead.assignedAgentId || ''}
                  onChange={(e) => handleUpdateField({ assignedAgentId: e.target.value || null })}
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="">— Non attribué —</option>
                  {closersList?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.email})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="text-xs text-slate-400 block mb-1">Score : {lead.qualificationScore}/100 — Statut</label>
              <select
                value={lead.leadStatus || ''}
                onChange={(e) => handleUpdateField({ leadStatus: e.target.value })}
                className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="Prospect froid">Prospect froid</option>
                <option value="Prospect tiede">Prospect tiède</option>
                <option value="Prospect qualifie">Prospect qualifié</option>
                <option value="Opportunite chaude">Opportunité chaude</option>
                <option value="Client converti">✓ Client converti</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1">Prochaine étape de vente</label>
              <select
                value={lead.nextStep || ''}
                onChange={(e) => handleUpdateField({ nextStep: e.target.value })}
                className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="Nurturing">Nurturing</option>
                <option value="Continuer qualification">Continuer qualification</option>
                <option value="Landing Page">Landing Page</option>
                <option value="Paiement">Paiement</option>
                <option value="Conseiller humain">Conseiller humain</option>
              </select>
            </div>

            <div className="pt-2 border-t border-slate-800">
              <button
                onClick={() => handleUpdateField({ aiDisabled: !lead.aiDisabled })}
                className={`w-full py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 border transition-all ${
                  lead.aiDisabled
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/30 hover:bg-amber-500/30'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/30'
                }`}
              >
                {lead.aiDisabled ? (
                  <>
                    <UserCheck className="w-4 h-4" />
                    <span>Mode Humain actif (IA suspendue)</span>
                  </>
                ) : (
                  <>
                    <Bot className="w-4 h-4" />
                    <span>IA active (Prendre la main)</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Fiche HubSpot CRM */}
          <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-white uppercase tracking-wider">Synchronisation HubSpot</h3>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  lead.hubspotSyncStatus === 'synced'
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : lead.hubspotSyncStatus === 'failed'
                    ? 'bg-rose-500/20 text-rose-400'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {lead.hubspotSyncStatus}
              </span>
            </div>

            <div className="text-xs space-y-2 text-slate-300">
              <div>
                <span className="text-[10px] text-slate-400 block">HubSpot Contact ID</span>
                <span className="font-mono text-slate-200">{lead.hubspotContactId || 'Non synchronisé'}</span>
              </div>
              {lead.hubspotDealId && (
                <div>
                  <span className="text-[10px] text-slate-400 block">HubSpot Deal ID</span>
                  <span className="font-mono text-slate-200">{lead.hubspotDealId}</span>
                </div>
              )}
            </div>

            <button
              onClick={handleResyncHubspot}
              className="w-full flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold py-2.5 rounded-xl border border-slate-700 transition-colors"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Forcer la synchronisation CRM</span>
            </button>
          </div>
        </div>
      </div>

      {/* Modale de Conversion Prospect -> Client */}
      {showConvertModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111b21] border border-emerald-500/40 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400">
                  Validation de Vente & Commission
                </span>
                <h3 className="text-base font-extrabold text-white flex items-center gap-2 mt-0.5">
                  <BadgeCheck className="w-5 h-5 text-emerald-400" />
                  <span>Convertir {getLeadDisplayName(lead)} en Client</span>
                </h3>
              </div>
              <button onClick={() => setShowConvertModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmConvert} className="space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 grid grid-cols-2 gap-3">
                <div>
                  <span className="text-[10px] text-slate-400 block">Offre sélectionnée</span>
                  <strong className="text-emerald-300">{lead.recommendedOffer || 'Séjour ICT'}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">Montant estimé initial</span>
                  <strong className="text-amber-300">
                    {lead.estimatedAmount
                      ? `${lead.estimatedAmount.toLocaleString('fr-FR')} FCFA`
                      : lead.quotedPrice || lead.budget || 'Non chiffré'}
                  </strong>
                </div>
              </div>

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
              </div>

              {(() => {
                const parsedAmt = parseInt(String(convertClosedAmount || '0').replace(/\D/g, ''), 10) || 0;
                const closerObj = closersList?.find((c) => c.id === convertCloserId);
                const rate = closerObj?.customCommissionRate ?? closingConfig?.defaultCommissionRate ?? 5;
                const comm = Math.round(parsedAmt * (rate / 100));
                return (
                  <div className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-bold text-purple-300 block">
                        Commission Closer calculée automatiquement ({rate}%)
                      </span>
                      <span className="text-[10px] text-slate-400">Ajoutée au cumul des commissions acquises</span>
                    </div>
                    <span className="text-base font-black text-purple-200">
                      {comm.toLocaleString('fr-FR')} FCFA
                    </span>
                  </div>
                );
              })()}

              {isAdmin && (
                <div>
                  <label className="text-xs text-slate-300 font-semibold block mb-1">Closer responsable</label>
                  <select
                    value={convertCloserId}
                    onChange={(e) => setConvertCloserId(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">— Aucun closer spécifique —</option>
                    {closersList?.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.email})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="text-xs text-slate-300 font-semibold block mb-1">
                  Mode / Référence de paiement
                </label>
                <input
                  type="text"
                  value={convertPaymentRef}
                  onChange={(e) => setConvertPaymentRef(e.target.value)}
                  placeholder="Ex: Mobile Money / Virement / Espèces"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowConvertModal(false)}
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
                  <span>{convertingClient ? 'Validation...' : 'Valider le paiement & Convertir en Client'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modale d'enregistrement d'appel & Suivi de Communication */}
      {showCallModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111b21] border border-indigo-500/40 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-400">
                  Suivi par Appel & Communication Closer
                </span>
                <h3 className="text-base font-extrabold text-white flex items-center gap-2 mt-0.5">
                  <PhoneCall className="w-5 h-5 text-indigo-400" />
                  <span>Enregistrer un appel — {getLeadDisplayName(lead)}</span>
                </h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  Tél : {lead.realPhone || lead.phone}
                </p>
              </div>
              <button onClick={() => setShowCallModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCall} className="space-y-4 text-xs">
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
                    <option value="NOTE">📝 Note de communication</option>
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
                    <option value="ANSWERED_CALLBACK">📅 Répondu — Demande à être rappelé</option>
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
                  placeholder="Résumé de l'échange, objections éventuelles, accord tarifaire..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Date & Heure du prochain rappel (Crée automatiquement une tâche To-Do avec notification)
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
                  onClick={() => setShowCallModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingCall}
                  className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{savingCall ? 'Enregistrement...' : "Enregistrer l'appel & le rappel"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
