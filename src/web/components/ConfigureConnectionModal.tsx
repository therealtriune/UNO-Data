import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, X } from 'lucide-react';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import type { ConnectionSummary } from '../../shared/types';
import { api } from '../api';

interface Props {
  connection: ConnectionSummary;
  onClose: () => void;
  onSaved: (message: string, kind?: 'success' | 'error') => void;
}

interface DiscoveredAccount {
  id: string;
  name: string;
  currency?: string;
  extra?: string;
}

export const ConfigureConnectionModal: React.FC<Props> = ({ connection, onClose, onSaved }) => {
  const def = CONNECTOR_DEFINITIONS[connection.connectorId];
  const [name, setName] = useState(connection.name);
  const [accountId, setAccountId] = useState(connection.accountId || '');
  const [accountName, setAccountName] = useState(connection.accountName || '');
  const [loginCustomerId, setLoginCustomerId] = useState('');
  const [lookbackDays, setLookbackDays] = useState(connection.lookbackDays || 30);

  const [accounts, setAccounts] = useState<DiscoveredAccount[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [cloningId, setCloningId] = useState<string | null>(null);
  const [bulkAdding, setBulkAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const idLabel =
    connection.connectorId === 'ga4'
      ? 'GA4 Property ID (numeric)'
      : connection.connectorId === 'google_ads'
      ? 'Google Ads Customer ID'
      : connection.connectorId === 'meta_ads'
      ? 'Meta Ad Account ID'
      : connection.connectorId === 'tiktok_ads'
      ? 'TikTok Advertiser ID'
      : 'Account / Property ID';

  const idPlaceholder =
    connection.connectorId === 'ga4'
      ? 'e.g. 391044821 (found in GA4 Admin → Property Details)'
      : connection.connectorId === 'google_ads'
      ? 'e.g. 123-456-7890'
      : connection.connectorId === 'meta_ads'
      ? 'e.g. act_123456789'
      : 'Account ID';

  const runDiscovery = async () => {
    if (connection.authMode === 'demo') return;
    setDiscovering(true);
    setDiscoverError(null);
    try {
      const res = await api.discoverConnectionAccounts(connection.id);
      setAccounts(res.accounts || []);
      if (res.error) setDiscoverError(res.error);
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscovering(false);
    }
  };

  useEffect(() => {
    void runDiscovery();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.id]);

  const handlePickAccount = (acc: DiscoveredAccount) => {
    setAccountId(acc.id);
    setAccountName(acc.name);
    setName(`${def.shortName} — ${acc.name}`);
  };

  const handleCloneAccount = async (acc: DiscoveredAccount) => {
    setCloningId(acc.id);
    setError(null);
    try {
      const res = await api.cloneConnectionAccount(connection.id, {
        accountId: acc.id,
        accountName: acc.name,
        name: `${def.shortName} — ${acc.name}`,
      });
      if (res.syncWarning) {
        onSaved(`Added ${acc.name} (sync warning: ${res.syncWarning})`, 'error');
      } else {
        onSaved(`Added ${acc.name} and synced ${res.syncResult?.rowsProcessed ?? 0} rows!`, 'success');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloningId(null);
    }
  };

  const handleAddAll = async () => {
    const others = accounts.filter((a) => a.id !== connection.accountId);
    if (others.length === 0) return;
    setBulkAdding(true);
    setError(null);
    let added = 0;
    try {
      for (const acc of others) {
        await api.cloneConnectionAccount(connection.id, {
          accountId: acc.id,
          accountName: acc.name,
          name: `${def.shortName} — ${acc.name}`,
        });
        added += 1;
      }
      onSaved(`Added ${added} additional ${def.shortName} account(s)!`, 'success');
      onClose();
    } catch (err) {
      setError(`Added ${added} before error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBulkAdding(false);
    }
  };

  const persistChanges = async (syncNow: boolean) => {
    setError(null);
    setSaving(true);
    try {
      const res = await api.updateConnection(connection.id, {
        name: name.trim(),
        accountId: accountId.trim(),
        accountName: accountName.trim() || name.trim() || accountId.trim(),
        loginCustomerId: loginCustomerId.trim() || undefined,
        lookbackDays: Number(lookbackDays) || 30,
        syncNow,
      });
      if (res.syncWarning) {
        onSaved(`Saved settings, but sync returned: ${res.syncWarning}`, 'error');
      } else if (syncNow) {
        onSaved(
          `Updated ${name.trim()} and synced ${res.syncResult?.rowsProcessed ?? 0} rows!`,
          'success'
        );
      } else {
        onSaved(`Renamed "${name.trim()}" and updated stored rows.`, 'success');
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistChanges(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <h2>Configure {def.name}</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form id="configure-conn-form" onSubmit={handleSave} className="modal-body">
          {error && (
            <div className="badge badge-err" style={{ borderRadius: 8, padding: '10px 12px', whiteSpace: 'normal' }}>
              {error}
            </div>
          )}

          {connection.authMode !== 'demo' && (
            <div className="field-group">
              <div className="flex-between" style={{ flexWrap: 'wrap' }}>
                <label className="field-label">
                  Discovered Accounts / Properties ({accounts.length})
                </label>
                <div className="flex-row" style={{ gap: 6 }}>
                  {accounts.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleAddAll()}
                      disabled={bulkAdding || discovering}
                    >
                      <Plus size={12} />
                      {bulkAdding ? 'Adding All…' : `Add All (${accounts.length - (connection.accountId ? 1 : 0)})`}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void runDiscovery()}
                    disabled={discovering}
                  >
                    <RefreshCw size={12} className={discovering ? 'spin' : ''} />
                    {discovering ? 'Scanning…' : 'Refresh'}
                  </button>
                </div>
              </div>

              {accounts.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                  {accounts.map((acc) => {
                    const selected = accountId === acc.id;
                    return (
                      <div
                        key={acc.id}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: selected ? '1px solid var(--accent-primary)' : '1px solid var(--border-subtle)',
                          background: selected ? 'var(--accent-primary-soft)' : 'var(--bg-surface)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => handlePickAccount(acc)}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            textAlign: 'left',
                            cursor: 'pointer',
                            padding: 0,
                            flex: 1,
                          }}
                        >
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{acc.name}</div>
                          <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                            {acc.id}
                            {acc.extra ? ` · ${acc.extra}` : ''}
                          </div>
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={cloningId === acc.id}
                          onClick={() => void handleCloneAccount(acc)}
                          title="Add as an additional separate connection using this same login"
                        >
                          <Plus size={12} />
                          {cloningId === acc.id ? 'Adding…' : 'Add'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--bg-subtle)',
                    fontSize: 12,
                    color: 'var(--ink-secondary)',
                  }}
                >
                  {discovering
                    ? 'Fetching accounts from your connected OAuth token…'
                    : discoverError
                    ? `Auto-discovery unavailable (${discoverError.slice(0, 140)}). You can enter the ID manually below.`
                    : 'No properties returned automatically — enter the numeric ID manually below.'}
                </div>
              )}
            </div>
          )}

          <div className="field-group">
            <label className="field-label">{idLabel} *</label>
            <input
              className="input mono"
              placeholder={idPlaceholder}
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              required
            />
            {connection.connectorId === 'ga4' && (
              <span className="field-help">
                In Google Analytics → Admin → Property Settings → Property details (top right, numeric ID like 391044821).
              </span>
            )}
          </div>

          {connection.connectorId === 'google_ads' && (
            <div className="field-group">
              <label className="field-label">Manager (MCC) Login Customer ID (Optional)</label>
              <input
                className="input mono"
                placeholder="e.g. 987-654-3210 (only needed if accessing via MCC)"
                value={loginCustomerId}
                onChange={(e) => setLoginCustomerId(e.target.value)}
              />
            </div>
          )}

          <div className="grid-form-2">
            <div className="field-group">
              <label className="field-label">Connection Label</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
              <span className="field-help">Shown in your Sources list.</span>
            </div>
            <div className="field-group">
              <label className="field-label">Account Name (API / Sheets / Looker)</label>
              <input
                className="input"
                placeholder="e.g. Keck Medicine USC"
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
              />
              <span className="field-help">Updates account_name across existing &amp; future rows.</span>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Lookback Window (Days)</label>
            <input
              type="number"
              min={1}
              max={1095}
              className="input"
              value={lookbackDays}
              onChange={(e) => setLookbackDays(Number(e.target.value))}
            />
          </div>
        </form>

        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="configure-conn-form" className="btn btn-secondary" disabled={saving}>
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={() => void persistChanges(true)}
          >
            {saving ? 'Syncing…' : 'Save & Sync Now'}
          </button>
        </div>
      </div>
    </div>
  );
};
