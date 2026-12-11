import React, { useState, useEffect } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import {
  Shield,
  UserPlus,
  Server,
  Cpu,
  Copy,
  Check,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Users,
  Smartphone,
  QrCode,
  RotateCw,
  LogOut,
  RefreshCw,
  Save,
  Trash2,
  Plus,
  FileText,
  Zap,
  ChevronDown,
  Layers,
  Tag,
  Sparkles,
  CopyPlus,
  Wrench,
  ExternalLink,
  Upload,
  Star,
  X,
  FileUp,
  MessageSquare,
  HelpCircle,
  Award,
  BadgeCheck,
  Shuffle,
  Edit2,
  Database,
  Download,
  HardDrive,
} from 'lucide-react';
import { api } from '../lib/api';

// ═══════════════════════════════════════════════════════════
// Types
// ═══════════════════════════════════════════════════════════
interface PromptTemplate {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  prompt: string;
  isActive: boolean;
  isDefault: boolean;
  campaign: string | null;
  version: string;
  createdAt: string;
  updatedAt: string;
}

interface CatalogItem {
  id: string;
  category: string;
  title: string;
  description: string;
  triggerCondition?: string;
  campaignSlug?: string | null;
  fileName: string;
  caption: string;
  isDefault?: boolean;
  publicUrl: string;
  fileSize?: number;
  createdAt?: string;
  updatedAt?: string;
}

