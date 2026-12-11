import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  CheckSquare,
  PhoneCall,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Calendar,
  MessageSquare,
  ChevronRight,
  Trash2,
  X,
  Flame,
  Tag,
  Coins,
  UserCheck,
  RotateCcw,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { getLeadDisplayName } from '../lib/lead-utils';

export const Tasks: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { user, isAdmin } = useAuth();

  const [filter, setFilter] = useState<'today' | 'overdue' | 'upcoming' | 'done' | 'all'>('today');
  const [closerFilter, setCloserFilter] = useState<string>('');

  // Modale d'enregistrement rapide d'un appel depuis la To-Do List
  const [callModalTask, setCallModalTask] = useState<any | null>(null);
  const [callChannel, setCallChannel] = useState('CALL_OUTBOUND');
  const [callOutcome, setCallOutcome] = useState('ANSWERED_INTERESTED');
  const [callSummary, setCallSummary] = useState('');
  const [callNextCallback, setCallNextCallback] = useState('');
  const [savingCall, setSavingCall] = useState(false);

  // Modale d'ajout manuel d'une tâche
  const [showNewTaskModal, setShowNewTaskModal] = useState(false);
  const [newTaskLeadId, setNewTaskLeadId] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState('HIGH');
  const [newTaskDueAt, setNewTaskDueAt] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);

  const { data: tasksData, isLoading } = useQuery({
    queryKey: ['closer-tasks', { filter, closerFilter: isAdmin ? closerFilter : user?.id }],
    queryFn: async () => {
      const res = await api.get('/api/tasks', {
        params: {
          filter,
          closerId: isAdmin && closerFilter ? closerFilter : undefined,
        },
      });
      return res.data;
    },
    refetchInterval: 15000,
  });

  const { data: closersList } = useQuery({
    queryKey: ['closers-list'],
    queryFn: async () => (await api.get('/api/closers/list')).data,
    enabled: isAdmin,
  });

  const { data: myLeads } = useQuery({
    queryKey: ['leads-for-task-modal'],
    queryFn: async () => {
      const res = await api.get('/api/leads', { params: { limit: 100 } });
      return res.data?.data || [];
    },
    enabled: showNewTaskModal,
  });

  const handleToggleDone = async (task: any) => {
    const nextStatus = task.status === 'DONE' ? 'TODO' : 'DONE';
    try {
      await api.patch(`/api/tasks/${task.id}`, { status: nextStatus });
      queryClient.invalidateQueries({ queryKey: ['closer-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks-badge'] });
      queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur mise à jour tâche');
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!window.confirm('Supprimer cette tâche ?')) return;
    try {
      await api.delete(`/api/tasks/${taskId}`);
      queryClient.invalidateQueries({ queryKey: ['closer-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks-badge'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur suppression');
    }
  };

  const openCallModalFromTask = (task: any) => {
    setCallModalTask(task);
    setCallChannel('CALL_OUTBOUND');
    setCallOutcome('ANSWERED_INTERESTED');
    setCallSummary('');
    setCallNextCallback('');
  };

  const handleSaveCallFromTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!callModalTask?.leadId) return;
    setSavingCall(true);
    try {
      await api.post(`/api/leads/${callModalTask.leadId}/calls`, {
        channel: callChannel,
        outcome: callOutcome,
        summary: callSummary.trim() || 'Appel effectué depuis la To-Do List.',
        nextCallbackAt: callNextCallback || undefined,
      });
      // Marquer la tâche courante comme terminée
      await api.patch(`/api/tasks/${callModalTask.id}`, { status: 'DONE' }).catch(() => undefined);
      setCallModalTask(null);
      queryClient.invalidateQueries({ queryKey: ['closer-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks-badge'] });
      queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    } catch (err: any) {
      alert(err.response?.data?.error || "Erreur lors de l'enregistrement de l'appel");
    } finally {
      setSavingCall(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskLeadId || !newTaskTitle.trim()) return;
    setCreatingTask(true);
    try {
      await api.post('/api/tasks', {
        leadId: newTaskLeadId,
        title: newTaskTitle.trim(),
        description: newTaskDesc.trim() || null,
        priority: newTaskPriority,
        dueAt: newTaskDueAt || undefined,
      });
      setShowNewTaskModal(false);
      setNewTaskTitle('');
      setNewTaskDesc('');
      setNewTaskDueAt('');
      queryClient.invalidateQueries({ queryKey: ['closer-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks-badge'] });
      queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur création tâche');
    } finally {
      setCreatingTask(false);
    }
  };

  const counts = tasksData?.counts || {
    totalTodo: 0,
    overdue: 0,
    today: 0,
    urgentTodayAndOverdue: 0,
    upcoming: 0,
    done: 0,
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* En-tête */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <CheckSquare className="w-6 h-6 text-emerald-400" />
            <span>{isAdmin ? 'To-Do List & Rappels d’Appels des Closers' : 'Ma To-Do List & Rappels d’Appels'}</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Feuille de route quotidienne pour appeler vos prospects au bon moment, suivre vos rappels et conclure vos ventes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && closersList?.length > 0 && (
            <select
              value={closerFilter}
              onChange={(e) => setCloserFilter(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-bold text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="">Tous les Closers</option>
              {closersList.map((c: any) => (
                <option key={c.id} value={c.id}>
                  Closer : {c.name}
                </option>
              ))}
            </select>
          )}

          <button
            onClick={() => setShowNewTaskModal(true)}
            className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold px-4 py-2.5 rounded-xl text-xs shadow-lg shadow-emerald-500/20 transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Programmer un rappel / une tâche</span>
          </button>
        </div>
      </div>

      {/* Cartes compteurs To-Do */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          onClick={() => setFilter('overdue')}
          className={`glass-card rounded-2xl p-4 border cursor-pointer transition-all ${
            counts.overdue > 0 ? 'border-rose-500/50 bg-rose-500/5' : 'border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-rose-400">En retard (Urgent)</span>
            <AlertTriangle className="w-4 h-4 text-rose-400" />
          </div>
          <p className="text-3xl font-black text-white mt-1.5">{counts.overdue}</p>
          <span className="text-[11px] text-slate-400">Rappels d'appels dépassés</span>
        </div>

        <div
          onClick={() => setFilter('today')}
          className="glass-card rounded-2xl p-4 border border-amber-500/30 cursor-pointer hover:border-amber-500/50 transition-all"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-amber-300">À faire aujourd'hui</span>
            <PhoneCall className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-3xl font-black text-white mt-1.5">{counts.urgentTodayAndOverdue}</p>
          <span className="text-[11px] text-slate-400">Priorités de la journée</span>
        </div>

        <div
          onClick={() => setFilter('upcoming')}
          className="glass-card rounded-2xl p-4 border border-indigo-500/30 cursor-pointer hover:border-indigo-500/50 transition-all"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-indigo-300">Rappels à venir</span>
            <Calendar className="w-4 h-4 text-indigo-400" />
          </div>
          <p className="text-3xl font-black text-white mt-1.5">{counts.upcoming}</p>
          <span className="text-[11px] text-slate-400">Programmés pour les prochains jours</span>
        </div>

        <div
          onClick={() => setFilter('done')}
          className="glass-card rounded-2xl p-4 border border-emerald-500/30 cursor-pointer hover:border-emerald-500/50 transition-all"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-emerald-400">Tâches accomplies</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-3xl font-black text-white mt-1.5">{counts.done}</p>
          <span className="text-[11px] text-slate-400">Appels et actions réalisés</span>
        </div>
      </div>

      {/* Onglets de filtre */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3 text-xs font-bold">
        {[
          { key: 'today', label: `À faire aujourd'hui (${counts.urgentTodayAndOverdue})` },
          { key: 'overdue', label: `🔥 En retard (${counts.overdue})` },
          { key: 'upcoming', label: `⏳ À venir (${counts.upcoming})` },
          { key: 'done', label: `✅ Terminées (${counts.done})` },
          { key: 'all', label: 'Toutes les tâches' },
        ].map((t) => (
          <button
            key={t.key}
            onClick={() => setFilter(t.key as any)}
            className={`px-3.5 py-2 rounded-xl transition-all ${
              filter === t.key
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-400 hover:text-white bg-slate-900/60'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Liste des tâches */}
      <div className="space-y-3">
        {isLoading ? (
          <div className="glass-panel p-12 rounded-2xl border border-slate-800 text-center text-xs text-slate-500">
            Chargement de votre To-Do List...
          </div>
        ) : !tasksData?.tasks?.length ? (
          <div className="glass-panel p-12 rounded-2xl border border-slate-800 text-center space-y-2">
            <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto opacity-80" />
            <p className="text-sm font-bold text-white">Aucune tâche dans cette vue !</p>
            <p className="text-xs text-slate-400">
              Toutes vos actions prioritaires sont à jour. Vous pouvez enregistrer un appel ou programmer un rappel sur n'importe quel prospect.
            </p>
          </div>
        ) : (
          tasksData.tasks.map((task: any) => {
            const isOverdue = task.status === 'TODO' && new Date(task.dueAt) < new Date();
            const isDone = task.status === 'DONE';
            const lead = task.lead;
            return (
              <div
                key={task.id}
                className={`glass-panel p-4 sm:p-5 rounded-2xl border transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                  isDone
                    ? 'border-slate-800/60 opacity-70'
                    : isOverdue
                    ? 'border-rose-500/40 bg-rose-500/5'
                    : 'border-slate-800 hover:border-emerald-500/40'
                }`}
              >
                <div className="flex items-start gap-3.5">
                  <button
                    onClick={() => handleToggleDone(task)}
                    title={isDone ? 'Remettre à faire' : 'Marquer cette tâche comme terminée'}
                    className={`mt-0.5 w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-all ${
                      isDone
                        ? 'bg-emerald-500 border-emerald-500 text-slate-950'
                        : 'border-slate-600 hover:border-emerald-400 text-transparent hover:text-emerald-400'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </button>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-sm font-extrabold ${
                          isDone ? 'line-through text-slate-400' : 'text-white'
                        }`}
                      >
                        {task.title}
                      </span>

                      {task.priority === 'HIGH' && !isDone && (
                        <span className="text-[10px] bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                          <Flame className="w-3 h-3" /> Prioritaire
                        </span>
                      )}

                      {isOverdue && (
                        <span className="text-[10px] bg-rose-500 text-white font-extrabold px-2 py-0.5 rounded-full">
                          EN RETARD
                        </span>
                      )}
                    </div>

                    {task.description && (
                      <p className="text-xs text-slate-300">{task.description}</p>
                    )}

                    {/* Infos prospect lié */}
                    {lead && (
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 pt-1">
                        <Link
                          to={`/leads/${lead.id}`}
                          className="font-bold text-emerald-400 hover:underline flex items-center gap-1"
                        >
                          <span>Prospect : {getLeadDisplayName(lead)}</span>
                        </Link>
                        <span className="font-mono text-slate-300">{lead.realPhone || lead.phone}</span>
                        {lead.recommendedOffer && (
                          <span className="inline-flex items-center gap-1 text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded-md">
                            <Tag className="w-3 h-3" /> {lead.recommendedOffer}
                          </span>
                        )}
                        {lead.estimatedAmount && (
                          <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                            <Coins className="w-3 h-3" /> {lead.estimatedAmount.toLocaleString('fr-FR')} FCFA
                          </span>
                        )}
                        <span className="text-slate-400">
                          Appels passés : <strong className="text-white">{lead.callsCount || 0}</strong>
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-amber-400" />
                        <span>
                          Échéance :{' '}
                          <strong className={isOverdue ? 'text-rose-400' : 'text-slate-200'}>
                            {new Date(task.dueAt).toLocaleString('fr-FR', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </strong>
                        </span>
                      </span>
                      {isAdmin && task.closer && (
                        <span className="inline-flex items-center gap-1 text-indigo-300">
                          <UserCheck className="w-3.5 h-3.5" /> Closer : {task.closer.name}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Boutons d'action directe pour le closer */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!isDone && lead && (
                    <button
                      onClick={() => openCallModalFromTask(task)}
                      className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold px-3.5 py-2 rounded-xl text-xs shadow-lg shadow-emerald-500/20 transition-all"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>Appeler & Noter le suivi</span>
                    </button>
                  )}

                  <button
                    onClick={() => handleToggleDone(task)}
                    className={`flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold border transition-all ${
                      isDone
                        ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                    }`}
                  >
                    {isDone ? (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Réouvrir</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Fait</span>
                      </>
                    )}
                  </button>

                  {lead && (
                    <>
                      <button
                        onClick={() => navigate(`/conversations?leadId=${lead.id}`)}
                        title="Ouvrir la conversation WhatsApp"
                        className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                      <Link
                        to={`/leads/${lead.id}`}
                        className="flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-xs border border-slate-700"
                      >
                        <span>Fiche</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </Link>
                    </>
                  )}

                  <button
                    onClick={() => handleDeleteTask(task.id)}
                    className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 border border-rose-500/20"
                    title="Supprimer cette tâche"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Modale d'enregistrement d'appel depuis la To-Do List */}
      {callModalTask && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111b21] border border-emerald-500/40 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400">
                  Suivi Téléphonique Closer
                </span>
                <h3 className="text-base font-extrabold text-white flex items-center gap-2 mt-0.5">
                  <PhoneCall className="w-5 h-5 text-emerald-400" />
                  <span>Compte-rendu d'appel — {getLeadDisplayName(callModalTask.lead)}</span>
                </h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  Tél : {callModalTask.lead?.realPhone || callModalTask.lead?.phone}
                </p>
              </div>
              <button onClick={() => setCallModalTask(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCallFromTask} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Canal de communication</label>
                  <select
                    value={callChannel}
                    onChange={(e) => setCallChannel(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  >
                    <option value="CALL_OUTBOUND">📞 Appel téléphonique sortant</option>
                    <option value="WHATSAPP_CALL">🟢 Appel WhatsApp</option>
                    <option value="CALL_INBOUND">📲 Appel entrant du client</option>
                    <option value="MEETING">🤝 Rendez-vous / Visio</option>
                    <option value="NOTE">📝 Note de suivi commercial</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Résultat de l'appel *</label>
                  <select
                    value={callOutcome}
                    onChange={(e) => setCallOutcome(e.target.value)}
                    className="w-full bg-slate-950 border border-emerald-500/50 rounded-xl px-3 py-2 text-white font-bold"
                  >
                    <option value="ANSWERED_INTERESTED">✅ Répondu — Intéressé (Avance)</option>
                    <option value="ANSWERED_CALLBACK">📅 Répondu — Demande à être rappelé</option>
                    <option value="ANSWERED_OBJECTION">🤔 Répondu — Hésitation / Objection</option>
                    <option value="CLOSED_WON">🏆 Accord de paiement confirmé !</option>
                    <option value="NO_ANSWER">📵 Pas de réponse / Messagerie</option>
                    <option value="UNREACHABLE">❌ Numéro injoignable</option>
                    <option value="CLOSED_LOST">🚫 Refus / Abandon du projet</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Compte-rendu de l'échange avec le prospect *
                </label>
                <textarea
                  rows={3}
                  required
                  value={callSummary}
                  onChange={(e) => setCallSummary(e.target.value)}
                  placeholder="Ex: Le client confirme pour 4 personnes sur l'Île Eding le 20 décembre. Il effectue le dépôt Orange Money demain matin..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Programmer automatiquement le prochain rappel (To-Do List)
                </label>
                <input
                  type="datetime-local"
                  value={callNextCallback}
                  onChange={(e) => setCallNextCallback(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Si vous renseignez une date (ou si l'appel est sans réponse), une nouvelle tâche de rappel sera créée et vous serez notifié à l'échéance.
                </p>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCallModalTask(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingCall}
                  className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold shadow-lg shadow-emerald-500/20"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{savingCall ? 'Enregistrement...' : "Valider l'appel & Terminer la tâche"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modale d'ajout d'une nouvelle tâche */}
      {showNewTaskModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111b21] border border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <Plus className="w-5 h-5 text-emerald-400" />
                <span>Programmer une tâche / un rappel d'appel</span>
              </h3>
              <button onClick={() => setShowNewTaskModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">Prospect concerné *</label>
                <select
                  required
                  value={newTaskLeadId}
                  onChange={(e) => setNewTaskLeadId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                >
                  <option value="">Sélectionner un prospect...</option>
                  {myLeads?.map((l: any) => (
                    <option key={l.id} value={l.id}>
                      {getLeadDisplayName(l)} ({l.realPhone || l.phone}) — {l.recommendedOffer || 'En découverte'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">Action à réaliser *</label>
                <input
                  type="text"
                  required
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="Ex: 📞 Rappeler pour confirmer le paiement Mobile Money"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Priorité</label>
                  <select
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  >
                    <option value="HIGH">🔥 Haute (Urgent)</option>
                    <option value="MEDIUM">⚡ Moyenne</option>
                    <option value="LOW">📌 Normale</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Date & Heure d'échéance</label>
                  <input
                    type="datetime-local"
                    value={newTaskDueAt}
                    onChange={(e) => setNewTaskDueAt(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-semibold mb-1">Détails / Instructions</label>
                <textarea
                  rows={2}
                  value={newTaskDesc}
                  onChange={(e) => setNewTaskDesc(e.target.value)}
                  placeholder="Précisions pour l'appel..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-white"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowNewTaskModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={creatingTask}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold"
                >
                  {creatingTask ? 'Création...' : 'Ajouter à la To-Do List'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
