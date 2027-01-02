import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { ConnectionSummary, DestinationSummary } from '../../shared/types';
import { api } from '../api';
import { useModalA11y } from '../utils/useModalA11y';

interface Props {
  connections: ConnectionSummary[];
  destinations: DestinationSummary[];
  onClose: () => void;
  onCreated: (message: string) => void;
}

const CRON_PRESETS = [
  { label: 'Every hour', cron: '0 * * * *' },
  { label: 'Every 6 hours', cron: '0 */6 * * *' },
  { label: 'Daily 6:00 AM UTC', cron: '0 6 * * *' },
  { label: 'Twice daily (6am & 6pm)', cron: '0 6,18 * * *' },
  { label: 'Weekly Monday 7am', cron: '0 7 * * 1' },
];

export const ScheduleModal: React.FC<Props> = ({ connections, destinations, onClose, onCreated }) => {
  const [name, setName] = useState('Daily All-Sources Sync');
  const [targetType, setTargetType] = useState<'all_sources' | 'connection' | 'destination'>('all_sources');
  const [targetId, setTargetId] = useState<string>('');
  const [cronExpression, setCronExpression] = useState('0 6 * * *');
  const [lookbackDays, setLookbackDays] = useState(7);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useModalA11y<HTMLDivElement>(true, onClose, { busy: submitting });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.createSchedule({
        name: name.trim(),
        targetType,
        targetId: targetType === 'all_sources' ? null : targetId || null,
        cronExpression: cronExpression.trim(),
        lookbackDays: Number(lookbackDays) || 7,
        enabled: true,
      });
      onCreated('Sync schedule created and activated.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => { if (!submitting) onClose(); }}>
      <div ref={dialogRef} className="modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Create Sync Schedule">
        <div className="modal-header">
          <h2>Create Sync Schedule</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form id="schedule-form" onSubmit={handleSubmit} className="modal-body">
          {error && (
            <div className="badge badge-err" style={{ borderRadius: 8, padding: '10px 12px', whiteSpace: 'normal' }}>
              {error}
            </div>
          )}

          <div className="field-group">
            <label className="field-label" htmlFor="schedulemodal-field-1">Schedule Name *</label>
            <input id="schedulemodal-field-1" className="input" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>

          <div className="grid-form-2">
            <div className="field-group">
              <label className="field-label" htmlFor="schedulemodal-field-2">Job Target</label>
              <select id="schedulemodal-field-2"
                className="select"
                value={targetType}
                onChange={(e) => {
                  const next = e.target.value as 'all_sources' | 'connection' | 'destination';
                  setTargetType(next);
                  if (next === 'connection' && connections[0]) setTargetId(connections[0].id);
                  else if (next === 'destination' && destinations[0]) setTargetId(destinations[0].id);
                  else setTargetId('');
                }}
              >
                <option value="all_sources">All Connected Sources</option>
                <option value="connection">Single Source Connection</option>
                <option value="destination">Destination Push (Sheets / Warehouse)</option>
              </select>
            </div>

            {targetType !== 'all_sources' ? (
              <div className="field-group">
                <label className="field-label" htmlFor="schedulemodal-field-3">Select Target</label>
                <select id="schedulemodal-field-3" className="select" value={targetId} onChange={(e) => setTargetId(e.target.value)} required>
                  <option value="">Choose…</option>
                  {targetType === 'connection' &&
                    connections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  {targetType === 'destination' &&
                    destinations.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.type})
                      </option>
                    ))}
                </select>
              </div>
            ) : (
              <div className="field-group">
                <label className="field-label" htmlFor="schedulemodal-field-4">Rolling Lookback (Days)</label>
                <input id="schedulemodal-field-4"
                  type="number"
                  min={1}
                  max={365}
                  className="input"
                  value={lookbackDays}
                  onChange={(e) => setLookbackDays(Number(e.target.value))}
                />
              </div>
            )}
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="schedulemodal-field-5">Cron Expression (UTC) *</label>
            <input id="schedulemodal-field-5"
              className="input mono"
              value={cronExpression}
              onChange={(e) => setCronExpression(e.target.value)}
              placeholder="0 6 * * *"
              required
            />
            <div className="chip-bar" style={{ marginTop: 4 }}>
              {CRON_PRESETS.map((p) => (
                <button
                  type="button"
                  key={p.cron}
                  className={`chip ${cronExpression === p.cron ? 'selected' : ''}`}
                  onClick={() => setCronExpression(p.cron)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </form>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="schedule-form" id="btn-save-schedule" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Creating…' : 'Create Schedule'}
          </button>
        </div>
      </div>
    </div>
  );
};
