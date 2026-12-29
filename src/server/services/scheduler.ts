import cron, { type ScheduledTask } from 'node-cron';
import type { ScheduleRecord } from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import { refreshLiveFxRates } from './fx-service.js';
import { syncAllEnabledBudgetSheets } from './budget-sync-service.js';
import { runRetentionCleanup, type RetentionCleanupResult } from './retention-service.js';
import type { AppConfig } from '../config.js';
import type { SyncEngine } from './sync-engine.js';

export class SyncScheduler {
  private tasks = new Map<string, ScheduledTask>();
  private maintenanceTask: ScheduledTask | null = null;

  constructor(
    private readonly repo: Repository,
    private readonly syncEngine: SyncEngine,
    private readonly config?: AppConfig
  ) {}

  async start(): Promise<void> {
    await this.reload();
    this.startMaintenanceJob();
  }

  private startMaintenanceJob(): void {
    if (this.maintenanceTask) {
      this.maintenanceTask.stop();
      this.maintenanceTask = null;
    }
    // Daily 04:15 UTC maintenance: refresh ECB FX rates, sync enabled budget sheets, run PII retention cleanup & check expiring OAuth tokens
    this.maintenanceTask = cron.schedule('15 4 * * *', () => {
      void this.runMaintenance();
    });
  }

  async runMaintenance(): Promise<{
    acquired: boolean;
    fxUpdated?: number;
    expiringTokens?: number;
    budgetSheetsSynced?: number;
    retention?: RetentionCleanupResult;
  }> {
    const lockRes = await this.repo.db.withAdvisoryLock('uno_maintenance_daily', async () => {
      let fxUpdated = 0;
      try {
        const res = await refreshLiveFxRates(this.repo.db);
        fxUpdated = res.updated;
      } catch (err) {
        console.warn('[scheduler] Daily FX rate refresh skipped:', err instanceof Error ? err.message : String(err));
      }
      let retention: RetentionCleanupResult | undefined;
      try {
        retention = await runRetentionCleanup(this.repo.db, this.config);
      } catch (err) {
        console.warn('[scheduler] Daily retention cleanup skipped:', err instanceof Error ? err.message : String(err));
      }
      const workspaceIds = await this.repo.listWorkspaceIds();
      const targetWorkspaces = workspaceIds.length > 0 ? workspaceIds : ['ws_default'];
      let expiringCount = 0;
      let staleCount = 0;
      let anomalyDigestSent = false;
      let budgetSheetsSynced = 0;
      for (const workspaceId of targetWorkspaces) {
        if (this.config) {
          try {
            const bRes = await syncAllEnabledBudgetSheets(this.repo, this.config, workspaceId);
            budgetSheetsSynced += bRes.synced;
          } catch (err) {
            console.warn(
              `[scheduler] Budget sheet sync skipped for workspace ${workspaceId}:`,
              err instanceof Error ? err.message : String(err)
            );
          }
        }
        try {
          const expiring = await this.syncEngine.checkExpiringTokens(7, workspaceId);
          expiringCount += expiring.length;
        } catch (err) {
          console.warn(
            `[scheduler] Token expiry check skipped for workspace ${workspaceId}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
        try {
          const stale = await this.syncEngine.checkStaleScheduledConnections(36, workspaceId);
          staleCount += stale.length;
        } catch (err) {
          console.warn(
            `[scheduler] Stale sync check skipped for workspace ${workspaceId}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
        try {
          const digest = await this.syncEngine.sendDailyAnomalyDigest(workspaceId);
          if (digest.sent) anomalyDigestSent = true;
        } catch (err) {
          console.warn(
            `[scheduler] Daily anomaly digest skipped for workspace ${workspaceId}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }
      return { fxUpdated, expiringTokens: expiringCount, staleConnections: staleCount, anomalyDigestSent, budgetSheetsSynced, retention };
    });
    return {
      acquired: lockRes.acquired,
      fxUpdated: lockRes.result?.fxUpdated,
      expiringTokens: lockRes.result?.expiringTokens,
      budgetSheetsSynced: lockRes.result?.budgetSheetsSynced,
      retention: lockRes.result?.retention,
    };
  }

  async reload(): Promise<void> {
    this.stopScheduleTasks();
    const schedules = await this.repo.listSchedules();
    for (const schedule of schedules) {
      if (!schedule.enabled) continue;
      if (!cron.validate(schedule.cronExpression)) {
        console.warn(`[scheduler] Skipping invalid cron "${schedule.cronExpression}" for schedule ${schedule.id}`);
        continue;
      }

      const task = cron.schedule(schedule.cronExpression, () => {
        void this.executeSchedule(schedule);
      });
      this.tasks.set(schedule.id, task);
    }
  }

  async executeSchedule(schedule: ScheduleRecord & { workspaceId?: string }): Promise<{ skipped: boolean }> {
    const lockKey = `uno_schedule:${schedule.id}`;
    const lockRes = await this.repo.db.withAdvisoryLock(lockKey, async () => {
      await this.repo.markScheduleRun(schedule.id, 'running');
      try {
        if (schedule.targetType === 'all_sources') {
          await this.syncEngine.syncAllConnections('schedule', schedule.lookbackDays, schedule.workspaceId);
        } else if (schedule.targetType === 'connection' && schedule.targetId) {
          await this.syncEngine.syncConnection(schedule.targetId, {
            trigger: 'schedule',
            lookbackDays: schedule.lookbackDays,
          });
        } else if (schedule.targetType === 'destination' && schedule.targetId) {
          await this.syncEngine.syncDestination(schedule.targetId, 'schedule');
        }
        await this.repo.markScheduleRun(schedule.id, 'success');
      } catch (err) {
        console.error(`[scheduler] Schedule "${schedule.name}" failed:`, err);
        await this.repo.markScheduleRun(schedule.id, 'error');
      }
    });

    if (!lockRes.acquired) {
      console.log(`[scheduler] Skipping schedule "${schedule.name}" (${schedule.id}): already running on another worker.`);
      return { skipped: true };
    }
    return { skipped: false };
  }

  private stopScheduleTasks(): void {
    for (const task of this.tasks.values()) {
      task.stop();
    }
    this.tasks.clear();
  }

  stopAll(): void {
    this.stopScheduleTasks();
    this.syncEngine.stopAllRetries();
    if (this.maintenanceTask) {
      this.maintenanceTask.stop();
      this.maintenanceTask = null;
    }
  }

  activeCount(): number {
    return this.tasks.size;
  }
}
