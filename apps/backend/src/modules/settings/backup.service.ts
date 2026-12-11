import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { prisma } from '../../plugins/prisma.js';

export interface BackupMetadata {
  filename: string;
  createdAt: string;
  trigger: 'auto' | 'manual' | 'pre_prune';
  sizeBytes: number;
  sizeFormatted: string;
  counts: {
    leads: number;
    clients: number;
    messages: number;
    callLogs: number;
    tasks: number;
    followUps: number;
    users: number;
  };
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 Ko';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export class BackupService {
  private backupDir: string;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private lastAutoBackupDate: string = '';

  constructor() {
    this.backupDir = process.env.BACKUP_DIR || path.resolve(process.cwd(), 'backups');
    this.ensureBackupDir();
  }

  private ensureBackupDir() {
    try {
      if (!fs.existsSync(this.backupDir)) {
        fs.mkdirSync(this.backupDir, { recursive: true });
      }
    } catch (err: any) {
      console.warn(`[BackupService] Impossible de créer le dossier ${this.backupDir}:`, err.message);
    }
  }

  /**
   * Retourne l'état de santé et la volumétrie actuelle de la base de données + état des sauvegardes
   */
  public async getDatabaseStats() {
    const [
      leadsCount,
      clientsCount,
      coldLeadsCount,
      qualifiedLeadsCount,
      messagesCount,
      callLogsCount,
      tasksCount,
      followUpsCount,
      auditLogsCount,
    ] = await Promise.all([
      prisma.lead.count(),
      prisma.lead.count({ where: { isClient: true } }),
      prisma.lead.count({ where: { qualificationScore: { lt: 30 }, isClient: false } }),
      prisma.lead.count({ where: { qualificationScore: { gte: 30 }, isClient: false } }),
      prisma.message.count(),
      prisma.callLog.count(),
      prisma.closerTask.count(),
      prisma.followUp.count(),
      prisma.auditLog.count(),
    ]);

    let dbSizeBytes = 0;
    try {
      const rows = await prisma.$queryRaw<Array<{ size: bigint | number }>>`
        SELECT pg_database_size(current_database()) AS size
      `;
      if (rows && rows[0] && rows[0].size !== undefined) {
        dbSizeBytes = Number(rows[0].size);
      }
    } catch {
      // Estimation fallback (SQLite ou permissions restreintes)
      dbSizeBytes =
        leadsCount * 2048 +
        messagesCount * 650 +
        callLogsCount * 512 +
        tasksCount * 400 +
        auditLogsCount * 350;
    }

    const backups = this.listBackups();
    const totalBackupsSizeBytes = backups.reduce((acc, b) => acc + b.sizeBytes, 0);

    return {
      database: {
        sizeBytes: dbSizeBytes,
        sizeFormatted: formatBytes(dbSizeBytes),
        leadsCount,
        clientsCount,
        coldLeadsCount,
        qualifiedLeadsCount,
        messagesCount,
        callLogsCount,
        tasksCount,
        followUpsCount,
        auditLogsCount,
      },
      backups: {
        count: backups.length,
        totalSizeBytes: totalBackupsSizeBytes,
        totalSizeFormatted: formatBytes(totalBackupsSizeBytes),
        lastBackup: backups[0] || null,
        retentionPolicy: '14 dernières sauvegardes quotidiennes + 1 archive mensuelle (1er du mois)',
      },
    };
  }

  /**
   * Crée une sauvegarde complète compressée (.json.gz) de toutes les tables métiers
   */
  public async createBackup(
    trigger: 'auto' | 'manual' | 'pre_prune' = 'manual',
    actorId?: string
  ): Promise<BackupMetadata> {
    this.ensureBackupDir();

    const [
      users,
      appSettings,
      promptTemplates,
      leads,
      messages,
      callLogs,
      closerTasks,
      followUps,
      commercialRequests,
    ] = await Promise.all([
      prisma.user.findMany(),
      prisma.appSetting.findMany(),
      prisma.promptTemplate.findMany(),
      prisma.lead.findMany(),
      prisma.message.findMany(),
      prisma.callLog.findMany(),
      prisma.closerTask.findMany(),
      prisma.followUp.findMany(),
      prisma.commercialRequest.findMany(),
    ]);

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(
      now.getHours()
    )}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const filename = `ict-backup-${stamp}-${trigger}.json.gz`;
    const filePath = path.join(this.backupDir, filename);

