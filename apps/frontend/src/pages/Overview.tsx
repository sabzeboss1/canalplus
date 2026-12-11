import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Users,
  Flame,
  MessageSquare,
  TrendingUp,
  Snowflake,
  Sun,
  ShieldCheck,
  ArrowRight,
  Sparkles,
  Download,
  BellRing,
  Coins,
  Calendar,
  BadgeCheck,
  Award,
  UserCheck,
  PhoneCall,
  CheckSquare,
  CheckCircle2,
  Clock,
  FileBarChart,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { getSocket } from '../lib/socket';
import { getLeadDisplayName } from '../lib/lead-utils';

export const Overview: React.FC = () => {
  const queryClient = useQueryClient();
  const { user, isAdmin } = useAuth();
  const [selectedCloserId, setSelectedCloserId] = useState<string>('');

  const { data: stats, isLoading: loadingStats } = useQuery({
    queryKey: ['stats-overview', isAdmin ? selectedCloserId : user?.id],
    queryFn: async () => {
      const res = await api.get('/api/stats/overview', {
        params: {
          closerId: isAdmin && selectedCloserId ? selectedCloserId : undefined,
        },
      });
      return res.data;
    },
    refetchInterval: 15000,
  });

  const { data: closersPerf } = useQuery({
    queryKey: ['stats-closers-full'],
    queryFn: async () => {
      const res = await api.get('/api/stats/closers');
      return res.data;
    },
    refetchInterval: 15000,
  });

  const { data: funnel, isLoading: loadingFunnel } = useQuery({
    queryKey: ['stats-funnel', isAdmin ? selectedCloserId : user?.id],
    queryFn: async () => {
      const res = await api.get('/api/stats/funnel', {
        params: {
          closerId: isAdmin && selectedCloserId ? selectedCloserId : undefined,
        },
      });
      return res.data;
    },
  });

  // Écoute temps réel pour rafraîchir les métriques immédiatement
  useEffect(() => {
    const socket = getSocket();
    const handleUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
      queryClient.invalidateQueries({ queryKey: ['stats-funnel'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers-full'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers'] });
    };

    socket.on('lead:updated', handleUpdate);
    socket.on('message:new', handleUpdate);

    return () => {
      socket.off('lead:updated', handleUpdate);
      socket.off('message:new', handleUpdate);
    };
  }, [queryClient]);

  const COLORS = ['#64748b', '#38bdf8', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#059669'];

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6 sm:space-y-8">
      {/* En-tête */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <span>{isAdmin ? 'Tableau de Bord Commercial & Closers' : `Espace Closer — ${user?.name}`}</span>
            <span className="bg-emerald-500/20 text-emerald-400 text-xs px-2.5 py-1 rounded-full border border-emerald-500/30">
              Live IA
            </span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            {isAdmin
              ? 'Suivi en temps réel des ventes, du chiffre d’affaires réalisé et des commissions de l’équipe commerciale.'
              : 'Suivi en temps réel de votre portefeuille de prospects attribués, de vos ventes conclues et de vos commissions acquises.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && closersPerf?.closers?.length > 0 && (
            <select
              value={selectedCloserId}
              onChange={(e) => setSelectedCloserId(e.target.value)}
              className="bg-slate-900 border border-emerald-500/40 rounded-xl px-3.5 py-2.5 text-xs font-bold text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="">Vue Globale (Tous les Closers)</option>
              {closersPerf.closers.map((c: any) => (
                <option key={c.closer.id} value={c.closer.id}>
                  Vue Closer : {c.closer.name}
                </option>
              ))}
            </select>
          )}
          <Link
            to="/followups"
            className="flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold px-3.5 py-2.5 rounded-xl border border-slate-700 transition-all text-xs"
          >
            <BellRing className="w-4 h-4 text-amber-400" />
            <span>Relances ({stats?.pendingFollowUps || 0})</span>
          </Link>
          <Link
            to="/leads"
            className="flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold px-3.5 py-2.5 rounded-xl border border-emerald-500/30 transition-all text-xs"
          >
            <Download className="w-4 h-4" />
            <span>Leads & Export</span>
          </Link>
          <Link
            to="/conversations"
            className="flex items-center justify-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-4 py-2.5 rounded-xl shadow-lg shadow-emerald-500/20 transition-all text-xs sm:text-sm"
          >
            <MessageSquare className="w-4 h-4" />
            <span>Ouvrir les conversations</span>
          </Link>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════════════════════ */}
      {/* MODULE KPIs CLOSING & COMMISSIONS EN TEMPS RÉEL (5 Indicateurs Clés)        */}
      {/* ═══════════════════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* 1. Nombre total de prospects reçus / attribués */}
        <div className="glass-card rounded-2xl p-5 border border-slate-800 hover:border-slate-700 transition-all">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                {isAdmin && !selectedCloserId ? 'Prospects Reçus' : 'Prospects Attribués'}
              </p>
              <p className="text-3xl font-black text-white mt-2">
                {loadingStats ? '...' : stats?.totalLeads || 0}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-slate-800 text-emerald-400 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-3">
            {stats?.byStatus?.hot || 0} chaud(s) • {stats?.byStatus?.qualified || 0} qualifié(s)
          </p>
        </div>

        {/* 2. Nombre de ventes conclues (clients convertis) */}
        <div className="glass-card rounded-2xl p-5 border border-emerald-500/30 hover:border-emerald-500/50 transition-all">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider">Ventes Conclues</p>
              <p className="text-3xl font-black text-white mt-2">
                {loadingStats ? '...' : stats?.convertedClientsCount || 0}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
              <BadgeCheck className="w-5 h-5" />
            </div>
          </div>
          <p className="text-xs text-emerald-300/80 mt-3">Clients officiellement convertis</p>
        </div>

        {/* 3. Taux de conversion */}
        <div className="glass-card rounded-2xl p-5 border border-indigo-500/30 hover:border-indigo-500/50 transition-all">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-[11px] font-bold text-indigo-400 uppercase tracking-wider">Taux de Conversion</p>
              <p className="text-3xl font-black text-white mt-2">
                {loadingStats ? '...' : `${stats?.conversionRate || 0}%`}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-3">
            {stats?.convertedClientsCount || 0} vente(s) sur {stats?.totalLeads || 0} prospect(s)
          </p>
        </div>

        {/* 4. Cumul du chiffre d'affaires généré (Montant réalisé vs Montant estimé) */}
        <div className="glass-card rounded-2xl p-5 border border-amber-500/30 hover:border-amber-500/50 transition-all">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-[11px] font-bold text-amber-400 uppercase tracking-wider">CA Réalisé (Encaissé)</p>
              <p className="text-xl font-black text-white mt-2">
                {loadingStats ? '...' : `${(stats?.realizedRevenueFcfa || 0).toLocaleString('fr-FR')} FCFA`}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center">
              <Coins className="w-5 h-5" />
            </div>
          </div>
          <p className="text-[11px] text-slate-400 mt-3">
            vs Estimé : <strong className="text-slate-200">{(stats?.estimatedPipelineFcfa || 0).toLocaleString('fr-FR')} FCFA</strong>
          </p>
        </div>

        {/* 5. Cumul total des commissions acquises */}
        <div className="glass-card rounded-2xl p-5 border border-purple-500/40 bg-purple-500/5 hover:border-purple-500/60 transition-all">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-[11px] font-bold text-purple-300 uppercase tracking-wider">
                Commissions Acquises
              </p>
              <p className="text-xl font-black text-purple-200 mt-2">
                {loadingStats ? '...' : `${(stats?.totalCommissionFcfa || 0).toLocaleString('fr-FR')} FCFA`}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-purple-500/20 text-purple-300 flex items-center justify-center">
              <Award className="w-5 h-5" />
            </div>
          </div>
          <p className="text-[11px] text-purple-300/80 mt-3">
            Taux appliqué : <strong>{stats?.defaultCommissionRate ?? 5}%</strong> sur ventes validées
          </p>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════════════════════ */}
      {/* COCKPIT D'ACTION QUOTIDIEN DU CLOSER (To-Do du jour, Appels & Priorités)    */}
      {/* ═══════════════════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 1. Ma To-Do List & Rappels Téléphoniques du Jour */}
        <div className="glass-panel rounded-2xl p-6 border border-emerald-500/30 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <CheckSquare className="w-4 h-4 text-emerald-400" />
                <span>{isAdmin && !selectedCloserId ? 'To-Do & Rappels du Jour' : 'Ma To-Do List du Jour'}</span>
              </h2>
              <span
                className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full ${
                  (stats?.closerCockpit?.todoCounts?.overdue || 0) > 0
                    ? 'bg-rose-500 text-white'
                    : 'bg-emerald-500/20 text-emerald-300'
                }`}
              >
                {stats?.closerCockpit?.todoCounts?.urgentTodayAndOverdue || 0} à traiter
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Vos rappels téléphoniques programmés et actions prioritaires pour convertir vos prospects.
            </p>

            {!stats?.closerCockpit?.urgentTasks?.length ? (
              <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 text-center space-y-1.5">
                <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
                <p className="text-xs font-bold text-white">Tous vos rappels du jour sont à jour !</p>
                <p className="text-[11px] text-slate-400">
                  Appelez vos prospects chauds ci-contre pour générer de nouvelles ventes.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {stats.closerCockpit.urgentTasks.slice(0, 5).map((task: any) => {
                  const isOverdue = new Date(task.dueAt) < new Date();
                  return (
                    <div
                      key={task.id}
                      className={`p-3 rounded-xl border text-xs flex items-start justify-between gap-2 ${
                        isOverdue
                          ? 'bg-rose-500/10 border-rose-500/30'
                          : 'bg-slate-900/70 border-slate-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <Link
                          to={task.leadId ? `/leads/${task.leadId}` : '/tasks'}
                          className="font-bold text-white hover:text-emerald-400 line-clamp-1 block"
                        >
                          {task.title}
                        </Link>
                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400 mt-1">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 text-amber-400" />
                            {new Date(task.dueAt).toLocaleString('fr-FR', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </span>
                          {task.lead?.recommendedOffer && (
                            <span className="text-emerald-300 font-semibold">{task.lead.recommendedOffer}</span>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          await api.patch(`/api/tasks/${task.id}`, { status: 'DONE' });
                          queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
                          queryClient.invalidateQueries({ queryKey: ['tasks-badge'] });
                        }}
                        title="Marquer comme fait"
                        className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-bold text-[10px] shrink-0"
                      >
                        ✓ Fait
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <Link
            to="/tasks"
            className="flex items-center justify-center gap-1.5 text-xs font-extrabold text-slate-950 bg-emerald-500 hover:bg-emerald-400 py-2.5 rounded-xl transition-colors"
          >
            <CheckSquare className="w-4 h-4" />
            <span>Ouvrir toute ma To-Do List & Rappels</span>
          </Link>
        </div>

        {/* 2. Mes Prospects Chauds / Prioritaires à Appeler Maintenant */}
        <div className="glass-panel rounded-2xl p-6 border border-amber-500/30 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <PhoneCall className="w-4 h-4 text-amber-400" />
                <span>Prospects à Appeler Maintenant</span>
              </h2>
              <span className="text-[11px] bg-amber-500/20 text-amber-300 px-2.5 py-0.5 rounded-full font-bold">
                Priorité Closing
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Prospects de votre portefeuille ayant choisi une offre ou obtenu un score élevé, prêts à être appelés.
            </p>

            {!stats?.closerCockpit?.leadsToCallNow?.length ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Aucun prospect en attente d'appel immédiat.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {stats.closerCockpit.leadsToCallNow.map((lead: any) => (
                  <Link
                    key={lead.id}
                    to={`/leads/${lead.id}`}
                    className="block p-3 rounded-xl bg-slate-900/70 hover:bg-slate-800/80 border border-slate-800 hover:border-emerald-500/40 transition-all"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{getLeadDisplayName(lead)}</p>
                        <p className="text-[11px] text-emerald-400 font-mono">
                          {lead.realPhone || lead.phone}
                        </p>
                        <p className="text-[11px] text-slate-300 truncate mt-0.5">
                          {lead.recommendedOffer || 'Offre en découverte'}
                          {lead.estimatedAmount
                            ? ` • ${lead.estimatedAmount.toLocaleString('fr-FR')} FCFA`
                            : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-[11px] font-extrabold text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded-full">
                          {lead.qualificationScore}/100
                        </span>
                        <div className="text-[10px] text-slate-400 mt-1">
                          {lead.callsCount > 0 ? `📞 ${lead.callsCount} appel(s)` : '📞 À appeler (0 appel)'}
                        </div>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <Link
            to="/leads"
            className="flex items-center justify-center gap-1.5 text-xs font-bold text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 py-2.5 rounded-xl transition-colors"
          >
            <span>Accéder à mon portefeuille complet</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* 3. Mon Activité d'Appels & Accès rapide au Bilan Mensuel */}
        <div className="glass-panel rounded-2xl p-6 border border-indigo-500/30 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <FileBarChart className="w-4 h-4 text-indigo-400" />
                <span>Mon Rythme d'Appels & Bilan</span>
              </h2>
              <span className="text-[11px] bg-indigo-500/20 text-indigo-300 px-2.5 py-0.5 rounded-full font-bold">
                Suivi Mensuel
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 text-center">
                <span className="text-[11px] text-slate-400 block">Appels aujourd'hui</span>
                <p className="text-2xl font-black text-emerald-400 mt-1">
                  {stats?.closerCockpit?.callsTodayCount ?? 0}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 text-center">
                <span className="text-[11px] text-slate-400 block">Appels ce mois-ci</span>
                <p className="text-2xl font-black text-indigo-300 mt-1">
                  {stats?.closerCockpit?.callsMonthCount ?? 0}
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/30 space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-purple-200 font-semibold">Potentiel de commission sur votre pipeline :</span>
                <Award className="w-4 h-4 text-purple-300" />
              </div>
              <p className="text-lg font-black text-purple-200">
                {Math.round(
                  (stats?.estimatedPipelineFcfa || 0) * ((stats?.defaultCommissionRate ?? 5) / 100)
                ).toLocaleString('fr-FR')}{' '}
                FCFA
              </p>
              <p className="text-[11px] text-slate-400">
                Si vous convertissez l'ensemble de votre pipeline estimé ({stats?.defaultCommissionRate ?? 5}% de commission).
              </p>
            </div>
          </div>

          <Link
            to="/reports"
            className="flex items-center justify-center gap-1.5 text-xs font-bold text-indigo-200 bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/30 py-2.5 rounded-xl transition-colors"
          >
            <FileBarChart className="w-4 h-4" />
            <span>Consulter & Exporter le Bilan Mensuel →</span>
          </Link>
        </div>
      </div>

      {/* Tableau de performance en temps réel par Closer (Vue Globale Administrateur) */}
      {isAdmin && closersPerf?.closers?.length > 0 && (
        <div className="glass-panel rounded-2xl p-6 border border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-emerald-400" />
                <span>Performances & Commissions par Closer ({closersPerf.closers.length} profil(s))</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Suivi individuel en temps réel du portefeuille attribué, des conversions en clients, du chiffre d'affaires validé et des commissions.
              </p>
            </div>
            <Link
              to="/settings"
              className="text-xs font-bold text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2 rounded-xl"
            >
              Paramétrer taux ({closersPerf?.config?.defaultCommissionRate ?? 5}%) & Closers →
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/80 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-3">Closer</th>
                  <th className="py-3 px-3">Prospects attribués</th>
                  <th className="py-3 px-3">Ventes conclues</th>
                  <th className="py-3 px-3">Taux de conversion</th>
                  <th className="py-3 px-3">CA Estimé (Pipeline)</th>
                  <th className="py-3 px-3">CA Réalisé (Encaissé)</th>
                  <th className="py-3 px-3">Commission acquise</th>
                  <th className="py-3 px-3 text-right">Portefeuille</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-slate-200">
                {closersPerf.closers.map((row: any) => (
                  <tr key={row.closer.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-3">
                      <div className="font-bold text-white flex items-center gap-2">
                        <span>{row.closer.name}</span>
                        {!row.closer.isActive && (
                          <span className="text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded">
                            Pause
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400">{row.closer.email}</div>
                    </td>
                    <td className="py-3 px-3 font-bold text-white">{row.totalProspects}</td>
                    <td className="py-3 px-3">
                      <span className="inline-flex items-center gap-1 font-extrabold text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                        <BadgeCheck className="w-3.5 h-3.5" />
                        {row.salesCount} client{row.salesCount > 1 ? 's' : ''}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span className="font-extrabold text-indigo-300">{row.conversionRate}%</span>
                    </td>
                    <td className="py-3 px-3 text-slate-300">
                      {row.estimatedRevenueFcfa.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="py-3 px-3 font-extrabold text-amber-300">
                      {row.realizedRevenueFcfa.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-black text-purple-300">
                        {row.totalCommissionFcfa.toLocaleString('fr-FR')} FCFA
                      </div>
                      <div className="text-[10px] text-slate-500">Taux : {row.closer.commissionRate}%</div>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <Link
                        to={`/leads?closerId=${row.closer.id}`}
                        className="text-emerald-400 hover:text-emerald-300 font-bold text-xs"
                      >
                        Voir ses leads →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Cartes de synthèse Qualification IA (Section 8.1) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {/* Total & Chauds */}
        <div className="glass-card rounded-2xl p-5 border border-rose-500/30 relative overflow-hidden group hover:border-rose-500/50 transition-all">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-semibold text-rose-400 uppercase tracking-wider">Opportunités Chaudes</p>
              <p className="text-3xl font-black text-white mt-2">
                {loadingStats ? '...' : stats?.byStatus?.hot || 0}
              </p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center">
              <Flame className="w-6 h-6" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-3 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
            Score ≥ 80 ou B2B prioritaire
          </p>
        </div>

        {/* Qualifiés */}
        <div className="glass-card rounded-2xl p-5 border border-emerald-500/30 hover:border-emerald-500/50 transition-all">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-semibold text-emerald-400 uppercase tracking-wider">Prospects Qualifiés</p>
              <p className="text-3xl font-black text-white mt-2">
                {loadingStats ? '...' : stats?.byStatus?.qualified || 0}
              </p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-3 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            Score de 61 à 80
          </p>
        </div>

        {/* Tièdes & Froids */}
        <div className="glass-card rounded-2xl p-5 border border-amber-500/30 hover:border-amber-500/50 transition-all">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-semibold text-amber-400 uppercase tracking-wider">Tièdes & En cours</p>
              <p className="text-3xl font-black text-white mt-2">
                {loadingStats ? '...' : (stats?.byStatus?.warm || 0) + (stats?.byStatus?.cold || 0)}
              </p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center">
              <Sun className="w-6 h-6" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-3 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
            Nurturing ou qualification active
          </p>
        </div>

        {/* Taux de conversion */}
        <div className="glass-card rounded-2xl p-5 border border-indigo-500/30 hover:border-indigo-500/50 transition-all">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-semibold text-indigo-400 uppercase tracking-wider">Taux de Conversion</p>
              <p className="text-3xl font-black text-white mt-2">
                {loadingStats ? '...' : `${stats?.conversionRate || 0}%`}
              </p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center">
              <TrendingUp className="w-6 h-6" />
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-3 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400"></span>
            {stats?.todayMessages || 0} messages traités aujourd'hui
          </p>
        </div>
      </div>

      {/* Graphique de l'entonnoir (Funnel) + Alertes Récentes */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Entonnoir de conversion */}
        <div className="lg:col-span-2 glass-panel rounded-2xl p-6 border border-slate-800">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-base font-bold text-white">Entonnoir des Étapes de Conversation</h2>
              <p className="text-xs text-slate-400 mt-0.5">Progression des prospects dans la machine à états IA</p>
            </div>
          </div>

          <div className="h-72 w-full">
            {loadingFunnel ? (
              <div className="h-full flex items-center justify-center text-slate-500 text-sm">Chargement du graphique...</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={funnel || []} layout="vertical" margin={{ top: 5, right: 30, left: 40, bottom: 5 }}>
                  <XAxis type="number" stroke="#64748b" fontSize={12} />
                  <YAxis type="category" dataKey="label" stroke="#94a3b8" fontSize={11} width={130} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#1e293b',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      color: '#fff',
                    }}
                  />
                  <Bar dataKey="count" name="Nombre de prospects" radius={[0, 8, 8, 0]}>
                    {(funnel || []).map((entry: any, index: number) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* 5 Dernières alertes "Lead Chaud" nécessitant un humain */}
        <div className="glass-panel rounded-2xl p-6 border border-slate-800 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Flame className="w-4 h-4 text-rose-400" />
                <span>Alertes Conseillers</span>
              </h2>
              <span className="text-[11px] bg-rose-500/20 text-rose-300 px-2 py-0.5 rounded-full font-semibold">
                Priorité
              </span>
            </div>

            <div className="space-y-3">
              {stats?.recentAlerts?.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">Aucune alerte urgente en cours</p>
              ) : (
                stats?.recentAlerts?.map((lead: any) => (
                  <Link
                    key={lead.id}
                    to={`/conversations`}
                    className="block p-3 rounded-xl bg-slate-800/40 hover:bg-slate-800/80 border border-slate-700/50 hover:border-slate-600 transition-all group"
                  >
                    <div className="flex items-start justify-between">
                      <div className="truncate">
                        <p className="text-xs font-bold text-slate-100 group-hover:text-emerald-400 transition-colors">
                          {getLeadDisplayName(lead)}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate mt-0.5">
                          {lead.company ? `${lead.company} • ` : ''}
                          {lead.recommendedOffer || 'Demande personnalisée'}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-slate-400">
                          {lead.quotedPrice && (
                            <span className="text-emerald-300 font-semibold bg-emerald-500/10 px-1.5 py-0.5 rounded">
                              {lead.quotedPrice}
                            </span>
                          )}
                          {lead.participantsCount && (
                            <span className="bg-slate-900 px-1.5 py-0.5 rounded">
                              {lead.participantsCount} pers.
                            </span>
                          )}
                          {lead.preferredDate && (
                            <span className="bg-slate-900 px-1.5 py-0.5 rounded">
                              {lead.preferredDate}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col items-end">
                        <span className="text-xs font-extrabold text-rose-400 bg-rose-500/10 px-1.5 py-0.5 rounded">
                          {lead.qualificationScore} pts
                        </span>
                        <span className="text-[10px] text-slate-500 mt-1">{lead.nextStep}</span>
                      </div>
                    </div>
                  </Link>
                ))
              )}
            </div>
          </div>

          <Link
            to="/leads"
            className="mt-4 flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition-colors pt-3 border-t border-slate-800"
          >
            <span>Voir tous les leads</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Pipeline commercial & Répartition par offre */}
      <div className="glass-panel rounded-2xl p-6 border border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Coins className="w-4 h-4 text-emerald-400" />
              <span>Synthèse Commerciale par Offre</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Répartition des offres sélectionnées, volume de participants et pipeline estimé.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <div className="bg-slate-900/90 px-3.5 py-2 rounded-xl border border-slate-800">
              <span className="text-slate-400">Participants cumulés : </span>
              <strong className="text-white">{stats?.totalParticipants || 0} pers.</strong>
            </div>
            <div className="bg-emerald-500/10 px-3.5 py-2 rounded-xl border border-emerald-500/30">
              <span className="text-emerald-300">Pipeline estimé : </span>
              <strong className="text-emerald-400">
                {(stats?.estimatedPipelineFcfa || 0).toLocaleString('fr-FR')} FCFA
              </strong>
            </div>
          </div>
        </div>

        {!stats?.byOffer?.length ? (
          <p className="text-xs text-slate-500 py-4 text-center">Aucune offre identifiée pour le moment.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {stats.byOffer.map((o: any) => (
              <Link
                key={o.offer}
                to={`/leads?offer=${encodeURIComponent(o.offer)}`}
                className="p-3.5 rounded-xl bg-slate-900/60 hover:bg-slate-800/70 border border-slate-800 hover:border-emerald-500/40 transition-all"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-white line-clamp-1">{o.offer}</span>
                  <span className="text-[11px] font-extrabold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full shrink-0">
                    {o.count} lead{o.count > 1 ? 's' : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2">
                  <span>{o.participants || 0} participants</span>
                  <span className="text-amber-300 font-semibold">
                    {o.amount ? `${o.amount.toLocaleString('fr-FR')} FCFA` : 'Montant à chiffrer'}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
