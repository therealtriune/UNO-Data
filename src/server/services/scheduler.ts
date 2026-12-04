import cron, { type ScheduledTask } from 'node-cron';
import type { ScheduleRecord } from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import type { SyncEngine } from './sync-engine.js';

export class SyncScheduler {
  private tasks = new Map<string, ScheduledTask>();

  constructor(
    private readonly repo: Repository,
    private readonly syncEngine: SyncEngine
  ) {}

  async start(): Promise<void> {
    await this.reload();
  }

  async reload(): Promise<void> {
    this.stopAll();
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

  async executeSchedule(schedule: ScheduleRecord): Promise<void> {
    await this.repo.markScheduleRun(schedule.id, 'running');
    try {
      if (schedule.targetType === 'all_sources') {
        await this.syncEngine.syncAllConnections('schedule', schedule.lookbackDays);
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
  }

  stopAll(): void {
    for (const task of this.tasks.values()) {
      task.stop();
    }
    this.tasks.clear();
  }

  activeCount(): number {
    return this.tasks.size;
  }
}