    const counts = {
      leads: leads.length,
      clients: leads.filter((l) => l.isClient).length,
      messages: messages.length,
      callLogs: callLogs.length,
      tasks: closerTasks.length,
      followUps: followUps.length,
      users: users.length,
    };

    const payload = {
      version: '2.0.0',
      project: 'Inside Cameroon Tourism - WhatsApp AI CRM',
      createdAt: now.toISOString(),
      trigger,
      counts,
      data: {
        users,
        appSettings,
        promptTemplates,
        leads,
        messages,
        callLogs,
        closerTasks,
        followUps,
        commercialRequests,
      },
    };

    const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf-8'), { level: 6 });
    fs.writeFileSync(filePath, compressed);

    const meta: BackupMetadata = {
      filename,
      createdAt: now.toISOString(),
      trigger,
      sizeBytes: compressed.length,
      sizeFormatted: formatBytes(compressed.length),
      counts,
    };

    fs.writeFileSync(`${filePath}.meta.json`, JSON.stringify(meta, null, 2), 'utf-8');

    // Appliquer la rotation automatique pour éviter toute saturation disque
    this.rotateBackups(14);

    await prisma.auditLog
      .create({
        data: {
          actorId: actorId || 'system',
          action: `backup.created_${trigger}`,
          entityId: filename,
          metadata: meta as any,
        },
      })
      .catch(() => undefined);

    console.log(
      `✓ [BackupService] Sauvegarde créée : ${filename} (${meta.sizeFormatted} — ${counts.leads} prospects, ${counts.messages} messages)`
    );

