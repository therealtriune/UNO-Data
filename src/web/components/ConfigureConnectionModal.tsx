import React, { useEffect, useState } from 'react';
import { History, Plus, RefreshCw, X } from 'lucide-react';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import type { ConnectionSummary } from '../../shared/types';
import { api } from '../api';

interface Props {
  connection: ConnectionSummary;
  existingAccountIds?: string[];
  existingClients?: string[];
  onClose: () => void;
  onSaved: (message: string, kind?: 'success' | 'error') => void;
}

interface DiscoveredAccount {
  id: string;
  name: string;
  currency?: string;
  extra?: string;
  loginCustomerId?: string;
}

export const ConfigureConnectionModal: React.FC<Props> = ({
  connection,
  existingAccountIds = [],
  existingClients = [],
  onClose,
  onSaved,
}) => {
  const def = CONNECTOR_DEFINITIONS[connection.connectorId];
  const [name, setName] = useState(connection.name);
  const [accountId, setAccountId] = useState(connection.accountId || '');
  const [accountName, setAccountName] = useState(connection.accountName || '');
  const [clientName, setClientName] = useState(connection.clientName || '');
  const [loginCustomerId, setLoginCustomerId] = useState('');
  const [lookbackDays, setLookbackDays] = useState(connection.lookbackDays || 30);
  const [includeBreakdowns, setIncludeBreakdowns] = useState(Boolean(connection.includeBreakdowns));

  const [accounts, setAccounts] = useState<DiscoveredAccount[]>([]);
  const [addedIds, setAddedIds] = useState<string[]>(existingAccountIds);
  const [discovering, setDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [cloningId, setCloningId] = useState<string | null>(null);
  const [bulkAdding, setBulkAdding] = useState(false);
  const [backfillingDays, setBackfillingDays] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unconnectedAccounts = accounts.filter((a) => !addedIds.includes(a.id));

  const idLabel =
    connection.connectorId === 'ga4'
      ? 'GA4 Property ID (numeric)'
      : connection.connectorId === 'google_search_console'
      ? 'Search Console Site Property URL'
      : connection.connectorId === 'google_ads'
      ? 'Google Ads Customer ID'
      : connection.connectorId === 'microsoft_ads'
      ? 'Microsoft Ads Account ID (AID)'
      : connection.connectorId === 'meta_ads'
      ? 'Meta Ad Account ID'
      : connection.connectorId === 'tiktok_ads'
      ? 'TikTok Advertiser ID'
      : connection.connectorId === 'linkedin_organic'
      ? 'LinkedIn Organization (Company Page) ID'
      : connection.connectorId === 'siteimprove'
      ? 'Siteimprove Site ID'
      : connection.connectorId === 'sfmc'
      ? 'SFMC Business Unit MID'
      : connection.connectorId === 'chatgpt_ads'
      ? 'ChatGPT Ad Account ID'
      : connection.connectorId === 'google_sheets_source'
      ? 'Google Spreadsheet ID or URL'
      : connection.connectorId === 'dv360'
      ? 'DV360 Advertiser ID'
      : connection.connectorId === 'the_trade_desk'
      ? 'The Trade Desk Advertiser ID'
      : connection.connectorId === 'tiktok_organic'
      ? 'TikTok Account Open ID'
      : connection.connectorId === 'invoca'
      ? 'Invoca Network ID'
      : connection.connectorId === 'calltrackingmetrics'
      ? 'CallTrackingMetrics Account ID'
      : 'Account / Property ID';

  const idPlaceholder =
    connection.connectorId === 'ga4'
      ? 'e.g. 391044821 (found in GA4 Admin → Property Details)'
      : connection.connectorId === 'google_search_console'
      ? 'e.g. sc-domain:example.com or https://example.com/'
      : connection.connectorId === 'google_ads'
      ? 'e.g. 123-456-7890'
      : connection.connectorId === 'microsoft_ads'
      ? 'e.g. 180945123'
      : connection.connectorId === 'meta_ads'
      ? 'e.g. act_123456789'
      : connection.connectorId === 'linkedin_organic'
      ? 'e.g. 2414183'
      : connection.connectorId === 'siteimprove'
      ? 'e.g. 123456789 (or pick a discovered site above)'
      : connection.connectorId === 'sfmc'
      ? 'e.g. 514001234 (Business Unit MID)'
      : connection.connectorId === 'chatgpt_ads'
      ? 'e.g. adacct_123456789 (auto-discovered from your API key)'
      : connection.connectorId === 'google_sheets_source'
      ? 'e.g. 1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
      : connection.connectorId === 'dv360'
      ? 'e.g. 123456789 (DV360 Advertiser ID)'
      : connection.connectorId === 'the_trade_desk'
      ? 'e.g. abc1234 (TTD Advertiser ID)'
      : connection.connectorId === 'tiktok_organic'
      ? 'Auto-discovered from TikTok OAuth'
      : connection.connectorId === 'invoca'
      ? 'e.g. 1234 (Invoca Network ID)'
      : connection.connectorId === 'calltrackingmetrics'
      ? 'e.g. 123456 (or pick a discovered CTM account above)'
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
    if (acc.loginCustomerId) {
      setLoginCustomerId(acc.loginCustomerId);
    }
  };

  const handleCloneAccount = async (acc: DiscoveredAccount) => {
    setCloningId(acc.id);
    setError(null);
    try {
      await api.cloneConnectionAccount(connection.id, {
        accountId: acc.id,
        accountName: acc.name,
        name: `${def.shortName} — ${acc.name}`,
        loginCustomerId: acc.loginCustomerId,
        background: true,
      });
      setAddedIds((prev) => (prev.includes(acc.id) ? prev : [...prev, acc.id]));
      onSaved(`Added "${acc.name}" as a separate connection — syncing in the background!`, 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloningId(null);
    }
  };

  const handleAddAll = async () => {
    if (unconnectedAccounts.length === 0) return;
    setBulkAdding(true);
    setError(null);
    try {
      const res = await api.cloneConnectionAccountsBulk(
        connection.id,
        unconnectedAccounts.map((acc) => ({
          accountId: acc.id,
          accountName: acc.name,
          name: `${def.shortName} — ${acc.name}`,
          loginCustomerId: acc.loginCustomerId,
        }))
      );
      onSaved(
        res.addedCount > 0
          ? `Added ${res.addedCount} ${def.shortName} account(s) — syncing in the background!`
          : 'All discovered accounts are already connected.',
        'success'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBulkAdding(false);
    }
  };

  const handleBackfill = async (days: number) => {
    setBackfillingDays(days);
    setError(null);
    try {
      await api.syncConnection(connection.id, days, true);
      onSaved(`Started ${days}-day historical backfill for "${connection.name}" in the background.`, 'success');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBackfillingDays(null);
    }
  };

  const persistChanges = async (syncNow: boolean) => {
    setError(null);
    setSaving(true);
    try {
      await api.updateConnection(connection.id, {
        name: name.trim(),
        accountId: accountId.trim(),
        accountName: accountName.trim() || name.trim() || accountId.trim(),
        clientName: clientName.trim(),
        loginCustomerId: loginCustomerId.trim() || undefined,
        lookbackDays: Number(lookbackDays) || 30,
        includeBreakdowns: def.supportsBreakdowns ? includeBreakdowns : false,
        syncNow,
        background: true,
      });
      onSaved(
        syncNow
          ? `Saved "${name.trim()}" — syncing in the background!`
          : `Saved "${name.trim()}" and updated stored rows.`,
        'success'
      );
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
                  {unconnectedAccounts.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleAddAll()}
                      disabled={bulkAdding || discovering}
                    >
                      <Plus size={12} />
                      {bulkAdding ? 'Adding All…' : `Add Remaining (${unconnectedAccounts.length})`}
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
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 190, overflowY: 'auto' }}>
                  {accounts.map((acc) => {
                    const isCurrent = acc.id === connection.accountId;
                    const isSelected = accountId === acc.id;
                    const isAlreadyAdded = addedIds.includes(acc.id);
                    return (
                      <div
                        key={acc.id}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: isSelected ? '1px solid var(--accent-primary)' : '1px solid var(--border-subtle)',
                          background: isSelected ? 'var(--accent-primary-soft)' : 'var(--bg-surface)',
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
                        {isCurrent ? (
                          <span className="badge badge-coral">Current</span>
                        ) : isAlreadyAdded ? (
                          <span className="badge badge-ok">Connected</span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={cloningId === acc.id}
                            onClick={() => void handleCloneAccount(acc)}
                            title="Add as a separate new connection using this same login"
                          >
                            <Plus size={12} />
                            {cloningId === acc.id ? 'Adding…' : 'Add New'}
                          </button>
                        )}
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
              <label className="field-label">Account Name (UNO Data &amp; API)</label>
              <input
                className="input"
                placeholder="e.g. Keck Medicine USC"
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
              />
              <span className="field-help">Updates account_name across existing &amp; future rows.</span>
            </div>
          </div>

          <div className="grid-form-2">
            <div className="field-group">
              <label className="field-label">Client / Workspace Tag (Optional)</label>
              <input
                className="input"
                list="uno-existing-clients"
                placeholder="e.g. Keck Medicine USC"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
              />
              <datalist id="uno-existing-clients">
                {existingClients.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              <span className="field-help">Group connected channels into one UNO Data client filter and client_name column.</span>
            </div>
            <div className="field-group">
              <label className="field-label">Default Sync Lookback (Days)</label>
              <input
                type="number"
                min={1}
                max={1095}
                className="input"
                value={lookbackDays}
                onChange={(e) => setLookbackDays(Number(e.target.value))}
              />
              <span className="field-help">Rolling window pulled on scheduled refreshes.</span>
            </div>
          </div>

          {def.supportsBreakdowns && (
            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                cursor: 'pointer',
                fontSize: 12.5,
              }}
            >
              <input
                type="checkbox"
                checked={includeBreakdowns}
                onChange={(e) => setIncludeBreakdowns(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <div>
                <div style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
                  Include Granular Breakdowns
                </div>
                <div style={{ color: 'var(--ink-secondary)', marginTop: 2 }}>
                  Sync{' '}
                  {(def.supportedBreakdownTypes || [])
                    .map((t) =>
                      t === 'age_gender'
                        ? 'Age & Gender'
                        : t === 'search_term'
                        ? 'Search Terms'
                        : t === 'content'
                        ? 'Posts & Videos'
                        : t.charAt(0).toUpperCase() + t.slice(1)
                    )
                    .join(' · ')}{' '}
                  into <span className="mono">uno_looker_breakdowns</span> &amp;{' '}
                  <span className="mono">/api/v1/breakdowns</span> (click <strong>Save &amp; Sync Now</strong> to pull immediately).
                </div>
              </div>
            </label>
          )}

          {connection.accountId && (
            <div className="backfill-box">
              <div className="flex-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div className="flex-row" style={{ gap: 6, fontWeight: 600, fontSize: 12.5 }}>
                  <History size={14} style={{ color: 'var(--teal)' }} />
                  One-Time Historical Backfill
                </div>
                <div className="flex-row" style={{ gap: 6 }}>
                  {[90, 180, 365].map((days) => (
                    <button
                      key={days}
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={backfillingDays !== null || saving}
                      onClick={() => void handleBackfill(days)}
                    >
                      {backfillingDays === days ? 'Starting…' : `Pull ${days}d`}
                    </button>
                  ))}
                </div>
              </div>
              <span className="field-help">
                Pulls historical rows once in the background without changing your daily lookback setting above.
              </span>
            </div>
          )}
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

