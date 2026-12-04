import React, { useState } from 'react';
import { X } from 'lucide-react';
import { CONNECTOR_LIST } from '../../shared/connectors';
import { DATE_PRESETS } from '../../shared/fields';
import type { ConnectorId, DatePreset, DestinationType, SyncMode } from '../../shared/types';
import { api } from '../api';

interface Props {
  initialType?: DestinationType;
  onClose: () => void;
  onCreated: (message: string) => void;
}

export const DestinationModal: React.FC<Props> = ({ initialType = 'google_sheets', onClose, onCreated }) => {
  const [type, setType] = useState<DestinationType>(initialType);
  const [name, setName] = useState('');
  const [datePreset, setDatePreset] = useState<DatePreset>('last_30d');
  const [syncMode, setSyncMode] = useState<SyncMode>(initialType === 'postgres' ? 'upsert' : 'replace');
  const [selectedSources, setSelectedSources] = useState<ConnectorId[]>([]);

  // Google Sheets
  const [spreadsheetId, setSpreadsheetId] = useState('');
  const [sheetName, setSheetName] = useState('UNO_Blended_Data');
  const [serviceAccountJson, setServiceAccountJson] = useState('');

  // Postgres
  const [connectionString, setConnectionString] = useState('');
  const [schema, setSchema] = useState('public');
  const [tableName, setTableName] = useState('uno_marketing_metrics');

  // BigQuery
  const [projectId, setProjectId] = useState('');
  const [datasetId, setDatasetId] = useState('uno_data');
  const [tableId, setTableId] = useState('marketing_metrics');
  const [location, setLocation] = useState('US');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleSource = (id: ConnectorId) => {
    setSelectedSources((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    let publicConfig: Record<string, unknown> = {};
    let secretConfig: Record<string, unknown> = {};

    if (type === 'google_sheets') {
      publicConfig = { spreadsheetId: spreadsheetId.trim(), sheetName: sheetName.trim() || 'UNO_Data' };
      secretConfig = { serviceAccountJson: serviceAccountJson.trim() };
    } else if (type === 'postgres') {
      publicConfig = { schema: schema.trim() || 'public', tableName: tableName.trim() || 'uno_marketing_metrics' };
      secretConfig = { connectionString: connectionString.trim() };
    } else if (type === 'bigquery') {
      publicConfig = {
        projectId: projectId.trim(),
        datasetId: datasetId.trim() || 'uno_data',
        tableId: tableId.trim() || 'marketing_metrics',
        location: location.trim() || 'US',
      };
      secretConfig = { serviceAccountJson: serviceAccountJson.trim() };
    } else {
      publicConfig = { connectorType: 'apps_script_community_connector' };
    }

    try {
      await api.createDestination({
        type,
        name: name.trim() || `${type.replace('_', ' ').toUpperCase()} Destination`,
        publicConfig,
        secretConfig,
        sourceFilter: selectedSources,
        datePreset,
        syncMode,
      });
      onCreated('Destination saved.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <h2>Add Sync Destination</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form id="destination-form" onSubmit={handleSubmit} className="modal-body">
          {error && (
            <div className="badge badge-err" style={{ borderRadius: 8, padding: '10px 12px', whiteSpace: 'normal' }}>
              {error}
            </div>
          )}

          <div className="grid-form-2">
            <div className="field-group">
              <label className="field-label">Destination Type</label>
              <select
                className="select"
                value={type}
                onChange={(e) => {
                  const next = e.target.value as DestinationType;
                  setType(next);
                  setSyncMode(next === 'postgres' ? 'upsert' : 'replace');
                }}
              >
                <option value="google_sheets">Google Sheets (API Push)</option>
                <option value="postgres">PostgreSQL / Supabase Warehouse</option>
                <option value="bigquery">Google BigQuery</option>
                <option value="looker_studio">Looker Studio Connector</option>
              </select>
            </div>
            <div className="field-group">
              <label className="field-label">Destination Name *</label>
              <input
                className="input"
                placeholder="e.g. Executive Marketing Sheet"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
          </div>

          {type === 'google_sheets' && (
            <>
              <div className="grid-form-2">
                <div className="field-group">
                  <label className="field-label">Spreadsheet ID *</label>
                  <input
                    className="input mono"
                    placeholder="1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
                    value={spreadsheetId}
                    onChange={(e) => setSpreadsheetId(e.target.value)}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Sheet Tab Name</label>
                  <input
                    className="input"
                    value={sheetName}
                    onChange={(e) => setSheetName(e.target.value)}
                  />
                </div>
              </div>
              <div className="field-group">
                <label className="field-label">Google Service Account JSON *</label>
                <textarea
                  className="textarea"
                  placeholder='{"type": "service_account", "client_email": "...", "private_key": "..."}'
                  value={serviceAccountJson}
                  onChange={(e) => setServiceAccountJson(e.target.value)}
                  required
                />
                <span className="field-help">
                  Share your Google Sheet (Editor access) with the service account client_email. Encrypted at rest.
                </span>
              </div>
            </>
          )}

          {type === 'postgres' && (
            <>
              <div className="field-group">
                <label className="field-label">PostgreSQL Connection URL *</label>
                <input
                  type="password"
                  className="input mono"
                  placeholder="postgresql://user:pass@host:5432/database"
                  value={connectionString}
                  onChange={(e) => setConnectionString(e.target.value)}
                  required
                />
              </div>
              <div className="grid-form-2">
                <div className="field-group">
                  <label className="field-label">Schema</label>
                  <input className="input mono" value={schema} onChange={(e) => setSchema(e.target.value)} />
                </div>
                <div className="field-group">
                  <label className="field-label">Target Table</label>
                  <input className="input mono" value={tableName} onChange={(e) => setTableName(e.target.value)} />
                </div>
              </div>
            </>
          )}

          {type === 'bigquery' && (
            <>
              <div className="grid-form-2">
                <div className="field-group">
                  <label className="field-label">GCP Project ID *</label>
                  <input
                    className="input mono"
                    placeholder="my-analytics-prod"
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Dataset ID *</label>
                  <input className="input mono" value={datasetId} onChange={(e) => setDatasetId(e.target.value)} required />
                </div>
              </div>
              <div className="grid-form-2">
                <div className="field-group">
                  <label className="field-label">Table ID</label>
                  <input className="input mono" value={tableId} onChange={(e) => setTableId(e.target.value)} />
                </div>
                <div className="field-group">
                  <label className="field-label">Dataset Location</label>
                  <input className="input" value={location} onChange={(e) => setLocation(e.target.value)} />
                </div>
              </div>
              <div className="field-group">
                <label className="field-label">GCP Service Account JSON *</label>
                <textarea
                  className="textarea"
                  placeholder='{"type": "service_account", "project_id": "...", "client_email": "...", "private_key": "..."}'
                  value={serviceAccountJson}
                  onChange={(e) => setServiceAccountJson(e.target.value)}
                  required
                />
                <span className="field-help">Requires BigQuery Data Editor &amp; Job User roles.</span>
              </div>
            </>
          )}

          {type === 'looker_studio' && (
            <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 13 }}>
              Looker Studio pulls live data from your UNO Data REST API via the bundled Google Apps Script Community Connector.
              Save this bookmark to track Looker sync profiles, then copy the Apps Script code from the Destinations page.
            </p>
          )}

          <div className="grid-form-2">
            <div className="field-group">
              <label className="field-label">Date Window</label>
              <select className="select" value={datePreset} onChange={(e) => setDatePreset(e.target.value as DatePreset)}>
                {DATE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label className="field-label">Write Mode</label>
              <select className="select" value={syncMode} onChange={(e) => setSyncMode(e.target.value as SyncMode)}>
                <option value="upsert">Upsert (Merge by date/campaign key)</option>
                <option value="replace">Replace (Overwrite table/sheet)</option>
                <option value="append">Append rows</option>
              </select>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Source Filter (leave empty to sync all connected sources)</label>
            <div className="chip-bar">
              {CONNECTOR_LIST.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  className={`chip ${selectedSources.includes(c.id) ? 'selected' : ''}`}
                  onClick={() => toggleSource(c.id)}
                >
                  {c.shortName}
                </button>
              ))}
            </div>
          </div>
        </form>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="destination-form" id="btn-save-destination" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Saving…' : 'Save Destination'}
          </button>
        </div>
      </div>
    </div>
  );
};