    return meta;
  }

  /**
   * Liste toutes les sauvegardes disponibles du plus récent au plus ancien
   */
  public listBackups(): BackupMetadata[] {
    this.ensureBackupDir();
    try {
      const files = fs
        .readdirSync(this.backupDir)
        .filter((f) => f.endsWith('.json.gz') && f.startsWith('ict-backup-'));

      const list: BackupMetadata[] = [];
      for (const filename of files) {
        const fullPath = path.join(this.backupDir, filename);
        const metaPath = `${fullPath}.meta.json`;
        if (fs.existsSync(metaPath)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as BackupMetadata;
            list.push(parsed);
            continue;
          } catch {
            // Fallback sur stat fichier
          }
        }
        const stat = fs.statSync(fullPath);
        const trigger: 'auto' | 'manual' | 'pre_prune' = filename.includes('-auto.')
          ? 'auto'
          : filename.includes('-pre_prune.')
            ? 'pre_prune'
            : 'manual';
        list.push({
          filename,
          createdAt: stat.mtime.toISOString(),
          trigger,
          sizeBytes: stat.size,
          sizeFormatted: formatBytes(stat.size),
          counts: { leads: 0, clients: 0, messages: 0, callLogs: 0, tasks: 0, followUps: 0, users: 0 },
        });
      }

      return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } catch {
      return [];
    }
  }

  /**
   * Rotation intelligente : garde les `keepLatestCount` sauvegardes les plus récentes
   * + conserve 1 archive mensuelle (créée le 1er du mois)
   */
  public rotateBackups(keepLatestCount: number = 14) {
    const all = this.listBackups();
    if (all.length <= keepLatestCount) return;

    const toEvaluate = all.slice(keepLatestCount);
    const preservedMonthlyMonths = new Set<string>();

    for (const b of toEvaluate) {
      const d = new Date(b.createdAt);
      const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      // Conserver la sauvegarde si c'est le 1er du mois et qu'on n'a pas encore d'archive pour ce mois
      if (d.getDate() === 1 && !preservedMonthlyMonths.has(monthKey) && preservedMonthlyMonths.size < 12) {
        preservedMonthlyMonths.add(monthKey);
        continue;
      }
      this.deleteBackup(b.filename);
    }
  }

  /**
   * Retourne le chemin sécurisé d'un fichier de sauvegarde pour téléchargement
   */
  public getBackupFilePath(filename: string): string {
    const clean = path.basename(filename);
    if (!clean.startsWith('ict-backup-') || !clean.endsWith('.json.gz')) {
      throw new Error('Nom de fichier de sauvegarde invalide');
    }
    const fullPath = path.join(this.backupDir, clean);
    if (!fs.existsSync(fullPath)) {
      throw new Error('Fichier de sauvegarde introuvable');
    }
    return fullPath;
  }

  /**
   * Supprime un fichier de sauvegarde et sa métadonnée
   */
  public deleteBackup(filename: string) {
    const clean = path.basename(filename);
    const fullPath = path.join(this.backupDir, clean);
    const metaPath = `${fullPath}.meta.json`;
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
    return { deleted: true, filename: clean };
  }

  /**
   * Restaure une sauvegarde (.json.gz) de manière non-destructive (upsert / createMany skipDuplicates)
   */
  public async restoreBackup(filename: string, actorId?: string) {
    const fullPath = this.getBackupFilePath(filename);
    const compressed = fs.readFileSync(fullPath);
    const jsonStr = zlib.gunzipSync(compressed).toString('utf-8');
    const parsed = JSON.parse(jsonStr);

    if (!parsed || !parsed.data) {
      throw new Error('Format de sauvegarde invalide ou corrompu.');
    }

    const {
      users = [],
      appSettings = [],
      promptTemplates = [],
      leads = [],
      messages = [],
      callLogs = [],
      closerTasks = [],
      followUps = [],
      commercialRequests = [],
    } = parsed.data;

    // 1. Utilisateurs / Closers
    if (users.length > 0) {
      await prisma.user.createMany({ data: users, skipDuplicates: true });
    }
    // 2. Paramètres
    for (const s of appSettings) {
      await prisma.appSetting
        .upsert({
          where: { key: s.key },
          create: { key: s.key, value: s.value },
          update: { value: s.value },
        })
        .catch(() => undefined);
    }
    // 3. Prompts
    if (promptTemplates.length > 0) {
      await prisma.promptTemplate.createMany({ data: promptTemplates, skipDuplicates: true });
    }
    // 4. Leads / Prospects & Clients
    if (leads.length > 0) {
      await prisma.lead.createMany({ data: leads, skipDuplicates: true });
    }
    // 5. Messages, Appels, Tâches, Relances, Demandes HubSpot
    if (messages.length > 0) {
      await prisma.message.createMany({ data: messages, skipDuplicates: true });
    }
    if (callLogs.length > 0) {
      await prisma.callLog.createMany({ data: callLogs, skipDuplicates: true });
    }
    if (closerTasks.length > 0) {
      await prisma.closerTask.createMany({ data: closerTasks, skipDuplicates: true });
    }
    if (followUps.length > 0) {
      await prisma.followUp.createMany({ data: followUps, skipDuplicates: true });
    }
    if (commercialRequests.length > 0) {
      await prisma.commercialRequest.createMany({ data: commercialRequests, skipDuplicates: true });
    }

    await prisma.auditLog
      .create({
        data: {
          actorId: actorId || 'admin',
          action: 'backup.restored',
          entityId: filename,
          metadata: { counts: parsed.counts },
        },
      })
      .catch(() => undefined);

    return {
      restored: true,
      filename,
      counts: parsed.counts,
    };
  }

  /**
   * Nettoyage intelligent ("Auto-Prune") après création automatique d'un backup de sécurité :
   * 1. Purge des AuditLog > auditLogDays (défaut 90j)
   * 2. Purge des relances FollowUp annulées/échouées > cancelledFollowUpDays (défaut 60j)
   * 3. Purge des tâches CloserTask terminées/annulées > 120j
   * 4. Optionnel : purge des vieux messages bruts des prospects froids (< 30/100, non-clients) inactifs depuis > archiveColdMessagesDays (ex: 90j) tout en conservant la fiche prospect !
   */
  public async pruneDatabase(
    options?: {
      auditLogDays?: number;
      cancelledFollowUpDays?: number;
      archiveColdMessagesDays?: number | null;
      skipPreBackup?: boolean;
    },
    actorId?: string
  ) {
    let preBackup: BackupMetadata | null = null;
    if (!options?.skipPreBackup) {
      preBackup = await this.createBackup('pre_prune', actorId);
    }

    const auditDays = Math.max(7, options?.auditLogDays ?? 90);
    const followUpDays = Math.max(7, options?.cancelledFollowUpDays ?? 60);

    const auditCutoff = new Date(Date.now() - auditDays * 86400_000);
    const followUpCutoff = new Date(Date.now() - followUpDays * 86400_000);
    const doneTasksCutoff = new Date(Date.now() - 120 * 86400_000);

    const [deletedAuditLogs, deletedFollowUps, deletedOldDoneTasks] = await Promise.all([
      prisma.auditLog.deleteMany({
        where: { createdAt: { lt: auditCutoff } },
      }),
      prisma.followUp.deleteMany({
        where: {
          status: { in: ['cancelled', 'skipped', 'failed'] },
          updatedAt: { lt: followUpCutoff },
        },
      }),
      prisma.closerTask.deleteMany({
        where: {
          status: { in: ['DONE', 'CANCELLED'] },
          updatedAt: { lt: doneTasksCutoff },
        },
      }),
    ]);

    let deletedColdMessagesCount = 0;
    if (options?.archiveColdMessagesDays && options.archiveColdMessagesDays >= 30) {
      const coldCutoff = new Date(Date.now() - options.archiveColdMessagesDays * 86400_000);
      const res = await prisma.message.deleteMany({
        where: {
          createdAt: { lt: coldCutoff },
          lead: {
            isClient: false,
            qualificationScore: { lt: 30 },
            updatedAt: { lt: coldCutoff },
          },
        },
      });
      deletedColdMessagesCount = res.count;
    }

    return {
      preBackup,
      deletedAuditLogs: deletedAuditLogs.count,
      deletedFollowUps: deletedFollowUps.count,
      deletedOldDoneTasks: deletedOldDoneTasks.count,
      deletedColdMessages: deletedColdMessagesCount,
    };
  }

  /**
   * Planificateur de sauvegarde quotidienne automatique (toutes les nuits à 02h00,
   * et création d'une sauvegarde initiale si le dossier est vide au démarrage)
   */
  public startAutoBackupScheduler() {
    if (this.schedulerTimer) return;

    // Si aucune sauvegarde n'existe encore au démarrage, en créer une après 30 secondes
    setTimeout(async () => {
      try {
        const existing = this.listBackups();
        if (existing.length === 0) {
          console.log('[BackupService] 📦 Première sauvegarde automatique initiale en cours...');
          await this.createBackup('auto', 'system');
        }
      } catch (err: any) {
        console.warn('[BackupService] Erreur sauvegarde initiale:', err.message);
      }
    }, 30_000);

    // Vérification horaire : déclenche le backup quotidien à partir de 02h00 du matin
    this.schedulerTimer = setInterval(async () => {
      try {
        const now = new Date();
        const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
          now.getDate()
        ).padStart(2, '0')}`;

        if (now.getHours() === 2 && this.lastAutoBackupDate !== todayKey) {
          this.lastAutoBackupDate = todayKey;
          await this.createBackup('auto', 'system');
          // Le dimanche à 02h00, lancer aussi le nettoyage léger des vieux logs techniques
          if (now.getDay() === 0) {
            await this.pruneDatabase(
              { auditLogDays: 90, cancelledFollowUpDays: 60, skipPreBackup: true },
              'system'
            );
          }
        }
      } catch (err: any) {
        console.warn('[BackupService] Erreur planificateur backup quotidien:', err.message);
      }
    }, 30 * 60_000);
  }
}

export const backupService = new BackupService();
