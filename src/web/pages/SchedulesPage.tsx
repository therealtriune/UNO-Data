import React, { useState } from 'react';
import { Clock, Play, Plus, Trash2 } from 'lucide-react';
import type { ConnectionSummary, DestinationSummary, ScheduleRecord, SyncRunRecord } from '../../shared/types';
import { api, formatNumber, formatRelativeTime } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { ScheduleModal } from '../components/ScheduleModal';

interface Props {
  schedules: ScheduleRecord[];
  runs: SyncRunRecord[];
  connections: ConnectionSummary[];
  destinations: DestinationSummary[];
  onRefresh: () => Promise<void>;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

export const SchedulesPage: React.FC<Props> = ({
  schedules,
  runs,
  connections,
  destinations,
  onRefresh,
  onToast,
}) => {
  const [showModal, setShowModal] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [deletingSched, setDeletingSched] = useState<ScheduleRecord | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const handleToggle = async (sched: ScheduleRecord) => {
    try {
      await api.updateSchedule(sched.id, { enabled: !sched.enabled });
      onToast(`${sched.name} ${!sched.enabled ? 'enabled' : 'paused'}`, 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update schedule', 'error');
    }
  };

  const handleRunNow = async (sched: ScheduleRecord) => {
    setRunningId(sched.id);
    try {
      await api.runScheduleNow(sched.id);
      onToast(`Executed "${sched.name}"`, 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Run failed', 'error');
    } finally {
      setRunningId(null);
    }
  };

  const confirmDeleteSchedule = async () => {
    if (!deletingSched) return;
    setDeletingBusy(true);
    try {
      await api.deleteSchedule(deletingSched.id);
      onToast(`Deleted schedule "${deletingSched.name}"`, 'success');
      setDeletingSched(null);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <>
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Automated Sync Schedules ({schedules.length})</h2>
            <p className="panel-desc">
              Runs automatically in the UNO Data scheduler or dedicated background worker (<span className="mono">npm run worker</span>).
            </p>
          </div>
          <button type="button" id="btn-new-schedule" className="btn btn-primary btn-sm" onClick={() => setShowModal(true)}>
            <Plus size={14} /> New Schedule
          </button>
        </div>

        <div className="table-wrap">
          {schedules.length > 0 ? (
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Enabled</th>
                  <th scope="col">Schedule Name</th>
                  <th scope="col">Target</th>
                  <th scope="col">Cron (UTC)</th>
                  <th scope="col">Last Run</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {schedules.map((sched) => (
                  <tr key={sched.id}>
                    <td>
                      <label className="switch">
                        <input type="checkbox" checked={sched.enabled} onChange={() => void handleToggle(sched)} />
                        <span className="switch-slider" />
                      </label>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{sched.name}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        Lookback: {sched.lookbackDays}d
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-neutral">{sched.targetType.replace('_', ' ')}</span>
                    </td>
                    <td className="mono">{sched.cronExpression}</td>
                    <td>
                      <div className="flex-row" style={{ gap: 6 }}>
                        {sched.lastStatus && (
                          <span
                            className={`badge ${
                              sched.lastStatus === 'success'
                                ? 'badge-ok'
                                : sched.lastStatus === 'error'
                                ? 'badge-err'
                                : 'badge-warn'
                            }`}
                          >
                            {sched.lastStatus}
                          </span>
                        )}
                        <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          {formatRelativeTime(sched.lastRunAt)}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="flex-row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={runningId === sched.id}
                          onClick={() => void handleRunNow(sched)}
                        >
                          <Play size={12} /> {runningId === sched.id ? 'Running…' : 'Run Now'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setDeletingSched(sched)}
                          title="Delete schedule"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty-state">
              <Clock size={24} />
              <h3>No automated schedules configured</h3>
              <p>Create a cron schedule to refresh all ad accounts every morning and push fresh data to Sheets or BigQuery.</p>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowModal(true)}>
                <Plus size={14} /> Create First Schedule
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Run History */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Sync Execution Log ({runs.length})</h2>
            <p className="panel-desc">Full audit history of source ingestions and destination pushes.</p>
          </div>
        </div>

        <div className="table-wrap">
          {runs.length > 0 ? (
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Target</th>
                  <th scope="col">Type</th>
                  <th scope="col">Window</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Rows</th>
                  <th scope="col" className="num">Duration</th>
                  <th scope="col" className="num">Started</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{run.targetName}</div>
                      {run.errorMessage && (
                        <div style={{ fontSize: 11.5, color: 'var(--status-err)', maxWidth: 320 }}>
                          {run.errorMessage}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="badge badge-neutral mono">
                        {run.runType} · {run.connectorOrDest}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      {run.dateFrom && run.dateTo ? `${run.dateFrom} → ${run.dateTo}` : '—'}
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          run.status === 'success' ? 'badge-ok' : run.status === 'error' ? 'badge-err' : 'badge-warn'
                        }`}
                      >
                        {run.status}
                      </span>
                    </td>
                    <td className="num mono">{formatNumber(run.rowsProcessed)}</td>
                    <td className="num mono" style={{ color: 'var(--ink-secondary)' }}>
                      {run.durationMs !== null ? `${run.durationMs}ms` : '—'}
                    </td>
                    <td className="num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      {formatRelativeTime(run.startedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty-state">
              <p>No sync runs recorded yet.</p>
            </div>
          )}
        </div>
      </section>

      {showModal && (
        <ScheduleModal
          connections={connections}
          destinations={destinations}
          onClose={() => setShowModal(false)}
          onCreated={(msg) => {
            onToast(msg, 'success');
            void onRefresh();
          }}
        />
      )}

      {deletingSched && (
        <ConfirmModal
          title="Delete Schedule?"
          description={`Permanently delete schedule "${deletingSched.name}" (${deletingSched.cronExpression})? Automated syncs under this schedule will stop immediately.`}
          confirmLabel="Delete Schedule"
          busy={deletingBusy}
          onConfirm={confirmDeleteSchedule}
          onCancel={() => setDeletingSched(null)}
        />
      )}
    </>
  );
};
