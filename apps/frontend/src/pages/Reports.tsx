import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  FileSpreadsheet,
  TrendingUp,
  TrendingDown,
  PhoneCall,
  CheckSquare,
  Coins,
  Award,
  BadgeCheck,
  Users,
  Calendar,
  Tag,
  UserCheck,
  BellRing,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { getLeadDisplayName } from '../lib/lead-utils';

export const Reports: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const currentMonthKey = new Date().toISOString().slice(0, 7);

  const [month, setMonth] = useState(currentMonthKey);
  const [closerId, setCloserId] = useState('');
  const [exporting, setExporting] = useState(false);

  const { data: report, isLoading } = useQuery({
    queryKey: ['monthly-report', { month, closerId: isAdmin ? closerId : user?.id }],
    queryFn: async () => {
      const res = await api.get('/api/reports/monthly', {
        params: {
          month: month || undefined,
          closerId: isAdmin && closerId ? closerId : undefined,
        },
      });
      return res.data;
    },
    refetchInterval: 20000,
  });

  const { data: closersList } = useQuery({
    queryKey: ['closers-list'],
    queryFn: async () => (await api.get('/api/closers/list')).data,
    enabled: isAdmin,
  });

  const handleExportMonthlyXlsx = async () => {
    setExporting(true);
    try {
      const res = await api.get('/api/reports/monthly/export', {
        params: {
          month: month || undefined,
          closerId: isAdmin && closerId ? closerId : undefined,
        },
        responseType: 'blob',
      });
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Bilan_Mensuel_ICT_${month || currentMonthKey}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(err.response?.data?.error || "Erreur lors de l'export du bilan mensuel");
    } finally {
      setExporting(false);
    }
  };

  const setPreviousMonth = () => {
    const [y, m] = (month || currentMonthKey).split('-').map(Number);
    const d = new Date(y, m - 2, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  const renderGrowth = (pct?: number | null) => {
    if (pct === null || pct === undefined) return null;
    const isPos = pct >= 0;
    return (
      <span
        className={`inline-flex items-center gap-0.5 text-[11px] font-bold px-2 py-0.5 rounded-full ${
          isPos ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'
        }`}
      >
        {isPos ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
        <span>{isPos ? `+${pct}%` : `${pct}%`} vs mois préc.</span>
      </span>
    );
  };

  const kpis = report?.kpis || {};
  const comm = report?.communicationStats || {};
  const todo = report?.todoStats || {};

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* En-tête & Sélecteur de Mois + Export Excel */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <span>
              {isAdmin
                ? `Reporting & Bilan Mensuel — ${report?.period?.label || month}`
                : `Mon Bilan Mensuel — ${report?.period?.label || month}`}
            </span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Synthèse complète des ventes, du chiffre d'affaires encaissé, des commissions, du suivi d'appels et de la productivité To-Do List.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs">
            <Calendar className="w-4 h-4 text-emerald-400" />
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="bg-transparent text-white font-bold focus:outline-none"
            />
          </div>

          <button
            onClick={() => setMonth(currentMonthKey)}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700"
          >
            Mois en cours
          </button>

          <button
            onClick={setPreviousMonth}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700"
          >
            Mois précédent
          </button>

          {isAdmin && closersList?.length > 0 && (
            <select
              value={closerId}
              onChange={(e) => setCloserId(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="">Tous les Closers (Global)</option>
              {closersList.map((c: any) => (
                <option key={c.id} value={c.id}>
                  Closer : {c.name}
                </option>
              ))}
            </select>
          )}

          <button
            onClick={handleExportMonthlyXlsx}
            disabled={exporting || isLoading}
            className="flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-extrabold px-4 py-2.5 rounded-xl text-xs shadow-lg shadow-emerald-500/20 transition-all"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{exporting ? 'Génération Excel...' : 'Exporter Bilan Mensuel (.xlsx)'}</span>
          </button>
        </div>
      </div>

      {/* 1. Bilan Ventes, CA & Commissions du Mois */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="glass-card rounded-2xl p-5 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-slate-400">Prospects du Mois</span>
            <Users className="w-5 h-5 text-emerald-400" />
          </div>
          <p className="text-3xl font-black text-white">{isLoading ? '...' : kpis.prospectsActive || 0}</p>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400">{kpis.newProspectsCount || 0} nouveaux</span>
            {renderGrowth(kpis.prospectsGrowthPct)}
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5 border border-emerald-500/30 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-emerald-400">Ventes Conclues</span>
            <BadgeCheck className="w-5 h-5 text-emerald-400" />
          </div>
          <p className="text-3xl font-black text-white">{isLoading ? '...' : kpis.salesCount || 0}</p>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-emerald-300">Taux : {kpis.conversionRate || 0}%</span>
            {renderGrowth(kpis.salesGrowthPct)}
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5 border border-amber-500/30 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-amber-400">CA Réel Encaissé</span>
            <Coins className="w-5 h-5 text-amber-400" />
          </div>
          <p className="text-xl font-black text-white">
            {isLoading ? '...' : `${(kpis.realizedRevenueFcfa || 0).toLocaleString('fr-FR')} FCFA`}
          </p>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400">
              Estimé : {(kpis.estimatedRevenueFcfa || 0).toLocaleString('fr-FR')} FCFA
            </span>
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5 border border-purple-500/40 bg-purple-500/5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-purple-300">Commissions du Mois</span>
            <Award className="w-5 h-5 text-purple-300" />
          </div>
          <p className="text-xl font-black text-purple-200">
            {isLoading ? '...' : `${(kpis.totalCommissionFcfa || 0).toLocaleString('fr-FR')} FCFA`}
          </p>
          <span className="text-[11px] text-purple-300/80 block">
            Panier moyen : {(kpis.averageDealFcfa || 0).toLocaleString('fr-FR')} FCFA
          </span>
        </div>

        <div className="glass-card rounded-2xl p-5 border border-indigo-500/30 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-indigo-300">Appels & Suivi</span>
            <PhoneCall className="w-5 h-5 text-indigo-400" />
          </div>
          <p className="text-3xl font-black text-white">{isLoading ? '...' : comm.totalCalls || 0}</p>
          <span className="text-[11px] text-indigo-300 block">
            Décrochés : {comm.answeredCalls || 0} ({comm.pickupRatePct || 0}%)
          </span>
        </div>
      </div>

      {/* 2. Bilan Suivi des Appels & Communications + Productivité To-Do List */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Répartition des résultats d'appels */}
        <div className="lg:col-span-2 glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <PhoneCall className="w-4 h-4 text-emerald-400" />
                <span>Bilan du Suivi par Appel & Communications</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Résultats des appels passés aux prospects par les closers durant la période.
              </p>
            </div>
            <div className="text-xs text-slate-300 bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-800">
              Relances WhatsApp envoyées : <strong className="text-amber-300">{comm.followUpsSent || 0}</strong>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(comm.byOutcome || []).map((o: any) => {
              const pct = comm.totalCalls > 0 ? Math.round((o.count / comm.totalCalls) * 100) : 0;
              return (
                <div key={o.key} className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-200">{o.label}</span>
                    <span className="font-extrabold text-emerald-400">
                      {o.count} ({pct}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full"
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Productivité To-Do List */}
        <div className="glass-panel p-6 rounded-2xl border border-slate-800 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <CheckSquare className="w-4 h-4 text-emerald-400" />
                <span>Discipline & To-Do List</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Suivi d'exécution des tâches et rappels programmés.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800 text-center space-y-1">
              <span className="text-xs text-slate-400">Taux d'exécution des tâches</span>
              <p className="text-3xl font-black text-emerald-400">{todo.completionRatePct || 0}%</p>
              <p className="text-[11px] text-slate-400">
                {todo.completedTasks || 0} terminée(s) sur {todo.totalTasks || 0}
              </p>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between p-2.5 rounded-xl bg-slate-900/50 border border-slate-800">
                <span className="text-slate-300">✅ Tâches terminées</span>
                <strong className="text-emerald-400">{todo.completedTasks || 0}</strong>
              </div>
              <div className="flex justify-between p-2.5 rounded-xl bg-slate-900/50 border border-slate-800">
                <span className="text-slate-300">⏳ Tâches en cours</span>
                <strong className="text-amber-300">{todo.pendingTasks || 0}</strong>
              </div>
              <div className="flex justify-between p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20">
                <span className="text-rose-300">🔥 Rappels en retard</span>
                <strong className="text-rose-400">{todo.overdueTasks || 0}</strong>
              </div>
            </div>
          </div>

          <Link
            to="/tasks"
            className="w-full text-center bg-slate-800 hover:bg-slate-700 text-emerald-300 font-bold py-2.5 rounded-xl text-xs border border-slate-700"
          >
            Ouvrir la To-Do List →
          </Link>
        </div>
      </div>

      {/* 3. Bilan Mensuel Détaillé par Closer (Visible pour l'Administrateur) */}
      {isAdmin && report?.byCloser?.length > 0 && (
        <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-400" />
              <span>Bilan Mensuel par Closer ({report.period.label})</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Comparatif complet : appels passés, taux de décroché, tâches réalisées, ventes conclues, chiffre d'affaires encaissé et commissions à verser.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/90 border-b border-slate-800 text-slate-400 font-semibold uppercase text-[11px]">
                <tr>
                  <th className="py-3 px-3">Closer</th>
                  <th className="py-3 px-3">Prospects</th>
                  <th className="py-3 px-3">Appels passés</th>
                  <th className="py-3 px-3">Tâches (Fait / Retard)</th>
                  <th className="py-3 px-3">Ventes & Conversion</th>
                  <th className="py-3 px-3">CA Estimé</th>
                  <th className="py-3 px-3">CA Réalisé Encaissé</th>
                  <th className="py-3 px-3">Commission du mois</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-slate-200">
                {report.byCloser.map((row: any) => (
                  <tr key={row.closer.id} className="hover:bg-slate-800/40">
                    <td className="py-3 px-3">
                      <div className="font-bold text-white">{row.closer.name}</div>
                      <div className="text-[11px] text-slate-400">{row.closer.email}</div>
                    </td>
                    <td className="py-3 px-3 font-bold text-white">{row.prospectsAssigned}</td>
                    <td className="py-3 px-3">
                      <div className="font-bold text-indigo-300">{row.callsCount} appel(s)</div>
                      <div className="text-[10px] text-slate-400">
                        Répondus : {row.answeredCalls} ({row.pickupRatePct}%)
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <span className="text-emerald-400 font-bold">{row.tasksCompleted} faites</span>
                      {row.tasksOverdue > 0 && (
                        <span className="ml-2 text-rose-400 font-bold">({row.tasksOverdue} retard)</span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-extrabold text-emerald-400">{row.salesCount} vente(s)</div>
                      <div className="text-[10px] text-slate-400">Taux : {row.conversionRate}%</div>
                    </td>
                    <td className="py-3 px-3 text-slate-300">
                      {row.estimatedRevenueFcfa.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="py-3 px-3 font-extrabold text-amber-300">
                      {row.realizedRevenueFcfa.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-black text-purple-300">
                        {row.commissionEarnedFcfa.toLocaleString('fr-FR')} FCFA
                      </div>
                      <div className="text-[10px] text-slate-500">Taux : {row.closer.commissionRate}%</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. Bilan par Offre / Destination & Journal des Appels du mois */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Bilan par Offre */}
        <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Tag className="w-4 h-4 text-emerald-400" />
            <span>Performance Mensuelle par Offre / Destination</span>
          </h2>

          {!report?.byOffer?.length ? (
            <p className="text-xs text-slate-500 py-6 text-center">Aucune donnée d'offre sur cette période.</p>
          ) : (
            <div className="space-y-2.5">
              {report.byOffer.map((o: any) => (
                <div
                  key={o.offer}
                  className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-bold text-white">{o.offer}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {o.prospectsCount} prospect(s) • {o.salesCount} vente(s) ({o.conversionRate}%)
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-extrabold text-emerald-400">
                      Encaissé : {o.realizedFcfa.toLocaleString('fr-FR')} FCFA
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Estimé : {o.estimatedFcfa.toLocaleString('fr-FR')} FCFA
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Journal des derniers appels enregistrés */}
        <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <PhoneCall className="w-4 h-4 text-indigo-400" />
            <span>Journal des Derniers Appels & Comptes-rendus</span>
          </h2>

          {!report?.recentCalls?.length ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              Aucun appel téléphonique enregistré sur cette période.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {report.recentCalls.slice(0, 15).map((c: any) => (
                <div key={c.id} className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <Link
                      to={`/leads/${c.leadId}`}
                      className="font-bold text-emerald-400 hover:underline"
                    >
                      {getLeadDisplayName(c.lead)}
                    </Link>
                    <span className="text-[10px] text-slate-400">
                      {new Date(c.createdAt).toLocaleString('fr-FR', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-semibold">
                      {c.outcome}
                    </span>
                    {c.closer && <span className="text-slate-400">par {c.closer.name}</span>}
                  </div>
                  <p className="text-slate-300 text-[11px] pt-0.5">{c.summary}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
