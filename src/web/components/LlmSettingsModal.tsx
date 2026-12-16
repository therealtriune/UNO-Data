import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  LLM_PROVIDER_MAP,
  LLM_PROVIDER_PRESETS,
  type LlmProviderConfigSummary,
  type LlmProviderId,
} from '../../shared/ai-dashboards';
import { api, formatRelativeTime } from '../api';

interface Props {
  open: boolean;
  providers: LlmProviderConfigSummary[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

export const LlmSettingsModal: React.FC<Props> = ({ open, providers, onClose, onChanged, onToast }) => {
  const [provider, setProvider] = useState<LlmProviderId>('anthropic');
  const [label, setLabel] = useState('');
  const [model, setModel] = useState(LLM_PROVIDER_MAP.anthropic.defaultModel);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const preset = LLM_PROVIDER_MAP[provider];

  useEffect(() => {
    if (!open) return;
    setModel(preset.defaultModel);
    setBaseUrl(provider === 'custom' ? preset.defaultBaseUrl : '');
    setLabel(`${preset.name}`);
  }, [provider, open, preset.defaultBaseUrl, preset.defaultModel, preset.name]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) {
      onToast('Enter your provider API key first.', 'error');
      return;
    }
    if (!model.trim()) {
      onToast('Enter a model ID.', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.createLlmProvider({
        provider,
        label: label.trim() || preset.name,
        model: model.trim(),
        baseUrl: provider === 'custom' || baseUrl.trim() ? baseUrl.trim() : null,
        apiKey: apiKey.trim(),
        isDefault: isDefault || providers.length === 0,
      });
      setApiKey('');
      onToast('LLM API key encrypted and saved on the server.', 'success');
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save LLM provider', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      const res = await api.testLlmProvider(id);
      if (res.ok) {
        onToast(`Connected cleanly to ${res.model || 'model'}!`, 'success');
      } else {
        onToast(res.error || 'Provider connection test failed', 'error');
      }
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Connection test failed', 'error');
      await onChanged();
    } finally {
      setTestingId(null);
    }
  };

  const handleSetDefault = async (id: string) => {
    try {
      await api.updateLlmProvider(id, { isDefault: true });
      onToast('Default LLM model updated.', 'success');
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update default', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await api.deleteLlmProvider(id);
      onToast('LLM provider removed.', 'success');
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove provider', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-lg" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 760 }}>
        <div className="modal-header">
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={18} style={{ color: 'var(--coral)' }} />
              LLM Models &amp; Encrypted API Keys
            </h3>
            <p className="panel-sub" style={{ marginTop: 4 }}>
              Connect OpenAI (ChatGPT), Anthropic (Claude), Google Gemini (free or paid), Perplexity, or OpenRouter.
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Security Notice */}
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '12px 14px',
              borderRadius: 12,
              background: 'rgba(31, 107, 92, 0.08)',
              border: '1px solid rgba(31, 107, 92, 0.22)',
              fontSize: 12.5,
              lineHeight: 1.5,
            }}
          >
            <ShieldCheck size={18} style={{ color: 'var(--teal)', flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Server-side AES-256-GCM Encryption &amp; Zero-Data-Leakage Architecture:</strong>{' '}
              Your LLM keys are encrypted on the server inside PostgreSQL — never stored in browser{' '}
              <code>localStorage</code> and never sent back to the client. When generating dashboards, the LLM only
              receives schema metadata (metric/dimension IDs), never your raw Google Ads/GA4 numbers.
            </div>
          </div>

          {/* Saved Providers List */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)', marginBottom: 8 }}>
              Configured Models ({providers.length})
            </div>
            {providers.length === 0 ? (
              <div
                style={{
                  padding: '16px 14px',
                  borderRadius: 12,
                  border: '1px dashed var(--border-strong)',
                  color: 'var(--ink-muted)',
                  fontSize: 13,
                }}
              >
                No API keys saved yet. Add a provider below, or use the <strong>Bring Your Own Chat</strong> tab in the
                studio to paste HTML directly from ChatGPT, Claude, Gemini, or Perplexity without an API key.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {providers.map((p) => {
                  const meta = LLM_PROVIDER_MAP[p.provider];
                  return (
                    <div
                      key={p.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '11px 14px',
                        borderRadius: 12,
                        background: 'var(--bg-surface)',
                        border: p.isDefault
                          ? '1.5px solid var(--teal)'
                          : '1px solid var(--border-subtle)',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 13.5 }}>{p.label}</strong>
                          <span className="pill" style={{ fontSize: 11 }}>{meta?.name || p.provider}</span>
                          <code style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>{p.model}</code>
                          {p.isDefault && (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                fontSize: 11,
                                fontWeight: 600,
                                color: 'var(--teal)',
                                background: 'rgba(31,107,92,0.12)',
                                padding: '2px 8px',
                                borderRadius: 99,
                              }}
                            >
                              <Star size={11} /> Default
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <span className="mono">Key: {p.keyHint}</span>
                          {p.lastTestStatus === 'ok' && (
                            <span style={{ color: 'var(--teal)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <CheckCircle2 size={12} /> Verified {formatRelativeTime(p.lastTestedAt)}
                            </span>
                          )}
                          {p.lastTestStatus === 'error' && (
                            <span style={{ color: 'var(--status-err)', display: 'inline-flex', alignItems: 'center', gap: 4 }} title={p.lastTestError || ''}>
                              <XCircle size={12} /> Failed: {(p.lastTestError || '').slice(0, 60)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {!p.isDefault && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => handleSetDefault(p.id)}
                          >
                            Make Default
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={testingId === p.id}
                          onClick={() => handleTest(p.id)}
                        >
                          <RefreshCw size={12} className={testingId === p.id ? 'spin' : ''} />
                          {testingId === p.id ? 'Testing…' : 'Test'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={deletingId === p.id}
                          onClick={() => handleDelete(p.id)}
                          title="Delete provider"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Add New Provider Form */}
          <form
            onSubmit={handleSave}
            style={{
              padding: 16,
              borderRadius: 14,
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Plus size={15} /> Add LLM Provider
              </strong>
              <a
                href={preset.docsUrl}
                target="_blank"
                rel="noreferrer"
                style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                Get {preset.name} API Key <ExternalLink size={12} />
              </a>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label className="field">
                <span>Provider</span>
                <select
                  className="input"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as LlmProviderId)}
                >
                  {LLM_PROVIDER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.hasFreeTier ? '(Free & Paid)' : '(Paid API)'}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Display Label</span>
                <input
                  className="input"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={preset.name}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label className="field">
                <span>Model ID</span>
                <input
                  className="input mono"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={preset.defaultModel}
                  list={`llm-models-${provider}`}
                />
                <datalist id={`llm-models-${provider}`}>
                  {preset.suggestedModels.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </label>

              <label className="field">
                <span>
                  <KeyRound size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  API Key (stored encrypted server-side)
                </span>
                <input
                  className="input mono"
                  type="password"
                  autoComplete="new-password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={preset.keyPlaceholder}
                />
              </label>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {preset.suggestedModels.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`btn btn-sm ${model === m ? 'btn-primary' : 'btn-ghost'}`}
                  style={{ fontSize: 11.5, padding: '3px 9px' }}
                  onClick={() => setModel(m)}
                >
                  {m}
                </button>
              ))}
            </div>

            {provider === 'custom' && (
              <label className="field">
                <span>Custom HTTPS Base URL (OpenAI-compatible)</span>
                <input
                  className="input mono"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.groq.com/openai/v1"
                />
              </label>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                />
                Set as default model for AI Dashboards
              </label>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Encrypting & Saving…' : 'Save Encrypted Key'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