export const Settings: React.FC = () => {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);

  // Formulaire création / édition utilisateur (Closer / Admin)
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'agent' | 'admin'>('agent');
  const [closerSegment, setCloserSegment] = useState<'GENERAL' | 'B2B_ONLY' | 'SPECIFIC_OFFERS'>('GENERAL');
  const [customCommissionRate, setCustomCommissionRate] = useState('');
  const [specialtyOffers, setSpecialtyOffers] = useState('');
  const [creatingUser, setCreatingUser] = useState(false);
  const [userMsg, setUserMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [editUserPassword, setEditUserPassword] = useState('');
  const [editUserSegment, setEditUserSegment] = useState<'GENERAL' | 'B2B_ONLY' | 'SPECIFIC_OFFERS'>('GENERAL');
  const [editUserRate, setEditUserRate] = useState('');
  const [editUserOffers, setEditUserOffers] = useState('');

  // Paramétrage global des commissions et de l'attribution à tour de rôle
  const [defaultCommissionInput, setDefaultCommissionInput] = useState('5');
  const [autoAssignInput, setAutoAssignInput] = useState(true);
  const [assignmentModeInput, setAssignmentModeInput] = useState<'round_robin' | 'offer_and_round_robin' | 'manual'>(
    'offer_and_round_robin'
  );
  const [recalcCommissions, setRecalcCommissions] = useState(true);
  const [savingClosingConfig, setSavingClosingConfig] = useState(false);
  const [closingConfigMsg, setClosingConfigMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [distributingLeads, setDistributingLeads] = useState(false);

  // État WhatsApp
  const [waConnecting, setWaConnecting] = useState(false);
  const [waQrData, setWaQrData] = useState<{ qrcode?: string; base64?: string } | null>(null);
  const [waError, setWaError] = useState<string | null>(null);
  const [fixingWebhook, setFixingWebhook] = useState(false);
  const [webhookMsg, setWebhookMsg] = useState<string | null>(null);

  // État éditeur de prompts
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [editedPrompt, setEditedPrompt] = useState('');
  const [editedName, setEditedName] = useState('');
  const [editedDescription, setEditedDescription] = useState('');
  const [editedCampaign, setEditedCampaign] = useState('');
  const [promptMsg, setPromptMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showNewPromptForm, setShowNewPromptForm] = useState(false);
  const [newPromptName, setNewPromptName] = useState('');
  const [newPromptDescription, setNewPromptDescription] = useState('');
  const [newPromptCampaign, setNewPromptCampaign] = useState('');

  // État Catalogues PDF
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [catalogFile, setCatalogFile] = useState<File | null>(null);
  const [catalogBase64, setCatalogBase64] = useState<string>('');
  const [catalogTitle, setCatalogTitle] = useState('');
  const [catalogDescription, setCatalogDescription] = useState('');
  const [catalogCategory, setCatalogCategory] = useState('general');
  const [catalogTriggerCondition, setCatalogTriggerCondition] = useState('');
  const [catalogCampaignSlug, setCatalogCampaignSlug] = useState<string>('');
  const [catalogCaption, setCatalogCaption] = useState('');
  const [catalogIsDefault, setCatalogIsDefault] = useState(false);
  const [catalogMsg, setCatalogMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // État Configuration Clé API Gemini / IA
  const [geminiApiKeyInput, setGeminiApiKeyInput] = useState('');
  const [geminiModelInput, setGeminiModelInput] = useState('gemini-3.5-flash-lite');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [aiConfigMsg, setAiConfigMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Configuration IA actuelle
  const { data: aiConfig, refetch: refetchAiConfig } = useQuery({
    queryKey: ['settings-ai-config'],
    queryFn: async () => {
      const res = await api.get('/api/settings/ai');
      return res.data as {
        aiProvider: string;
        geminiModel: string;
        hasGeminiKey: boolean;
        maskedGeminiKey: string;
      };
    },
  });

  useEffect(() => {
    if (aiConfig?.geminiModel) {
      const m = aiConfig.geminiModel;
      // Basculer automatiquement sur gemini-3.5-flash-lite si un ancien modèle 2.x déprécié était en mémoire
      if (m.startsWith('gemini-2.')) {
        setGeminiModelInput('gemini-3.5-flash-lite');
      } else {
        setGeminiModelInput(m);
      }
    }
  }, [aiConfig?.geminiModel]);

  const saveAiConfigMutation = useMutation({
    mutationFn: async () => {
      const res = await api.put('/api/settings/ai', {
        aiProvider: 'gemini',
        geminiApiKey: geminiApiKeyInput.trim() || undefined,
        geminiModel: geminiModelInput,
      });
      return res.data;
    },
    onSuccess: (data) => {
      setGeminiApiKeyInput('');
      setAiConfigMsg({
        type: 'success',
        text: `✓ ${data.message || 'Clé Gemini mise à jour'} (${data.maskedGeminiKey || 'active'}) — Modèle : ${data.geminiModel}`,
      });
      refetchAiConfig();
      queryClient.invalidateQueries({ queryKey: ['settings-health'] });
    },
    onError: (err: any) => {
      setAiConfigMsg({
        type: 'error',
        text: err.response?.data?.error || 'Erreur lors de la sauvegarde de la clé Gemini.',
      });
    },
  });

  const testGeminiMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post('/api/settings/ai/test', {
        geminiApiKey: geminiApiKeyInput.trim() || undefined,
        geminiModel: geminiModelInput,
      });
      return res.data as { ok: boolean; model?: string; latencyMs: number; reply?: string; error?: string };
    },
    onSuccess: (data) => {
      if (data.ok) {
        if (data.model) setGeminiModelInput(data.model);
        setAiConfigMsg({
          type: 'success',
          text: `✓ Clé Gemini valide et opérationnelle sur "${data.model}" (${data.latencyMs} ms) — Réponse : "${data.reply}"`,
        });
      } else {
        setAiConfigMsg({
          type: 'error',
          text: `✗ Échec du test Gemini : ${data.error || 'Clé invalide ou quota dépassé'}`,
        });
      }
    },
    onError: (err: any) => {
      setAiConfigMsg({
        type: 'error',
        text: `✗ Erreur réseau test Gemini : ${err.response?.data?.error || err.message}`,
      });
    },
  });

  // Statut WhatsApp
  const { data: waStatus, refetch: refetchWa } = useQuery({
    queryKey: ['whatsapp-status'],
    queryFn: async () => {
      const res = await api.get('/api/whatsapp/status');
      return res.data;
    },
    refetchInterval: waQrData ? 3500 : 15000,
  });

  // Diagnostic de santé global
  const { data: health, isLoading: loadingHealth } = useQuery({
    queryKey: ['settings-health'],
    queryFn: async () => {
      const res = await api.get('/api/settings/health');
      return res.data;
    },
    refetchInterval: 30000,
  });

  // Sauvegardes & Santé Base de Données
  const [backupActionMsg, setBackupActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [pruningDb, setPruningDb] = useState(false);
  const [archiveColdDays, setArchiveColdDays] = useState<string>('');

  const { data: backupsData, refetch: refetchBackups } = useQuery({
    queryKey: ['settings-backups'],
    queryFn: async () => {
      const res = await api.get('/api/settings/backups');
      return res.data as {
        stats: {
          database: {
            sizeBytes: number;
            sizeFormatted: string;
            leadsCount: number;
            clientsCount: number;
            coldLeadsCount: number;
            qualifiedLeadsCount: number;
            messagesCount: number;
            callLogsCount: number;
            tasksCount: number;
            followUpsCount: number;
            auditLogsCount: number;
          };
          backups: {
            count: number;
            totalSizeFormatted: string;
            lastBackup: any | null;
            retentionPolicy: string;
          };
        };
        backups: Array<{
          filename: string;
          createdAt: string;
          trigger: 'auto' | 'manual' | 'pre_prune';
          sizeFormatted: string;
          counts: {
            leads: number;
            clients: number;
            messages: number;
            callLogs: number;
            tasks: number;
          };
        }>;
      };
    },
    refetchInterval: 30000,
  });

  const handleCreateBackupNow = async () => {
    setCreatingBackup(true);
    setBackupActionMsg(null);
    try {
      const res = await api.post('/api/settings/backups');
      setBackupActionMsg({
        type: 'success',
        text: `✓ ${res.data?.message || 'Sauvegarde créée avec succès.'}`,
      });
      refetchBackups();
    } catch (err: any) {
      setBackupActionMsg({
        type: 'error',
        text: err.response?.data?.error || 'Erreur lors de la création de la sauvegarde.',
      });
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleDownloadBackup = async (filename: string) => {
    try {
      const res = await api.get(`/api/settings/backups/${encodeURIComponent(filename)}/download`, {
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setBackupActionMsg({
        type: 'error',
        text: 'Impossible de télécharger ce fichier de sauvegarde.',
      });
    }
  };

  const handleRestoreBackup = async (filename: string) => {
    if (
      !window.confirm(
        `Restaurer la sauvegarde "${filename}" ?\nLes prospects, clients, messages et tâches manquants seront réinjectés sans écraser les nouvelles données.`
      )
    ) {
      return;
    }
    setBackupActionMsg(null);
    try {
      const res = await api.post(`/api/settings/backups/${encodeURIComponent(filename)}/restore`);
      setBackupActionMsg({
        type: 'success',
        text: `✓ ${res.data?.message || 'Sauvegarde restaurée avec succès.'}`,
      });
      refetchBackups();
    } catch (err: any) {
      setBackupActionMsg({
        type: 'error',
        text: err.response?.data?.error || 'Erreur lors de la restauration.',
      });
    }
  };

  const handleDeleteBackup = async (filename: string) => {
    if (!window.confirm(`Supprimer définitivement l'archive "${filename}" ?`)) return;
    try {
      await api.delete(`/api/settings/backups/${encodeURIComponent(filename)}`);
      refetchBackups();
    } catch {
      // ignore
    }
  };

  const handlePruneDatabase = async () => {
    if (
      !window.confirm(
        'Lancer la maintenance de la base ? Une sauvegarde complète de sécurité sera créée automatiquement juste avant le nettoyage.'
      )
    ) {
      return;
    }
    setPruningDb(true);
    setBackupActionMsg(null);
    try {
      const res = await api.post('/api/settings/database/prune', {
        auditLogDays: 90,
        cancelledFollowUpDays: 60,
        archiveColdMessagesDays: archiveColdDays ? Number(archiveColdDays) : null,
      });
      setBackupActionMsg({
        type: 'success',
        text: `✓ Maintenance terminée (Sauvegarde préalable créée) : ${res.data?.deletedAuditLogs || 0} logs d'audit purgés, ${res.data?.deletedFollowUps || 0} vieilles relances purgées, ${res.data?.deletedColdMessages || 0} vieux messages froids compactés.`,
      });
      refetchBackups();
    } catch (err: any) {
      setBackupActionMsg({
        type: 'error',
        text: err.response?.data?.error || 'Erreur lors de la maintenance de la base.',
      });
    } finally {
      setPruningDb(false);
    }
  };

  // Liste des templates de prompt
  const { data: promptTemplates, isLoading: loadingPrompts } = useQuery({
    queryKey: ['prompt-templates'],
    queryFn: async () => {
      const res = await api.get('/api/prompts');
      return res.data as PromptTemplate[];
    },
  });

  // Liste des catalogues PDF disponibles
  const { data: catalogues, isLoading: loadingCatalogues } = useQuery({
    queryKey: ['catalogues'],
    queryFn: async () => {
      const res = await api.get('/api/catalogues');
      return res.data;
    },
  });

  // Liste des utilisateurs
  const { data: users } = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const res = await api.get('/api/users');
      return res.data;
    },
  });

  // Configuration des commissions et performances par closer
  const { data: closingConfigData } = useQuery({
    queryKey: ['settings-closing'],
    queryFn: async () => {
      const res = await api.get('/api/settings/closing');
      return res.data as {
        defaultCommissionRate: number;
        autoAssignEnabled: boolean;
        assignmentMode: 'round_robin' | 'offer_and_round_robin' | 'manual';
      };
    },
  });

  const { data: closersPerf } = useQuery({
    queryKey: ['stats-closers-settings'],
    queryFn: async () => {
      const res = await api.get('/api/stats/closers');
      return res.data;
    },
    refetchInterval: 15000,
  });

  useEffect(() => {
    if (closingConfigData) {
      setDefaultCommissionInput(String(closingConfigData.defaultCommissionRate ?? 5));
      setAutoAssignInput(Boolean(closingConfigData.autoAssignEnabled));
      setAssignmentModeInput(closingConfigData.assignmentMode || 'offer_and_round_robin');
    }
  }, [closingConfigData]);

  // Si le statut passe à connecté, on cache le QR Code
  useEffect(() => {
    if (waStatus?.connected) {
      setWaQrData(null);
    }
  }, [waStatus?.connected]);

  // Charger le template sélectionné dans l'éditeur
  useEffect(() => {
    if (promptTemplates && promptTemplates.length > 0 && !selectedTemplateId) {
      // Sélectionner le template actif par défaut
      const active = promptTemplates.find((t) => t.isActive);
      const target = active || promptTemplates[0];
      selectTemplate(target);
    }
  }, [promptTemplates]);

  const selectTemplate = (template: PromptTemplate) => {
    setSelectedTemplateId(template.id);
    setEditedPrompt(template.prompt);
    setEditedName(template.name);
    setEditedDescription(template.description || '');
    setEditedCampaign(template.campaign || '');
    setPromptMsg(null);
  };

  const selectedTemplate = promptTemplates?.find((t) => t.id === selectedTemplateId);

  // ═══════════════════════════════════════════════════════════
  // Mutations Prompts
  // ═══════════════════════════════════════════════════════════

  const savePromptMutation = useMutation({
    mutationFn: async () => {
      if (!selectedTemplateId) throw new Error('Aucun template sélectionné');
      const res = await api.put(`/api/prompts/${selectedTemplateId}`, {
        name: editedName,
        description: editedDescription || null,
        prompt: editedPrompt,
        campaign: editedCampaign || null,
      });
      return res.data;
    },
    onSuccess: (data) => {
      setPromptMsg({ type: 'success', text: `✓ Prompt "${data.name}" sauvegardé (v${data.version})` });
      queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      setTimeout(() => setPromptMsg(null), 4000);
    },
    onError: (err: any) => {
      setPromptMsg({ type: 'error', text: err.response?.data?.error || 'Erreur lors de la sauvegarde' });
    },
  });

  const activateMutation = useMutation({
    mutationFn: async (id: string) => {
      // Sauvegarder également le contenu en cours d'édition lors de l'activation
      const payload =
        id === selectedTemplateId
          ? {
              name: editedName,
              description: editedDescription || null,
              prompt: editedPrompt,
              campaign: editedCampaign || null,
            }
          : {};
      const res = await api.put(`/api/prompts/${id}/activate`, payload);
      return res.data;
    },
    onSuccess: (data) => {
      setPromptMsg({
        type: 'success',
        text: `✓ Template "${data.template.name}" sauvegardé et activé — tous les autres prompts sont désactivés !`,
      });
      queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      setTimeout(() => setPromptMsg(null), 4000);
    },
    onError: (err: any) => {
      setPromptMsg({ type: 'error', text: err.response?.data?.error || "Erreur lors de l'activation" });
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.put(`/api/prompts/${id}/deactivate`);
      return res.data;
    },
    onSuccess: (data) => {
      const fb = data.activeTemplate?.name
        ? ` — bascule sur "${data.activeTemplate.name}"`
        : '';
      setPromptMsg({
        type: 'success',
        text: `✓ Template "${data.deactivated?.name || ''}" désactivé${fb}.`,
      });
      queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      setTimeout(() => setPromptMsg(null), 4000);
    },
    onError: (err: any) => {
      setPromptMsg({ type: 'error', text: err.response?.data?.error || 'Erreur lors de la désactivation' });
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/api/prompts/${id}/duplicate`);
      return res.data;
    },
    onSuccess: (data) => {
      setPromptMsg({ type: 'success', text: `✓ Template dupliqué : "${data.name}"` });
      queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      selectTemplate(data);
      setTimeout(() => setPromptMsg(null), 4000);
    },
    onError: (err: any) => {
      setPromptMsg({ type: 'error', text: err.response?.data?.error || 'Erreur lors de la duplication' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.delete(`/api/prompts/${id}`);
      return res.data;
    },
    onSuccess: () => {
      setPromptMsg({ type: 'success', text: '✓ Template supprimé' });
      setSelectedTemplateId(null);
      queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      setTimeout(() => setPromptMsg(null), 4000);
    },
    onError: (err: any) => {
      setPromptMsg({ type: 'error', text: err.response?.data?.error || 'Erreur lors de la suppression' });
    },
  });

  const createPromptMutation = useMutation({
    mutationFn: async () => {
      if (!newPromptName.trim()) throw new Error('Le nom est requis');
      const res = await api.post('/api/prompts', {
        name: newPromptName,
        description: newPromptDescription || null,
        campaign: newPromptCampaign || null,
        prompt: editedPrompt || 'Vous êtes un assistant commercial...',
        isActive: false,
      });
      return res.data;
    },
    onSuccess: (data) => {
      setPromptMsg({ type: 'success', text: `✓ Template "${data.name}" créé !` });
      setShowNewPromptForm(false);
      setNewPromptName('');
      setNewPromptDescription('');
      setNewPromptCampaign('');
      queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      selectTemplate(data);
      setTimeout(() => setPromptMsg(null), 4000);
    },
    onError: (err: any) => {
      setPromptMsg({ type: 'error', text: err.response?.data?.error || 'Erreur lors de la création' });
    },
  });

  // ═══════════════════════════════════════════════════════════
  // Gestion & Mutations des Catalogues PDF
  // ═══════════════════════════════════════════════════════════

  const resetCatalogForm = () => {
    setCatalogFile(null);
    setCatalogBase64('');
    setCatalogTitle('');
    setCatalogDescription('');
    setCatalogCategory('general');
    setCatalogTriggerCondition('');
    setCatalogCampaignSlug('');
    setCatalogCaption('');
    setCatalogIsDefault(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setCatalogMsg({ type: 'error', text: 'Veuillez sélectionner un fichier au format PDF valide (.pdf).' });
      return;
    }

    if (file.size > 25 * 1024 * 1024) {
      setCatalogMsg({ type: 'error', text: 'Le fichier dépasse la taille maximale de 25 Mo.' });
      return;
    }

    setCatalogFile(file);
    const cleanName = file.name.replace(/\.pdf$/i, '').replace(/[-_]/g, ' ');
    if (!catalogTitle) {
      setCatalogTitle(cleanName);
    }
    if (!catalogCaption) {
      setCatalogCaption(`📄 Voici notre catalogue officiel : ${cleanName}. N'hésitez pas si vous avez des questions !`);
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      setCatalogBase64(result);
    };
    reader.onerror = () => {
      setCatalogMsg({ type: 'error', text: 'Erreur lors de la lecture du fichier PDF.' });
    };
    reader.readAsDataURL(file);
  };

  const uploadCatalogMutation = useMutation({
    mutationFn: async (payload: {
      title: string;
      description?: string;
      triggerCondition?: string;
      category?: string;
      campaign?: string | null;
      campaignSlug?: string | null;
      caption?: string;
      isDefault?: boolean;
      fileName: string;
      fileBase64: string;
      pdfBase64: string;
    }) => {
      const res = await api.post('/api/catalogues/upload', payload);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalogues'] });
      queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      setCatalogMsg({ type: 'success', text: "✓ Catalogue importé avec succès ! L'IA en dispose immédiatement." });
      setShowCatalogModal(false);
      resetCatalogForm();
      setTimeout(() => setCatalogMsg(null), 5000);
    },
    onError: (err: any) => {
      setCatalogMsg({
        type: 'error',
        text: err.response?.data?.error || err.message || "Erreur lors de l'importation du catalogue",
      });
    },
  });

  const deleteCatalogMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.delete(`/api/catalogues/${id}`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalogues'] });
      queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      setCatalogMsg({ type: 'success', text: '✓ Catalogue supprimé avec succès.' });
      setTimeout(() => setCatalogMsg(null), 4000);
    },
    onError: (err: any) => {
      setCatalogMsg({
        type: 'error',
        text: err.response?.data?.error || 'Erreur lors de la suppression',
      });
    },
  });

  const setDefaultCatalogMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.patch(`/api/catalogues/${id}/default`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalogues'] });
      queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      setCatalogMsg({ type: 'success', text: '✓ Catalogue principal par défaut mis à jour.' });
      setTimeout(() => setCatalogMsg(null), 4000);
    },
    onError: (err: any) => {
      setCatalogMsg({
        type: 'error',
        text: err.response?.data?.error || 'Erreur lors de la mise à jour',
      });
    },
  });

  const handleSubmitCatalog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!catalogFile || !catalogBase64) {
      setCatalogMsg({ type: 'error', text: 'Veuillez sélectionner un fichier PDF à importer.' });
      return;
    }
    if (!catalogTitle.trim()) {
      setCatalogMsg({ type: 'error', text: 'Veuillez renseigner un titre pour le catalogue.' });
      return;
    }

    uploadCatalogMutation.mutate({
      title: catalogTitle.trim(),
      description: catalogDescription.trim() || undefined,
      triggerCondition: catalogTriggerCondition.trim() || undefined,
      category: catalogCategory,
      campaign: catalogCampaignSlug ? catalogCampaignSlug : null,
      campaignSlug: catalogCampaignSlug ? catalogCampaignSlug : null,
      caption: catalogCaption.trim() || undefined,
      isDefault: catalogIsDefault,
      fileName: catalogFile.name,
      fileBase64: catalogBase64,
      pdfBase64: catalogBase64,
    });
  };

  // ═══════════════════════════════════════════════════════════
  // Handlers WhatsApp
  // ═══════════════════════════════════════════════════════════

  const handleConnectWhatsApp = async () => {
    setWaConnecting(true);
    setWaError(null);
    try {
      const res = await api.post('/api/whatsapp/connect');
      if (res.data?.base64 || res.data?.qrcode) {
        setWaQrData({
          qrcode: res.data.qrcode,
          base64: res.data.base64,
        });
      } else if (res.data?.state === 'open') {
        await refetchWa();
      } else {
        setWaError(res.data?.message || 'Impossible de récupérer le QR Code');
      }
    } catch (err: any) {
      setWaError(err.response?.data?.message || 'Erreur lors de la connexion à Evolution API');
    } finally {
      setWaConnecting(false);
    }
  };

  const handleDisconnectWhatsApp = async () => {
    if (!window.confirm('Voulez-vous vraiment déconnecter ce compte WhatsApp ?')) return;
    try {
      await api.post('/api/whatsapp/disconnect');
      setWaQrData(null);
      await refetchWa();
    } catch (err: any) {
      setWaError(err.response?.data?.message || 'Erreur lors de la déconnexion');
    }
  };

  const handleFixWebhook = async () => {
    setFixingWebhook(true);
    setWebhookMsg(null);
    try {
      const res = await api.post('/api/whatsapp/fix-webhook');
      setWebhookMsg(res.data?.message || 'Webhook reconfiguré');
    } catch (err: any) {
      setWebhookMsg('Erreur: ' + (err.response?.data?.message || err.message));
    } finally {
      setFixingWebhook(false);
      setTimeout(() => setWebhookMsg(null), 5000);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserMsg(null);
    setCreatingUser(true);

    try {
      await api.post('/api/users', {
        name,
        email,
        password,
        role,
        closerSegment,
        customCommissionRate: customCommissionRate.trim() !== '' ? Number(customCommissionRate) : null,
        specialtyOffers: specialtyOffers
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setUserMsg({ type: 'success', text: `Session Closer "${name}" (${email}) créée avec succès !` });
      setName('');
      setEmail('');
      setPassword('');
      setCloserSegment('GENERAL');
      setCustomCommissionRate('');
      setSpecialtyOffers('');
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['closers-list'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers-settings'] });
    } catch (err: any) {
      setUserMsg({
        type: 'error',
        text: err.response?.data?.error || 'Erreur lors de la création du compte',
      });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleSaveClosingConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingClosingConfig(true);
    setClosingConfigMsg(null);
    try {
      const parsedRate = parseFloat(defaultCommissionInput);
      const res = await api.put('/api/settings/closing', {
        defaultCommissionRate: isNaN(parsedRate) ? 5 : parsedRate,
        autoAssignEnabled: autoAssignInput,
        assignmentMode: assignmentModeInput,
        recalculateExistingCommissions: recalcCommissions,
      });
      setClosingConfigMsg({
        type: 'success',
        text: `✓ ${res.data.message} (Taux global : ${res.data.config.defaultCommissionRate}%)`,
      });
      queryClient.invalidateQueries({ queryKey: ['settings-closing'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers-settings'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers'] });
      queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
    } catch (err: any) {
      setClosingConfigMsg({
        type: 'error',
        text: err.response?.data?.error || 'Erreur lors de la sauvegarde des commissions.',
      });
    } finally {
      setSavingClosingConfig(false);
    }
  };

  const handleDistributeNow = async () => {
    setDistributingLeads(true);
    setClosingConfigMsg(null);
    try {
      const res = await api.post('/api/leads/distribute-round-robin');
      setClosingConfigMsg({
        type: 'success',
        text:
          res.data.assignedCount > 0
            ? `✓ ${res.data.assignedCount} prospect(s) attribué(s) à tour de rôle entre ${res.data.closersCount} closer(s) actif(s).`
            : 'Tous les prospects sont déjà attribués à un closer.',
      });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers-settings'] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    } catch (err: any) {
      setClosingConfigMsg({
        type: 'error',
        text: err.response?.data?.error || "Erreur lors de l'attribution automatique.",
      });
    } finally {
      setDistributingLeads(false);
    }
  };

  const handleToggleUserActive = async (u: any) => {
    try {
      await api.patch(`/api/users/${u.id}`, { isActive: !u.isActive });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['closers-list'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers-settings'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur mise à jour');
    }
  };

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    try {
      await api.patch(`/api/users/${editingUser.id}`, {
        name: editingUser.name,
        email: editingUser.email,
        role: editingUser.role,
        closerSegment: editUserSegment,
        password: editUserPassword.trim() || undefined,
        customCommissionRate: editUserRate.trim() === '' ? null : Number(editUserRate),
        specialtyOffers: editUserOffers
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setEditingUser(null);
      setEditUserPassword('');
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['closers-list'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers-settings'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur modification compte');
    }
  };

  const handleDeleteUser = async (u: any) => {
    if (!window.confirm(`Supprimer le compte "${u.name}" (${u.email}) ? Ses prospects seront désassignés.`)) return;
    try {
      await api.delete(`/api/users/${u.id}`);
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['closers-list'] });
      queryClient.invalidateQueries({ queryKey: ['stats-closers-settings'] });
    } catch (err: any) {
      alert(err.response?.data?.error || 'Erreur suppression');
    }
  };

  const handleCopyPrompt = () => {
    if (editedPrompt) {
      navigator.clipboard.writeText(editedPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6 sm:space-y-8">
      {/* En-tête */}
      <div>
        <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-3">
          <Shield className="w-6 h-6 text-emerald-400 shrink-0" />
          <span>Paramètres & Diagnostic Système</span>
        </h1>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          Liaison WhatsApp, éditeur de prompts IA, surveillance des connecteurs et gestion des conseillers.
        </p>
      </div>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION : Gestion Connexion WhatsApp                   */}
      {/* ═══════════════════════════════════════════════════════ */}
      <div className="glass-panel p-5 sm:p-6 rounded-2xl border border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <span>Instance WhatsApp (Evolution API)</span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    waStatus?.connected
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                      : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  {waStatus?.connected ? 'Connecté 🟢' : 'Déconnecté 🔴'}
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Instance : <code className="text-slate-300 font-bold">{waStatus?.instanceName || 'ict-main'}</code>{' '}
                {waStatus?.phone ? `• Numéro : ${waStatus.phone}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => refetchWa()}
              className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors"
              title="Vérifier le statut"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              onClick={handleFixWebhook}
              disabled={fixingWebhook}
              className="flex items-center gap-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 px-3 py-2 rounded-xl text-xs font-semibold transition-colors"
              title="Réparer le webhook (utile après reconnexion)"
            >
              {fixingWebhook ? <RotateCw className="w-4 h-4 animate-spin" /> : <Wrench className="w-4 h-4" />}
              <span>{fixingWebhook ? '...' : 'Réparer Webhook'}</span>
            </button>
            {waStatus?.connected ? (
              <button
                onClick={handleDisconnectWhatsApp}
                className="flex items-center gap-1.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 px-3 py-2 rounded-xl text-xs font-semibold transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>Déconnecter</span>
              </button>
            ) : (
              <button
                onClick={handleConnectWhatsApp}
                disabled={waConnecting}
                className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-lg shadow-emerald-500/20"
              >
                {waConnecting ? <RotateCw className="w-4 h-4 animate-spin" /> : <QrCode className="w-4 h-4" />}
                <span>{waConnecting ? 'Génération...' : 'Scanner le QR Code'}</span>
              </button>
            )}
          </div>
        </div>

        {waError && (
          <div className="p-3 bg-rose-500/15 border border-rose-500/30 text-rose-300 rounded-xl text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{waError}</span>
          </div>
        )}

        {webhookMsg && (
          <div className="p-3 bg-amber-500/15 border border-amber-500/30 text-amber-300 rounded-xl text-xs flex items-center gap-2">
            <Wrench className="w-4 h-4 shrink-0" />
            <span>{webhookMsg}</span>
          </div>
        )}

        {/* Affichage direct du QR Code dans la page */}
        {!waStatus?.connected && waQrData?.base64 && (
          <div className="p-4 sm:p-6 bg-slate-900/80 rounded-2xl border border-emerald-500/30 text-center space-y-4 animate-in fade-in duration-300">
            <div className="p-3 bg-white rounded-2xl inline-block shadow-2xl">
              <img
                src={waQrData.base64}
                alt="QR Code WhatsApp"
                className="w-48 h-48 sm:w-56 sm:h-56 mx-auto object-contain"
              />
            </div>
            <div className="space-y-1 text-xs text-slate-300 max-w-md mx-auto">
              <p className="font-bold text-emerald-400">Instructions de connexion :</p>
              <p className="text-slate-400">1. Ouvrez l'application WhatsApp sur votre téléphone.</p>
              <p className="text-slate-400">2. Allez dans Réglages / Paramètres ➔ Appareils connectés.</p>
              <p className="text-slate-400">3. Appuyez sur <strong>Connecter un appareil</strong> et scannez ce code.</p>
            </div>
            <div className="flex items-center justify-center gap-2 text-xs text-amber-400 font-medium">
              <RotateCw className="w-3.5 h-3.5 animate-spin" />
              <span>Attente du scan WhatsApp (actualisation automatique dès connexion)...</span>
            </div>
          </div>
        )}
      </div>

      {/* Cartes de Santé / Diagnostics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Base de données */}
        <div className="glass-panel p-4 sm:p-5 rounded-2xl border border-slate-800 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold text-slate-300">Base de données</span>
            <Server className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>
            <span className="text-sm font-extrabold text-white">
              {loadingHealth ? '...' : health?.database?.status === 'healthy' ? 'Connectée' : 'Erreur'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 truncate">{health?.database?.type}</p>
        </div>

        {/* Evolution API (WhatsApp) */}
        <div className="glass-panel p-4 sm:p-5 rounded-2xl border border-slate-800 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold text-slate-300">Evolution API</span>
            <Smartphone className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                waStatus?.connected ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            ></span>
            <span className="text-sm font-extrabold text-white">
              {waStatus?.connected ? 'Prêt & Connecté' : 'En ligne (Non lié)'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 truncate">Instance : {health?.evolutionApi?.instance}</p>
        </div>

        {/* HubSpot CRM */}
        <div className="glass-panel p-4 sm:p-5 rounded-2xl border border-slate-800 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold text-slate-300">HubSpot CRM</span>
            <span className="text-[10px] text-amber-400 font-mono">Contacts & Deals</span>
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                health?.hubspot?.status === 'connected' ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            ></span>
            <span className="text-sm font-extrabold text-white">
              {loadingHealth
                ? '...'
                : health?.hubspot?.status === 'connected'
                ? 'Actif'
                : 'Mode Démo/Local'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 truncate">Pipeline: {health?.hubspot?.pipelineId}</p>
        </div>

        {/* Moteur IA */}
        <div className="glass-panel p-4 sm:p-5 rounded-2xl border border-slate-800 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold text-slate-300">Moteur IA</span>
            <Cpu className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                health?.ai?.configured ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            ></span>
            <span className="text-sm font-extrabold text-white">
              {loadingHealth ? '...' : health?.ai?.configured ? 'Connecté (IA)' : 'Mode Secours'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 truncate">{health?.ai?.provider}</p>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION : Configuration Clé API Google Gemini & IA     */}
      {/* ═══════════════════════════════════════════════════════ */}
      <div className="glass-panel p-4 sm:p-6 rounded-2xl border border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-white">
                  Clé API Google Gemini & Modèle IA
                </h2>
                {aiConfig?.hasGeminiKey ? (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-semibold">
                    Clé active : {aiConfig.maskedGeminiKey}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[11px] font-semibold">
                    Aucune clé Gemini configurée
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                Changez la clé API Gemini directement depuis l'interface. Elle est sauvegardée en base de données et appliquée immédiatement sans redémarrer WhatsApp.
              </p>
            </div>
          </div>
        </div>

        {aiConfigMsg && (
          <div
            className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
              aiConfigMsg.type === 'success'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
            }`}
          >
            {aiConfigMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{aiConfigMsg.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Nouvelle Clé API Google Gemini (<code className="text-emerald-400">GEMINI_API_KEY</code>)
            </label>
            <div className="relative">
              <input
                type={showGeminiKey ? 'text' : 'password'}
                value={geminiApiKeyInput}
                onChange={(e) => setGeminiApiKeyInput(e.target.value)}
                placeholder={
                  aiConfig?.hasGeminiKey
                    ? `Clé actuelle : ${aiConfig.maskedGeminiKey} (collez une nouvelle clé pour la remplacer)`
                    : 'Collez votre clé AIzaSy...'
                }
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 pr-20 text-xs sm:text-sm text-white font-mono focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={() => setShowGeminiKey(!showGeminiKey)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400 hover:text-white px-2 py-1 rounded bg-slate-800/80"
              >
                {showGeminiKey ? 'Masquer' : 'Afficher'}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Modèle Gemini principal
            </label>
            <select
              value={geminiModelInput}
              onChange={(e) => setGeminiModelInput(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Recommandé Google AI Studio)</option>
              <option value="gemini-3.8-flash">gemini-3.8-flash (Gemini 3.8 Flash — Dernière génération)</option>
              <option value="gemini-3.6-flash">gemini-3.6-flash (Gemini 3.6 Flash — Rapide & Polyvalent)</option>
              <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Gemini 3.1 Flash-Lite)</option>
              <option value="gemini-3.1-pro-preview">gemini-3.1-pro-preview (Gemini 3.1 Pro)</option>
              <option value="gemini-omni-1.2-flash">gemini-omni-1.2-flash (Gemini Omni Flash)</option>
              <option value="gemini-flash-latest">gemini-flash-latest (Auto-alias Google)</option>
              <option value="gemini-2.5-flash">gemini-2.5-flash (Ancien compte uniquement)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => testGeminiMutation.mutate()}
            disabled={testGeminiMutation.isPending}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50"
          >
            {testGeminiMutation.isPending ? (
              <RotateCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Zap className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>{testGeminiMutation.isPending ? 'Test en cours...' : 'Tester la clé en direct'}</span>
          </button>

          <button
            type="button"
            onClick={() => saveAiConfigMutation.mutate()}
            disabled={saveAiConfigMutation.isPending}
            className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-lg shadow-emerald-500/20 disabled:opacity-50"
          >
            {saveAiConfigMutation.isPending ? (
              <RotateCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>{saveAiConfigMutation.isPending ? 'Enregistrement...' : 'Enregistrer & Activer la clé'}</span>
          </button>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION : Éditeur de Prompts & Templates               */}
      {/* ═══════════════════════════════════════════════════════ */}
      <div className="glass-panel p-4 sm:p-6 rounded-2xl border border-slate-800 space-y-4">
        {/* Header éditeur */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-violet-500/20 text-violet-400 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                Éditeur de Prompts & Templates de Campagne
              </h2>
              <p className="text-xs text-slate-400">
                Éditez le prompt système, créez des variantes pour vos campagnes et activez celui que le bot utilise.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setShowNewPromptForm(!showNewPromptForm)}
              className="flex items-center gap-1.5 bg-violet-500/20 hover:bg-violet-500/30 text-violet-300 border border-violet-500/40 px-3 py-2 rounded-xl text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Nouveau Template</span>
            </button>
          </div>
        </div>

        {/* Message de retour */}
        {promptMsg && (
          <div
            className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
              promptMsg.type === 'success'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
            }`}
          >
            {promptMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{promptMsg.text}</span>
          </div>
        )}

        {/* Formulaire nouveau template */}
        {showNewPromptForm && (
          <div className="p-4 bg-slate-900/80 rounded-xl border border-violet-500/30 space-y-3 animate-in fade-in duration-200">
            <h3 className="text-xs font-bold text-violet-300 uppercase tracking-wider flex items-center gap-2">
              <FileText className="w-4 h-4" />
              Créer un nouveau template
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Nom du template *</label>
                <input
                  type="text"
                  placeholder="Ex: Campagne Facebook Kribi"
                  value={newPromptName}
                  onChange={(e) => setNewPromptName(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-violet-500 transition-colors"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Description</label>
                <input
                  type="text"
                  placeholder="Prompt adapté aux prospects venant de FB"
                  value={newPromptDescription}
                  onChange={(e) => setNewPromptDescription(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-violet-500 transition-colors"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Campagne associée</label>
                <input
                  type="text"
                  placeholder="Ex: campagne_facebook_kribi"
                  value={newPromptCampaign}
                  onChange={(e) => setNewPromptCampaign(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-violet-500 transition-colors"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => createPromptMutation.mutate()}
                disabled={createPromptMutation.isPending || !newPromptName.trim()}
                className="flex items-center gap-1.5 bg-violet-500 hover:bg-violet-400 text-white px-4 py-2 rounded-xl text-xs font-bold transition-colors disabled:opacity-50 shadow-lg shadow-violet-500/20"
              >
                {createPromptMutation.isPending ? <RotateCw className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                <span>Créer</span>
              </button>
              <button
                onClick={() => setShowNewPromptForm(false)}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs transition-colors"
              >
                Annuler
              </button>
            </div>
          </div>
        )}

        {/* Sélecteur de template */}
        <div className="flex flex-col sm:flex-row gap-3">
          {/* Liste des templates (sidebar) */}
          <div className="sm:w-72 shrink-0 space-y-1.5 max-h-[500px] overflow-y-auto pr-1">
            <p className="text-[10px] text-slate-500 uppercase tracking-wider font-bold px-2 pb-1 flex items-center gap-1.5">
              <Layers className="w-3 h-3" />
              Templates ({promptTemplates?.length || 0})
            </p>
            {loadingPrompts ? (
              <div className="text-xs text-slate-500 px-2">Chargement...</div>
            ) : (
              promptTemplates?.map((template) => (
                <button
                  key={template.id}
                  onClick={() => selectTemplate(template)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-all ${
                    selectedTemplateId === template.id
                      ? 'bg-violet-500/20 border border-violet-500/40 text-white'
                      : 'bg-slate-900/50 hover:bg-slate-800 border border-transparent text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">{template.name}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {template.isActive && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-400 border border-emerald-500/30">
                          ACTIF
                        </span>
                      )}
                      {template.isDefault && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-blue-500/25 text-blue-400 border border-blue-500/30">
                          DEF
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-[10px] text-slate-500 font-mono">v{template.version}</span>
                    {template.campaign && (
                      <span className="text-[10px] text-amber-400/80 flex items-center gap-0.5">
                        <Tag className="w-2.5 h-2.5" />
                        {template.campaign}
                      </span>
                    )}
                  </div>
                  {template.description && (
                    <p className="text-[10px] text-slate-500 mt-0.5 truncate">{template.description}</p>
                  )}
                </button>
              ))
            )}
          </div>

          {/* Éditeur de prompt */}
          <div className="flex-1 space-y-3 min-w-0">
            {selectedTemplate ? (
              <>
                {/* Champs méta du template */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Nom du template</label>
                    <input
                      type="text"
                      value={editedName}
                      onChange={(e) => setEditedName(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-violet-500 transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Description</label>
                    <input
                      type="text"
                      value={editedDescription}
                      onChange={(e) => setEditedDescription(e.target.value)}
                      placeholder="Description courte..."
                      className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-violet-500 transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1 flex items-center gap-1">
                      <Tag className="w-3 h-3 text-amber-400" />
                      Campagne associée
                    </label>
                    <input
                      type="text"
                      value={editedCampaign}
                      onChange={(e) => setEditedCampaign(e.target.value)}
                      placeholder="campagne_facebook_ads"
                      className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-violet-500 transition-colors"
                    />
                  </div>
                </div>

                {/* Textarea du prompt */}
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1 flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <FileText className="w-3 h-3" />
                      Contenu du Prompt Système
                    </span>
                    <span className="font-mono text-slate-500">
                      {editedPrompt.length} caractères
                    </span>
                  </label>
                  <textarea
                    value={editedPrompt}
                    onChange={(e) => setEditedPrompt(e.target.value)}
                    rows={16}
                    className="w-full bg-[#0b141a] border border-slate-700/80 rounded-xl px-4 py-3 text-xs text-slate-200 font-mono leading-relaxed focus:outline-none focus:border-violet-500 transition-colors resize-y"
                    placeholder="Écrivez le prompt système ici..."
                  />
                </div>

                {/* Barre d'actions */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {/* Sauvegarder */}
                  <button
                    onClick={() => savePromptMutation.mutate()}
                    disabled={savePromptMutation.isPending}
                    className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-lg shadow-emerald-500/20 disabled:opacity-50"
                  >
                    {savePromptMutation.isPending ? <RotateCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span>Sauvegarder</span>
                  </button>

                  {/* Activer / Désactiver */}
                  {!selectedTemplate.isActive ? (
                    <button
                      onClick={() => activateMutation.mutate(selectedTemplate.id)}
                      disabled={activateMutation.isPending}
                      className="flex items-center gap-1.5 bg-violet-500 hover:bg-violet-400 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition-colors disabled:opacity-50 shadow-lg shadow-violet-500/20"
                    >
                      {activateMutation.isPending ? <RotateCw className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                      <span>Sauvegarder & Activer ce prompt</span>
                    </button>
                  ) : (
                    (promptTemplates?.length || 0) > 1 && (
                      <button
                        onClick={() => deactivateMutation.mutate(selectedTemplate.id)}
                        disabled={deactivateMutation.isPending}
                        className="flex items-center gap-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 px-3 py-2 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50"
                      >
                        {deactivateMutation.isPending ? <RotateCw className="w-4 h-4 animate-spin" /> : <XCircle className="w-4 h-4" />}
                        <span>Désactiver ce prompt</span>
                      </button>
                    )
                  )}

                  {/* Dupliquer */}
                  <button
                    onClick={() => duplicateMutation.mutate(selectedTemplate.id)}
                    disabled={duplicateMutation.isPending}
                    className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-2 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 border border-slate-700"
                  >
                    {duplicateMutation.isPending ? <RotateCw className="w-4 h-4 animate-spin" /> : <CopyPlus className="w-4 h-4" />}
                    <span>Dupliquer</span>
                  </button>

                  {/* Copier */}
                  <button
                    onClick={handleCopyPrompt}
                    className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-2 rounded-xl text-xs font-semibold transition-colors border border-slate-700"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    <span>{copied ? 'Copié !' : 'Copier'}</span>
                  </button>

                  {/* Supprimer */}
                  {!selectedTemplate.isDefault && (
                    <button
                      onClick={() => {
                        if (window.confirm(`Supprimer le template "${selectedTemplate.name}" ? Cette action est irréversible.`)) {
                          deleteMutation.mutate(selectedTemplate.id);
                        }
                      }}
                      disabled={deleteMutation.isPending}
                      className="flex items-center gap-1.5 bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 px-3 py-2 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 ml-auto"
                    >
                      {deleteMutation.isPending ? <RotateCw className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                      <span>Supprimer</span>
                    </button>
                  )}
                </div>

                {/* Info version */}
                <div className="flex items-center gap-4 text-[10px] text-slate-500 pt-1">
                  <span>Version : <code className="text-violet-400 font-bold">{selectedTemplate.version}</code></span>
                  <span>Slug : <code className="text-slate-400">{selectedTemplate.slug}</code></span>
                  {selectedTemplate.isActive && (
                    <span className="text-emerald-400 font-bold flex items-center gap-1">
                      <Zap className="w-3 h-3" /> Ce template est actuellement utilisé par le bot
                    </span>
                  )}
                </div>

                {/* Liaison intelligente avec les Catalogues PDF */}
                <div className="mt-3 p-3 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-bold text-white">
                      <Sparkles className="w-4 h-4 text-emerald-400" />
                      <span>
                        Catalogues connectés à ce prompt (
                        {(catalogues as CatalogItem[] | undefined)?.filter(
                          (c) =>
                            !c.campaignSlug ||
                            c.campaignSlug === selectedTemplate.slug ||
                            c.campaignSlug === selectedTemplate.campaign
                        )?.length || 0}
                        )
                      </span>
                    </div>
                    <span className="text-[10px] text-emerald-400 font-semibold bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                      Synchronisé en direct avec l'IA
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    L'IA sait exactement quels catalogues sont disponibles. Dès qu'un prospect montre un intérêt, elle choisira le catalogue le plus approprié selon vos règles.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {(catalogues as CatalogItem[] | undefined)
                      ?.filter(
                        (c) =>
                          !c.campaignSlug ||
                          c.campaignSlug === selectedTemplate.slug ||
                          c.campaignSlug === selectedTemplate.campaign
                      )
                      .map((c) => (
                        <div key={c.id} className="p-2 rounded-lg bg-slate-950/60 border border-slate-800/80 flex items-start gap-2">
                          <FileText className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-slate-200 truncate">{c.title}</span>
                              {c.isDefault && (
                                <span className="text-[9px] bg-amber-500/20 text-amber-300 px-1.5 py-0.5 rounded font-bold shrink-0">
                                  ⭐ Par défaut
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-emerald-400/90 truncate mt-0.5">
                              🎯 {c.triggerCondition || 'Sur demande générale du catalogue'}
                            </p>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-center h-64 text-slate-500 text-sm">
                <div className="text-center space-y-2">
                  <FileText className="w-8 h-8 mx-auto opacity-30" />
                  <p>Sélectionnez un template dans la liste</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION : Catalogues & Brochures PDF                   */}
      {/* ═══════════════════════════════════════════════════════ */}
      <div className="glass-panel p-5 sm:p-6 rounded-2xl border border-slate-800 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <span>Catalogues & Brochures PDF (Envoi WhatsApp)</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  {catalogues?.length || 0} Disponibles
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Gérez en toute autonomie vos catalogues PDF. L'IA les analyse et les propose automatiquement aux prospects selon vos règles.
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              resetCatalogForm();
              setShowCatalogModal(true);
            }}
            className="flex items-center gap-2 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-bold px-4 py-2 rounded-xl text-xs transition-all shadow-lg shadow-emerald-500/20 shrink-0"
          >
            <FileUp className="w-4 h-4" />
            <span>+ Importer un Catalogue ou une Brochure PDF</span>
          </button>
        </div>

        {/* Message d'état Catalogue */}
        {catalogMsg && (
          <div
            className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
              catalogMsg.type === 'success'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
            }`}
          >
            {catalogMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{catalogMsg.text}</span>
          </div>
        )}

        {/* Modal d'importation de catalogue */}
        {showCatalogModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="w-full max-w-2xl bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
              {/* Modal Header */}
              <div className="p-5 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                    <FileUp className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-white">Importer un Catalogue ou une Brochure PDF</h3>
                    <p className="text-xs text-slate-400">
                      Ajoutez un PDF officiel et définissez la règle pour que le bot sache quand le proposer.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setShowCatalogModal(false);
                    resetCatalogForm();
                  }}
                  className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Form */}
              <form onSubmit={handleSubmitCatalog} className="p-5 space-y-4 overflow-y-auto">
                {/* Fichier PDF */}
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Fichier PDF à importer <span className="text-rose-400">*</span>
                  </label>
                  <div
                    className={`border-2 border-dashed rounded-xl p-5 text-center transition-colors ${
                      catalogFile
                        ? 'border-emerald-500/60 bg-emerald-500/5'
                        : 'border-slate-700 hover:border-slate-600 bg-slate-950/40'
                    }`}
                  >
                    {catalogFile ? (
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 text-left min-w-0">
                          <div className="w-10 h-10 rounded-lg bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0">
                            <FileText className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate max-w-[280px] sm:max-w-md">{catalogFile.name}</p>
                            <p className="text-[10px] text-slate-400">
                              Taille : {Math.round(catalogFile.size / 1024)} Ko • Fichier PDF prêt à l'envoi
                            </p>
                          </div>
                        </div>
                        <label className="cursor-pointer text-xs font-bold text-emerald-400 hover:text-emerald-300 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-lg border border-slate-700 shrink-0">
                          Changer
                          <input
                            type="file"
                            accept="application/pdf"
                            className="hidden"
                            onChange={handleFileChange}
                          />
                        </label>
                      </div>
                    ) : (
                      <label className="cursor-pointer flex flex-col items-center justify-center space-y-2 py-3">
                        <div className="w-12 h-12 rounded-xl bg-slate-800 flex items-center justify-center text-slate-400">
                          <Upload className="w-6 h-6" />
                        </div>
                        <div className="text-xs text-slate-300">
                          <span className="font-bold text-emerald-400 hover:underline">Cliquez pour choisir votre PDF</span> ou glissez-le ici
                        </div>
                        <p className="text-[10px] text-slate-500">Format PDF uniquement • Taille maximum : 25 Mo</p>
                        <input
                          type="file"
                          accept="application/pdf"
                          className="hidden"
                          onChange={handleFileChange}
                        />
                      </label>
                    )}
                  </div>
                </div>

                {/* Titre */}
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Titre convivial du document <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Catalogue Officiel Formations 2026, Brochure Métiers du Numérique..."
                    value={catalogTitle}
                    onChange={(e) => setCatalogTitle(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Nom clair et vendeur qui sera présenté au prospect.
                  </p>
                </div>

                {/* Quand l'Agent IA doit-il le proposer ? */}
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Quand l'Agent IA doit-il proposer ce catalogue ?</span>
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Ex: Proposer ce catalogue dès que le prospect demande les formations en informatique, programmation ou s'interroge sur les tarifs généraux."
                    value={catalogTriggerCondition}
                    onChange={(e) => setCatalogTriggerCondition(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                  <p className="text-[10px] text-emerald-400/90 mt-1 flex items-center gap-1">
                    🎯 L'IA lit directement cette consigne pour décider d'envoyer ou non ce document précis.
                  </p>
                </div>

                {/* Catégorie & Campagne */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">Catégorie</label>
                    <select
                      value={catalogCategory}
                      onChange={(e) => setCatalogCategory(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                    >
                      <option value="general">Général (Tous programmes)</option>
                      <option value="tech">Technologies & Informatique</option>
                      <option value="business">Management & Entreprise</option>
                      <option value="sante">Santé & Médical</option>
                      <option value="langues">Langues & Certifications</option>
                      <option value="autre">Autre spécialité</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">Campagne / Prompt associé</label>
                    <select
                      value={catalogCampaignSlug}
                      onChange={(e) => setCatalogCampaignSlug(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                    >
                      <option value="">Tous les prompts (Général)</option>
                      {promptTemplates?.map((t) => (
                        <option key={t.id} value={t.campaign || t.slug}>
                          {t.name} ({t.campaign || t.slug})
                        </option>
                      ))}
                    </select>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Associez ce document à une campagne précise ou laissez pour tous.
                    </p>
                  </div>
                </div>

                {/* Légende WhatsApp */}
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Message d'accompagnement WhatsApp (Légende du PDF)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: 📄 Voici notre catalogue officiel ICT. N'hésitez pas si vous avez des questions !"
                    value={catalogCaption}
                    onChange={(e) => setCatalogCaption(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Ce texte accompagne directement le fichier PDF dans la bulle WhatsApp du prospect.
                  </p>
                </div>

                {/* Définir par défaut */}
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="catIsDefault"
                    checked={catalogIsDefault}
                    onChange={(e) => setCatalogIsDefault(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-950 text-emerald-500 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                  />
                  <label htmlFor="catIsDefault" className="text-xs text-slate-300 font-medium cursor-pointer">
                    Définir comme catalogue principal par défaut (envoyé si aucune règle spécifique ne correspond)
                  </label>
                </div>

                {/* Footer Actions */}
                <div className="pt-4 border-t border-slate-800 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCatalogModal(false);
                      resetCatalogForm();
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={!catalogFile || !catalogTitle.trim() || uploadCatalogMutation.isPending}
                    className="flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-lg shadow-emerald-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {uploadCatalogMutation.isPending ? (
                      <>
                        <RotateCw className="w-4 h-4 animate-spin" />
                        <span>Enregistrement du PDF...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4" />
                        <span>Enregistrer & Mettre à disposition du Bot</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Grille des catalogues */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {loadingCatalogues ? (
            <div className="col-span-2 text-center text-xs text-slate-500 py-6">
              Chargement des catalogues...
            </div>
          ) : catalogues?.length === 0 ? (
            <div className="col-span-2 text-center text-xs text-slate-500 py-10 border border-dashed border-slate-800 rounded-xl space-y-2">
              <FileText className="w-8 h-8 mx-auto opacity-30 text-slate-400" />
              <p className="text-slate-400 font-medium">Aucun catalogue ou brochure disponible.</p>
              <p className="text-[11px] text-slate-500">Cliquez sur le bouton ci-dessus pour importer votre premier document PDF.</p>
            </div>
          ) : (
            catalogues?.map((cat: any) => (
              <div
                key={cat.id}
                className={`p-4 rounded-xl bg-slate-900/70 border transition-all flex flex-col justify-between space-y-3 ${
                  cat.isDefault
                    ? 'border-amber-500/40 shadow-sm shadow-amber-500/5'
                    : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {cat.isDefault && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                          <Star className="w-3 h-3 fill-amber-300" />
                          <span>Par défaut</span>
                        </span>
                      )}
                      <span
                        className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md ${
                          cat.category === 'general'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : 'bg-teal-500/20 text-teal-300 border border-teal-500/30'
                        }`}
                      >
                        {cat.category === 'general' ? 'Catalogue Principal' : `Brochure ${cat.category}`}
                      </span>
                      {cat.campaignSlug && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-violet-500/20 text-violet-300 border border-violet-500/30">
                          Campagne : {cat.campaignSlug}
                        </span>
                      )}
                      {cat.fileSize && (
                        <span className="text-[10px] text-slate-500">
                          {Math.round(cat.fileSize / 1024)} Ko
                        </span>
                      )}
                    </div>
                  </div>

                  <h3 className="text-xs sm:text-sm font-bold text-white line-clamp-1">{cat.title}</h3>

                  {/* Règle IA */}
                  <div className="p-2.5 rounded-lg bg-emerald-500/5 border border-emerald-500/20 text-[11px] text-slate-300">
                    <div className="flex items-center gap-1.5 font-semibold text-emerald-400 text-[10px] uppercase tracking-wider mb-0.5">
                      <Sparkles className="w-3 h-3" />
                      <span>Quand le bot le propose :</span>
                    </div>
                    <p className="text-slate-300 text-[11px] leading-relaxed">
                      {cat.triggerCondition || cat.description || "Proposé lorsque le client demande des informations générales ou le catalogue des programmes."}
                    </p>
                  </div>

                  {/* Légende WhatsApp */}
                  {cat.caption && (
                    <div className="p-2 rounded-lg bg-slate-950/60 border border-slate-800/80 text-[11px] text-slate-400">
                      <span className="text-[10px] font-semibold text-slate-500 block mb-0.5">Légende WhatsApp :</span>
                      <p className="italic text-slate-300 truncate">"{cat.caption}"</p>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs">
                  <span className="text-[10px] font-mono text-slate-400 truncate max-w-[150px]" title={cat.fileName}>
                    {cat.fileName}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={cat.publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white font-medium text-xs flex items-center gap-1 transition-colors border border-slate-700"
                      title="Ouvrir le fichier PDF dans un nouvel onglet"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Consulter</span>
                    </a>

                    {!cat.isDefault && (
                      <button
                        onClick={() => setDefaultCatalogMutation.mutate(cat.id)}
                        disabled={setDefaultCatalogMutation.isPending}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 font-medium text-xs flex items-center gap-1 transition-colors border border-amber-500/30"
                        title="Définir ce catalogue comme catalogue principal par défaut"
                      >
                        <Star className="w-3.5 h-3.5" />
                        <span>Par défaut</span>
                      </button>
                    )}

                    <button
                      onClick={() => {
                        if (window.confirm(`Supprimer définitivement le catalogue "${cat.title}" ?`)) {
                          deleteCatalogMutation.mutate(cat.id);
                        }
                      }}
                      disabled={deleteCatalogMutation.isPending}
                      className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 hover:text-rose-300 transition-colors border border-rose-500/30"
                      title="Supprimer ce catalogue"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-xs text-slate-300 flex items-start gap-2.5">
          <Sparkles className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-emerald-300">Fonctionnement intelligent de l'Agent IA :</p>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Dès que vous ajoutez ou modifiez un catalogue ici, l'IA adapte automatiquement son raisonnement. Lorsqu'un prospect converse sur WhatsApp et demande un programme ou confirme son accord, le bot lui annonce le document puis expédie automatiquement le PDF dans la foulée. Vos conseillers peuvent également cliquer sur <strong>"Envoyer Catalogue PDF"</strong> directement depuis la conversation.
            </p>
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION : Paramétrage des Commissions & Attribution     */}
      {/* ═══════════════════════════════════════════════════════ */}
      <div className="glass-panel p-5 sm:p-6 rounded-2xl border border-purple-500/30 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-purple-500/20 text-purple-300 flex items-center justify-center shrink-0">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                Paramétrage des Commissions & Attribution des Leads (Closers)
              </h2>
              <p className="text-xs text-slate-400">
                Définissez le taux de commission global sur les ventes validées (ex. 5 %) et la règle d'attribution automatique à tour de rôle.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDistributeNow}
            disabled={distributingLeads}
            className="flex items-center gap-2 bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-xl text-xs shadow-lg shadow-indigo-500/20 transition-all"
          >
            <Shuffle className="w-4 h-4" />
            <span>
              {distributingLeads
                ? 'Attribution en cours...'
                : `Attribuer à tour de rôle les leads sans closer (${closersPerf?.summary?.unassignedProspectsCount || 0})`}
            </span>
          </button>
        </div>

        {closingConfigMsg && (
          <div
            className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
              closingConfigMsg.type === 'success'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
            }`}
          >
            {closingConfigMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{closingConfigMsg.text}</span>
          </div>
        )}

        <form onSubmit={handleSaveClosingConfig} className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
            <label className="block font-bold text-white">
              Taux de commission des closers (%)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={100}
                step={0.5}
                value={defaultCommissionInput}
                onChange={(e) => setDefaultCommissionInput(e.target.value)}
                className="w-28 bg-slate-950 border border-purple-500/40 rounded-xl px-3 py-2 text-sm font-black text-purple-200 focus:outline-none focus:border-purple-400"
              />
              <span className="text-slate-300 font-semibold">% du montant réellement encaissé</span>
            </div>
            <p className="text-[11px] text-slate-400">
              Exemple : à 5 %, une vente validée à 60 000 FCFA génère automatiquement 3 000 FCFA de commission pour le closer.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
            <label className="block font-bold text-white">
              Règle de réception automatique des prospects
            </label>
            <select
              value={assignmentModeInput}
              onChange={(e) => setAssignmentModeInput(e.target.value as any)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="offer_and_round_robin">
                À tour de rôle (Round-Robin) + Critères d'offres par closer
              </option>
              <option value="round_robin">
                À tour de rôle équitable pur (Round-Robin entre tous les closers actifs)
              </option>
              <option value="manual">
                Attribution manuelle uniquement par l'administrateur
              </option>
            </select>
            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="autoAssignToggle"
                checked={autoAssignInput}
                onChange={(e) => setAutoAssignInput(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950 text-emerald-500"
              />
              <label htmlFor="autoAssignToggle" className="text-[11px] text-slate-300 cursor-pointer">
                Activer l'attribution automatique dès l'arrivée d'un nouveau prospect WhatsApp
              </label>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between space-y-3">
            <div className="flex items-start gap-2">
              <input
                type="checkbox"
                id="recalcComm"
                checked={recalcCommissions}
                onChange={(e) => setRecalcCommissions(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950 text-purple-500 mt-0.5"
              />
              <label htmlFor="recalcComm" className="text-[11px] text-slate-300 cursor-pointer">
                Mettre également à jour le calcul des commissions sur les ventes déjà converties
              </label>
            </div>

            <button
              type="submit"
              disabled={savingClosingConfig}
              className="w-full flex items-center justify-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold py-2.5 rounded-xl transition-all shadow-lg shadow-emerald-500/20"
            >
              <Save className="w-4 h-4" />
              <span>{savingClosingConfig ? 'Sauvegarde...' : 'Enregistrer le taux & les règles'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION : Sessions Individuelles Closers & Équipe       */}
      {/* ═══════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Formulaire création de session closer */}
        <div className="glass-panel p-4 sm:p-6 rounded-2xl border border-slate-800 space-y-4">
          <div>
            <h2 className="text-xs sm:text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-emerald-400" />
              <span>Créer une Session Closer</span>
            </h2>
            <p className="text-[11px] text-slate-400 mt-1">
              Chaque closer dispose de son identifiant et mot de passe personnel avec visibilité restreinte à son portefeuille.
            </p>
          </div>

          {userMsg && (
            <div
              className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
                userMsg.type === 'success'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
              }`}
            >
              {userMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{userMsg.text}</span>
            </div>
          )}

          <form onSubmit={handleCreateUser} className="space-y-3 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Nom complet du Closer *</label>
              <input
                type="text"
                required
                placeholder="Ex: Closer 01 — Brenda Nguemo"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Identifiant (Email de connexion) *</label>
              <input
                type="email"
                required
                placeholder="closer1@ict.cm"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Mot de passe de session *</label>
              <input
                type="password"
                required
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-slate-400 mb-1">Rôle</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as any)}
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="agent">Closer (Portefeuille dédié)</option>
                  <option value="admin">Administrateur (Vue globale)</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Commission spécifique (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  placeholder={`Défaut: ${defaultCommissionInput}%`}
                  value={customCommissionRate}
                  onChange={(e) => setCustomCommissionRate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">
                Segment d'attribution automatique du Closer
              </label>
              <select
                value={closerSegment}
                onChange={(e) => setCloserSegment(e.target.value as any)}
                className="w-full bg-slate-900 border border-emerald-500/40 rounded-xl px-3 py-2 text-white font-semibold focus:outline-none focus:border-emerald-500"
              >
                <option value="GENERAL">👥 Généraliste B2C (Particuliers dispatchés à tour de rôle)</option>
                <option value="B2B_ONLY">🏢 Closer B2B Exclusif (Entreprises, Écoles, ONG, Team Building)</option>
                <option value="SPECIFIC_OFFERS">🎯 Closer Spécialiste d'Offres Dédiées uniquement</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">
                Critères d'offres dédiées (optionnel, séparées par virgule)
              </label>
              <input
                type="text"
                placeholder="Ex: ILE_EDING, Kribi (vide = toutes offres B2C à tour de rôle)"
                value={specialtyOffers}
                onChange={(e) => setSpecialtyOffers(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <button
              type="submit"
              disabled={creatingUser}
              className="w-full mt-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold py-2.5 rounded-xl transition-colors shadow-lg shadow-emerald-500/20"
            >
              {creatingUser ? 'Création...' : 'Créer la session Closer'}
            </button>
          </form>
        </div>

        {/* Liste des Closers & Administrateurs avec KPIs */}
        <div className="lg:col-span-2 glass-panel p-4 sm:p-6 rounded-2xl border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xs sm:text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-400" />
                <span>Équipe Closers & Administrateurs ({users?.length || 0})</span>
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Gérez vos closers, leur participation au tour de rôle, leurs identifiants et suivez leurs ventes et commissions.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto -mx-4 sm:mx-0">
            <table className="w-full text-left text-xs min-w-[560px]">
              <thead className="border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-2.5 px-3">Closer / Identifiant</th>
                  <th className="py-2.5 px-3">Rôle & Tour de rôle</th>
                  <th className="py-2.5 px-3">Prospects</th>
                  <th className="py-2.5 px-3">Ventes & Taux</th>
                  <th className="py-2.5 px-3">CA Réalisé & Commission</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-slate-200">
                {users?.map((u: any) => {
                  const perfRow = closersPerf?.closers?.find((c: any) => c.closer.id === u.id);
                  const effectiveRate = u.customCommissionRate ?? closingConfigData?.defaultCommissionRate ?? 5;
                  return (
                    <tr key={u.id} className="hover:bg-slate-800/30">
                      <td className="py-3 px-3">
                        <div className="font-bold text-white flex items-center gap-1.5">
                          <span>{u.name}</span>
                          {u.role === 'agent' && (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                u.closerSegment === 'B2B_ONLY'
                                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                  : u.closerSegment === 'SPECIFIC_OFFERS'
                                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                                  : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {u.closerSegment === 'B2B_ONLY'
                                ? '🏢 B2B Dédié'
                                : u.closerSegment === 'SPECIFIC_OFFERS'
                                ? '🎯 Spécialiste Offre'
                                : '👥 B2C Tour de rôle'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">{u.email}</div>
                        {u.specialtyOffers?.length > 0 && (
                          <div className="text-[10px] text-emerald-400 mt-0.5">
                            Offres : {u.specialtyOffers.join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              u.role === 'admin'
                                ? 'bg-purple-500/20 text-purple-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {u.role === 'admin' ? 'Admin' : 'Closer'}
                          </span>
                          {u.role === 'agent' && (
                            <button
                              onClick={() => handleToggleUserActive(u)}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                u.isActive !== false
                                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                                  : 'bg-slate-800 text-slate-400 border-slate-700'
                              }`}
                              title="Activer ou mettre en pause dans la réception automatique à tour de rôle"
                            >
                              {u.isActive !== false ? 'Actif (Tour de rôle)' : 'En pause'}
                            </button>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1">
                          Commission : <strong className="text-purple-300">{effectiveRate}%</strong>
                        </div>
                      </td>
                      <td className="py-3 px-3 font-bold text-white">
                        {perfRow?.totalProspects ?? u._count?.leads ?? 0}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-bold text-emerald-400">
                          {perfRow?.salesCount ?? 0} vente(s)
                        </div>
                        <div className="text-[10px] text-indigo-300 font-semibold">
                          Conversion : {perfRow?.conversionRate ?? 0}%
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-bold text-amber-300">
                          {(perfRow?.realizedRevenueFcfa || 0).toLocaleString('fr-FR')} FCFA
                        </div>
                        <div className="text-[11px] font-extrabold text-purple-300">
                          Comm. : {(perfRow?.totalCommissionFcfa || 0).toLocaleString('fr-FR')} FCFA
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => {
                              setEditingUser({ ...u });
                              setEditUserPassword('');
                              setEditUserSegment(u.closerSegment || 'GENERAL');
                              setEditUserRate(
                                u.customCommissionRate !== null && u.customCommissionRate !== undefined
                                  ? String(u.customCommissionRate)
                                  : ''
                              );
                              setEditUserOffers(Array.isArray(u.specialtyOffers) ? u.specialtyOffers.join(', ') : '');
                            }}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                            title="Modifier identifiants / mot de passe / taux de commission"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteUser(u)}
                            className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30"
                            title="Supprimer ce compte"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════
          SECTION SAUVEGARDES (BACKUPS), ROTATION & SANTÉ BASE DE DONNÉES
      ═══════════════════════════════════════════════════════════ */}
      <div className="bg-[#111b21] border border-emerald-500/30 rounded-2xl p-6 space-y-5 shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-emerald-500/15 text-emerald-400 rounded-xl border border-emerald-500/30">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span>Sauvegardes Automatiques (Backups) & Protection Haute-Volumétrie</span>
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full font-extrabold">
                  Auto 02h00 + Rotation 14j
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Sauvegarde quotidienne compressée (.json.gz), téléchargement hors-serveur sur PC, restauration 1-clic et nettoyage anti-saturation.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={creatingBackup}
              onClick={handleCreateBackupNow}
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center gap-2 transition-colors shadow-lg shadow-emerald-950/50"
            >
              <Save className="w-4 h-4" />
              <span>{creatingBackup ? 'Sauvegarde en cours...' : 'Sauvegarder maintenant'}</span>
            </button>

            <button
              type="button"
              disabled={pruningDb}
              onClick={handlePruneDatabase}
              className="px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-amber-300 border border-amber-500/30 font-bold text-xs flex items-center gap-1.5 transition-colors"
              title="Crée une sauvegarde de sécurité puis purge les vieux logs techniques (>90j)"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pruningDb ? 'animate-spin' : ''}`} />
              <span>{pruningDb ? 'Optimisation...' : 'Optimiser & Purger le bruit'}</span>
            </button>
          </div>
        </div>

        {backupActionMsg && (
          <div
            className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between ${
              backupActionMsg.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            <span>{backupActionMsg.text}</span>
            <button onClick={() => setBackupActionMsg(null)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Jauge de volumétrie Base de données */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
            <div className="text-slate-400 text-[11px] flex items-center gap-1">
              <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
              <span>Poids Base SQL</span>
            </div>
            <div className="text-lg font-black text-white mt-1">
              {backupsData?.stats?.database?.sizeFormatted || '...'}
            </div>
            <div className="text-[10px] text-emerald-400 mt-0.5">Index haute-volumétrie actifs</div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
            <div className="text-slate-400 text-[11px]">Total Prospects</div>
            <div className="text-lg font-black text-white mt-1">
              {(backupsData?.stats?.database?.leadsCount ?? 0).toLocaleString('fr-FR')}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              dont <strong className="text-emerald-400">{backupsData?.stats?.database?.qualifiedLeadsCount ?? 0}</strong> qualifiés (≥30%)
            </div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
            <div className="text-slate-400 text-[11px]">Clients Convertis</div>
            <div className="text-lg font-black text-emerald-400 mt-1">
              {(backupsData?.stats?.database?.clientsCount ?? 0).toLocaleString('fr-FR')}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Jamais purgés (protégés)</div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
            <div className="text-slate-400 text-[11px]">Messages WhatsApp</div>
            <div className="text-lg font-black text-indigo-300 mt-1">
              {(backupsData?.stats?.database?.messagesCount ?? 0).toLocaleString('fr-FR')}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {backupsData?.stats?.database?.coldLeadsCount ?? 0} prospects froids (&lt;30%)
            </div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
            <div className="text-slate-400 text-[11px]">Appels & Tâches</div>
            <div className="text-lg font-black text-amber-300 mt-1">
              {((backupsData?.stats?.database?.callLogsCount ?? 0) + (backupsData?.stats?.database?.tasksCount ?? 0)).toLocaleString('fr-FR')}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {backupsData?.stats?.database?.callLogsCount ?? 0} appels / {backupsData?.stats?.database?.tasksCount ?? 0} tâches
            </div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
            <div className="text-slate-400 text-[11px]">Archives Disque</div>
            <div className="text-lg font-black text-purple-300 mt-1">
              {backupsData?.stats?.backups?.count ?? 0} fichier(s)
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Total : {backupsData?.stats?.backups?.totalSizeFormatted || '0 Ko'}
            </div>
          </div>
        </div>

        {/* Option de dégraissage des messages de vieux prospects froids */}
        <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <div>
            <span className="font-bold text-slate-200">Option anti-explosion des messages froids :</span>{' '}
            <span className="text-slate-400">
              Lors d'une optimisation, vous pouvez aussi purger les anciens messages bruts des prospects restés froids (&lt;30/100, non-clients) tout en gardant leur fiche prospect intacte.
            </span>
          </div>
          <select
            value={archiveColdDays}
            onChange={(e) => setArchiveColdDays(e.target.value)}
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-white font-semibold shrink-0"
          >
            <option value="">Conserver tous les messages froids</option>
            <option value="90">Purger messages froids inactifs &gt; 90 jours</option>
            <option value="60">Purger messages froids inactifs &gt; 60 jours</option>
            <option value="30">Purger messages froids inactifs &gt; 30 jours</option>
          </select>
        </div>

        {/* Liste des sauvegardes disponibles */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                <th className="py-2.5 px-3">Archive (.json.gz)</th>
                <th className="py-2.5 px-3">Date & Heure</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Contenu sauvegardé</th>
                <th className="py-2.5 px-3">Taille compressée</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {(!backupsData?.backups || backupsData.backups.length === 0) ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    Aucune sauvegarde disponible pour le moment. Cliquez sur "Sauvegarder maintenant" pour créer la première archive.
                  </td>
                </tr>
              ) : (
                backupsData.backups.map((b) => (
                  <tr key={b.filename} className="hover:bg-slate-900/40">
                    <td className="py-2.5 px-3 font-mono text-[11px] text-emerald-300 font-semibold">
                      {b.filename}
                    </td>
                    <td className="py-2.5 px-3 text-slate-200">
                      {new Date(b.createdAt).toLocaleString('fr-FR', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          b.trigger === 'auto'
                            ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                            : b.trigger === 'pre_prune'
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                              : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        }`}
                      >
                        {b.trigger === 'auto'
                          ? 'Auto (02h00)'
                          : b.trigger === 'pre_prune'
                            ? 'Sécurité pré-purge'
                            : 'Manuel Admin'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">
                      <span className="font-bold text-white">{b.counts?.leads ?? 0}</span> prospects ({b.counts?.clients ?? 0} clients) •{' '}
                      <span className="text-indigo-300">{b.counts?.messages ?? 0}</span> msg •{' '}
                      <span className="text-amber-300">{b.counts?.callLogs ?? 0}</span> appels
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-200">{b.sizeFormatted}</td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDownloadBackup(b.filename)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-bold flex items-center gap-1"
                          title="Télécharger cette sauvegarde sur votre ordinateur"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PC</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRestoreBackup(b.filename)}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold"
                          title="Restaurer les données de cette sauvegarde"
                        >
                          Restaurer
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBackup(b.filename)}
                          className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30"
                          title="Supprimer cette archive"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modale d'édition d'un Closer (mot de passe, commission, critères d'offres) */}
      {editingUser && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111b21] border border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-extrabold text-white">
                Modifier la session de {editingUser.name}
              </h3>
              <button onClick={() => setEditingUser(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditUser} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Nom complet</label>
                <input
                  type="text"
                  required
                  value={editingUser.name}
                  onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Email de connexion</label>
                <input
                  type="email"
                  required
                  value={editingUser.email}
                  onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">
                  Nouveau mot de passe (laisser vide pour conserver l'actuel)
                </label>
                <input
                  type="password"
                  value={editUserPassword}
                  onChange={(e) => setEditUserPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-400 mb-1">Rôle</label>
                  <select
                    value={editingUser.role}
                    onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  >
                    <option value="agent">Closer</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Taux commission (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    value={editUserRate}
                    onChange={(e) => setEditUserRate(e.target.value)}
                    placeholder={`Global (${defaultCommissionInput}%)`}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Segment d'attribution du Closer</label>
                <select
                  value={editUserSegment}
                  onChange={(e) => setEditUserSegment(e.target.value as any)}
                  className="w-full bg-slate-950 border border-emerald-500/40 rounded-xl px-3 py-2 text-white font-semibold"
                >
                  <option value="GENERAL">👥 Généraliste B2C (Particuliers à tour de rôle)</option>
                  <option value="B2B_ONLY">🏢 Closer B2B Exclusif (Entreprises, Écoles, ONG, Team Building)</option>
                  <option value="SPECIFIC_OFFERS">🎯 Closer Spécialiste d'Offres Dédiées uniquement</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Critères d'offres dédiées</label>
                <input
                  type="text"
                  value={editUserOffers}
                  onChange={(e) => setEditUserOffers(e.target.value)}
                  placeholder="Ex: ILE_EDING, Kribi"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
                >
                  Enregistrer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
