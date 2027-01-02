import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  KeyRound,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  LLM_PROVIDER_MAP,
  LLM_PROVIDER_PRESETS,
  type DiscoveredLlmModel,
  type LlmProviderConfigSummary,
  type LlmProviderId,
} from '../../shared/ai-dashboards';
import { api, formatRelativeTime } from '../api';
import { useModalA11y } from '../utils/useModalA11y';

interface Props {
  open: boolean;
  providers: LlmProviderConfigSummary[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

const CUSTOM_MODEL_SENTINEL = '__custom__';

type ModalTab = 'connected' | 'add';

export const LlmSettingsModal: React.FC<Props> = ({ open, providers, onClose, onChanged, onToast }) => {
  const dialogRef = useModalA11y<HTMLDivElement>(open, onClose);
  const [tab, setTab] = useState<ModalTab>(() => (providers.length > 0 ? 'connected' : 'add'));

  // Add API Key form state
  const [provider, setProvider] = useState<LlmProviderId>('anthropic');
  const [model, setModel] = useState(LLM_PROVIDER_MAP.anthropic.defaultModel);
  const [useCustomModel, setUseCustomModel] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [saving, setSaving] = useState(false);

  // Live model discovery for Add form
  const [discoveredModels, setDiscoveredModels] = useState<DiscoveredLlmModel[]>([]);
  const [discovering, setDiscovering] = useState(false);

  // Sign in with ChatGPT OAuth state
  const [chatgptStarting, setChatgptStarting] = useState(false);
  const [chatgptCompleting, setChatgptCompleting] = useState(false);
  const [chatgptAuthUrl, setChatgptAuthUrl] = useState<string | null>(null);
  const [chatgptReconnectLabel, setChatgptReconnectLabel] = useState<string | null>(null);
  const [chatgptCallbackUrl, setChatgptCallbackUrl] = useState('');

  // OpenRouter 1-click OAuth state
  const [openRouterConnecting, setOpenRouterConnecting] = useState(false);

  // Saved provider inline edit & discovery
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editApiKey, setEditApiKey] = useState('');
  const [editModel, setEditModel] = useState('');
  const [editUseCustom, setEditUseCustom] = useState(false);
  const [editModels, setEditModels] = useState<DiscoveredLlmModel[]>([]);
  const [editDiscovering, setEditDiscovering] = useState(false);
  const [editSaving, setEditSaving] = useState(false);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const preset = LLM_PROVIDER_MAP[provider];

  // Reset active tab cleanly when modal opens
  useEffect(() => {
    if (!open) return;
    setTab(providers.length > 0 ? 'connected' : 'add');
    setEditingId(null);
    setChatgptAuthUrl(null);
    setChatgptReconnectLabel(null);
    setChatgptCallbackUrl('');
  }, [open, providers.length > 0]);

  useEffect(() => {
    if (!open) return;
    setModel(preset.defaultModel);
    setUseCustomModel(false);
    setBaseUrl(provider === 'custom' ? preset.defaultBaseUrl : '');
    setDiscoveredModels([]);
  }, [provider, open, preset.defaultBaseUrl, preset.defaultModel]);

  // Listen for OpenRouter OAuth popup completion postMessage
  useEffect(() => {
    if (!open) return;
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const d = event.data as {
        type?: string;
        ok?: boolean;
        label?: string;
        error?: string;
      } | null;
      if (!d || d.type !== 'uno:llm-oauth-complete') return;
      setOpenRouterConnecting(false);
      if (d.ok) {
        onToast(`${d.label || 'OpenRouter'} connected via OAuth!`, 'success');
        setTab('connected');
        void onChanged();
      } else {
        onToast(d.error || 'OpenRouter OAuth failed.', 'error');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [open, onChanged, onToast]);

  const addModelOptions = useMemo<DiscoveredLlmModel[]>(() => {
    if (discoveredModels.length > 0) return discoveredModels;
    return preset.suggestedModels.map((id) => ({ id, label: id }));
  }, [discoveredModels, preset.suggestedModels]);

  if (!open) return null;

  const toSafeHttpUrl = (raw?: string | null): string | null => {
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
    } catch {
      return null;
    }
  };

  const handleStartChatGptOAuth = async (reconnectProvider?: LlmProviderConfigSummary) => {
    setChatgptStarting(true);
    try {
      const res = await api.startChatGptOAuth({
        reconnectProviderId: reconnectProvider?.id,
        isDefault: !reconnectProvider,
      });
      const safeUrl = toSafeHttpUrl(res.authorizeUrl);
      if (!safeUrl) {
        throw new Error('Server returned an invalid authorization URL.');
      }
      setChatgptAuthUrl(safeUrl);
      setChatgptReconnectLabel(reconnectProvider ? reconnectProvider.label : null);
      setChatgptCallbackUrl('');
      window.open(safeUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to start ChatGPT OAuth', 'error');
    } finally {
      setChatgptStarting(false);
    }
  };

  const handlePasteCallbackFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text?.trim()) {
        setChatgptCallbackUrl(text.trim());
      } else {
        onToast('Clipboard is empty. Copy the callback URL from the ChatGPT tab address bar first.', 'error');
      }
    } catch {
      onToast('Clipboard access was blocked by the browser. Paste the URL manually with Cmd/Ctrl+V.', 'error');
    }
  };

  const handleCompleteChatGptOAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatgptCallbackUrl.trim()) {
      onToast('Paste the full callback URL from the browser address bar first.', 'error');
      return;
    }
    setChatgptCompleting(true);
    try {
      const res = await api.completeChatGptOAuth({
        callbackUrl: chatgptCallbackUrl.trim(),
        isDefault: !chatgptReconnectLabel,
      });
      setChatgptAuthUrl(null);
      setChatgptReconnectLabel(null);
      setChatgptCallbackUrl('');
      setTab('connected');
      onToast(`Connected ${res.provider.label} (${res.provider.model}) via ChatGPT OAuth!`, 'success');
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not complete ChatGPT sign-in', 'error');
    } finally {
      setChatgptCompleting(false);
    }
  };

  const handleConnectOpenRouterOAuth = async () => {
    setOpenRouterConnecting(true);
    try {
      const res = await api.startOpenRouterOAuth({ isDefault: providers.length === 0 });
      const safeUrl = toSafeHttpUrl(res.authorizeUrl);
      if (!safeUrl) {
        throw new Error('Server returned an invalid authorization URL.');
      }
      const popup = window.open(safeUrl, 'uno_openrouter_oauth', 'width=540,height=680,noopener,noreferrer');
      if (!popup) {
        window.location.href = safeUrl;
      }
    } catch (err) {
      setOpenRouterConnecting(false);
      onToast(err instanceof Error ? err.message : 'Failed to start OpenRouter OAuth', 'error');
    }
  };

  const handleDiscoverForForm = async () => {
    if (provider !== 'openrouter' && !apiKey.trim()) {
      onToast('Paste your API key first to fetch live models from this provider.', 'error');
      return;
    }
    setDiscovering(true);
    try {
      const res = await api.discoverLlmModels({
        provider,
        apiKey: apiKey.trim() || undefined,
        baseUrl: provider === 'custom' || baseUrl.trim() ? baseUrl.trim() : null,
      });
      if (res.models.length === 0) {
        onToast('No models returned by this provider. You can still enter a custom model ID.', 'error');
      } else {
        setDiscoveredModels(res.models);
        if (!res.models.some((m) => m.id === model)) {
          setModel(res.models[0].id);
          setUseCustomModel(false);
        }
        onToast(`Loaded ${res.models.length} live models from ${preset.name}.`, 'success');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to fetch live models', 'error');
    } finally {
      setDiscovering(false);
    }
  };

  const handleStartEditSaved = async (p: LlmProviderConfigSummary) => {
    setEditingId(p.id);
    setEditLabel(p.label);
    setEditApiKey('');
    setEditModel(p.model);
    const pPreset = LLM_PROVIDER_MAP[p.provider];
    const fallbackOpts = (pPreset?.suggestedModels || []).map((id) => ({ id, label: id }));
    setEditModels(fallbackOpts);
    setEditUseCustom(!fallbackOpts.some((m) => m.id === p.model));

    if (pPreset?.supportsLiveDiscovery || p.authMode === 'oauth_chatgpt') {
      setEditDiscovering(true);
      try {
        const res = await api.listSavedProviderModels(p.id);
        if (res.models.length > 0) {
          setEditModels(res.models);
          const foundInLive = res.models.some((m) => m.id === p.model);
          if (!foundInLive) {
            setEditModel(res.models[0].id);
            setEditUseCustom(false);
          } else {
            setEditUseCustom(false);
          }
        }
      } catch {
        // Keep preset list if live lookup fails
      } finally {
        setEditDiscovering(false);
      }
    }
  };

  const handleSaveEditSaved = async (id: string) => {
    if (!editModel.trim()) {
      onToast('Select or enter a model ID.', 'error');
      return;
    }
    setEditSaving(true);
    try {
      const payload: { label?: string; model?: string; apiKey?: string } = {
        model: editModel.trim(),
      };
      if (editLabel.trim()) payload.label = editLabel.trim();
      if (editApiKey.trim()) payload.apiKey = editApiKey.trim();
      await api.updateLlmProvider(id, payload);
      setEditingId(null);
      setEditApiKey('');
      onToast('Model settings saved.', 'success');
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update provider', 'error');
    } finally {
      setEditSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) {
      onToast('Paste your provider API key first.', 'error');
      return;
    }
    if (!model.trim()) {
      onToast('Select or enter a model ID.', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.createLlmProvider({
        provider,
        label: preset.name,
        model: model.trim(),
        baseUrl: provider === 'custom' || baseUrl.trim() ? baseUrl.trim() : null,
        apiKey: apiKey.trim(),
        isDefault: isDefault || providers.length === 0,
      });
      setApiKey('');
      setDiscoveredModels([]);
      setTab('connected');
      onToast(`${preset.name} saved and encrypted on the server.`, 'success');
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save API key', 'error');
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
      onToast('Default model updated.', 'success');
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update default', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await api.deleteLlmProvider(id);
      if (editingId === id) setEditingId(null);
      onToast('Model disconnected.', 'success');
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove provider', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const selectedAddDropdownValue = useCustomModel
    ? CUSTOM_MODEL_SENTINEL
    : addModelOptions.some((m) => m.id === model)
    ? model
    : CUSTOM_MODEL_SENTINEL;

  const renderChatGptCallbackDrawer = () => {
    if (!chatgptAuthUrl) return null;
    return (
      <form
        onSubmit={handleCompleteChatGptOAuth}
        style={{
          padding: 14,
          borderRadius: 13,
          background: '#FAF8F5',
          border: '1px solid var(--border-strong)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <strong style={{ fontSize: 13 }}>
            {chatgptReconnectLabel ? `Reconnect ${chatgptReconnectLabel}` : 'Finish ChatGPT Sign-In'}
          </strong>
          <div style={{ display: 'flex', gap: 4 }}>
            <a
              href={toSafeHttpUrl(chatgptAuthUrl) || '#'}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-ghost btn-sm"
              style={{ fontSize: 11.5 }}
            >
              Reopen tab <ExternalLink size={11} />
            </a>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ fontSize: 11.5 }}
              onClick={() => {
                setChatgptAuthUrl(null);
                setChatgptReconnectLabel(null);
                setChatgptCallbackUrl('');
              }}
            >
              Cancel
            </button>
          </div>
        </div>
        <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.55 }}>
          <li>Approve access in the ChatGPT tab that opened.</li>
          <li>
            Copy the full <code>http://127.0.0.1:1455/auth/callback?...</code> URL from its address bar (the &ldquo;can&rsquo;t be reached&rdquo; page is normal).
          </li>
          <li>Paste it below to finish connecting.</li>
        </ol>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="input mono"
            style={{ flex: 1, minWidth: 0, fontSize: 12, background: 'var(--bg-surface)' }}
            placeholder="http://127.0.0.1:1455/auth/callback?code=..."
            value={chatgptCallbackUrl}
            onChange={(e) => setChatgptCallbackUrl(e.target.value)}
            autoFocus
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void handlePasteCallbackFromClipboard()}
            title="Paste from clipboard"
          >
            <ClipboardPaste size={13} />
          </button>
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={chatgptCompleting || !chatgptCallbackUrl.trim()}
          >
            <Check size={13} /> {chatgptCompleting ? 'Connecting…' : 'Finish'}
          </button>
        </div>
      </form>
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="modal-dialog llm-modal-dialog"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="llm-modal-title"
      >
        {/* Crisp Header */}
        <div className="modal-header" style={{ padding: '16px 20px 14px', borderBottom: '1px solid var(--border-subtle)' }}>
          <div>
            <h2 id="llm-modal-title" style={{ margin: 0, fontSize: 16.5, fontWeight: 650, letterSpacing: '-0.015em' }}>
              AI Models
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--ink-muted)' }}>
              Connect a subscription with OAuth or add a provider API key.
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ padding: '16px 20px 18px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Segmented Switcher */}
          <div className="llm-modal-tabs">
            <button
              type="button"
              className={`llm-modal-tab ${tab === 'connected' ? 'active' : ''}`}
              onClick={() => setTab('connected')}
            >
              <span>Connected</span>
              <span
                style={{
                  fontSize: 11,
                  padding: '1px 6px',
                  borderRadius: 99,
                  background: tab === 'connected' ? 'var(--bg-canvas)' : '#18181B0F',
                  color: 'var(--ink-secondary)',
                }}
              >
                {providers.length}
              </span>
            </button>
            <button
              type="button"
              className={`llm-modal-tab ${tab === 'add' ? 'active' : ''}`}
              onClick={() => setTab('add')}
            >
              <Plus size={13} />
              <span>Add Model</span>
            </button>
          </div>

          {/* TAB 1: CONNECTED MODELS */}
          {tab === 'connected' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {renderChatGptCallbackDrawer()}

              {providers.length === 0 ? (
                <div
                  style={{
                    padding: '28px 20px',
                    borderRadius: 13,
                    border: '1px dashed var(--border-strong)',
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-primary)' }}>
                    No AI models connected yet
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', maxWidth: 360 }}>
                    Sign in with your ChatGPT plan, connect OpenRouter in one click, or add an API key.
                  </div>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab('add')}>
                    <Plus size={13} /> Add Model
                  </button>
                </div>
              ) : (
                <>
                  {providers.map((p) => {
                    const meta = LLM_PROVIDER_MAP[p.provider];
                    const isEditing = editingId === p.id;
                    const isChatGptOAuth = p.authMode === 'oauth_chatgpt';
                    const isOpenRouterOAuth = p.authMode === 'oauth_openrouter';
                    const editDropdownValue = editUseCustom
                      ? CUSTOM_MODEL_SENTINEL
                      : editModels.some((m) => m.id === editModel)
                      ? editModel
                      : CUSTOM_MODEL_SENTINEL;

                    return (
                      <div key={p.id} className="llm-provider-row">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: 13.5, color: 'var(--ink-primary)' }}>{p.label}</strong>
                              <code
                                style={{
                                  fontSize: 11.5,
                                  padding: '1px 6px',
                                  borderRadius: 6,
                                  background: 'var(--bg-canvas)',
                                  color: 'var(--ink-secondary)',
                                }}
                              >
                                {p.model}
                              </code>
                              {p.isDefault && (
                                <span
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: 600,
                                    color: 'var(--teal)',
                                    background: '#1F6B5C1A',
                                    padding: '2px 7px',
                                    borderRadius: 99,
                                  }}
                                >
                                  Default
                                </span>
                              )}
                            </div>

                            <div
                              style={{
                                fontSize: 11.5,
                                color: 'var(--ink-muted)',
                                marginTop: 4,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap',
                              }}
                            >
                              <span>
                                {isChatGptOAuth
                                  ? p.accountEmail || 'ChatGPT OAuth'
                                  : isOpenRouterOAuth
                                  ? 'OpenRouter OAuth'
                                  : p.keyHint}
                              </span>
                              {p.lastTestStatus === 'ok' && (
                                <span style={{ color: 'var(--teal)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                  <CheckCircle2 size={11} /> Verified {formatRelativeTime(p.lastTestedAt)}
                                </span>
                              )}
                              {isChatGptOAuth && (
                                <a
                                  href="https://chatgpt.com/settings/usage"
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{ color: 'var(--ink-secondary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                >
                                  Usage <ExternalLink size={10} />
                                </a>
                              )}
                            </div>

                            {p.lastTestStatus === 'error' && p.lastTestError && (
                              <div
                                style={{
                                  marginTop: 6,
                                  fontSize: 11.5,
                                  color: 'var(--status-err)',
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: 5,
                                  lineHeight: 1.4,
                                  wordBreak: 'break-word',
                                }}
                              >
                                <XCircle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
                                <span>{p.lastTestError}</span>
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                            {!p.isDefault && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ fontSize: 11.5, padding: '4px 7px' }}
                                onClick={() => handleSetDefault(p.id)}
                              >
                                Set default
                              </button>
                            )}
                            {isChatGptOAuth && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ padding: '4px 7px' }}
                                onClick={() => void handleStartChatGptOAuth(p)}
                                title="Reconnect ChatGPT OAuth"
                              >
                                <Link2 size={13} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '4px 7px' }}
                              onClick={() => (isEditing ? setEditingId(null) : void handleStartEditSaved(p))}
                              title="Edit model or label"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              style={{ fontSize: 11.5, padding: '4px 9px' }}
                              disabled={testingId === p.id}
                              onClick={() => handleTest(p.id)}
                            >
                              <RefreshCw size={11} className={testingId === p.id ? 'spin' : ''} />
                              {testingId === p.id ? 'Testing' : 'Test'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '4px 6px', color: 'var(--ink-muted)' }}
                              disabled={deletingId === p.id}
                              onClick={() => handleDelete(p.id)}
                              title="Disconnect and remove"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>

                        {/* Inline Model / Label Editor */}
                        {isEditing && (
                          <div
                            style={{
                              padding: '10px 12px',
                              borderRadius: 10,
                              background: '#FAF8F5',
                              border: '1px solid var(--border-subtle)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 8,
                            }}
                          >
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                              <input
                                className="input"
                                style={{ fontSize: 12.5, background: 'var(--bg-surface)' }}
                                value={editLabel}
                                onChange={(e) => setEditLabel(e.target.value)}
                                placeholder="Display label"
                              />
                              <select
                                className="input"
                                style={{ fontSize: 12.5, background: 'var(--bg-surface)' }}
                                value={editDropdownValue}
                                onChange={(e) => {
                                  if (e.target.value === CUSTOM_MODEL_SENTINEL) {
                                    setEditUseCustom(true);
                                  } else {
                                    setEditUseCustom(false);
                                    setEditModel(e.target.value);
                                  }
                                }}
                              >
                                {editModels.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.label}
                                  </option>
                                ))}
                                <option value={CUSTOM_MODEL_SENTINEL}>Custom model ID…</option>
                              </select>
                            </div>
                            {editUseCustom && (
                              <input
                                className="input mono"
                                style={{ fontSize: 12, background: 'var(--bg-surface)' }}
                                value={editModel}
                                onChange={(e) => setEditModel(e.target.value)}
                                placeholder="Exact model ID…"
                              />
                            )}
                            {!isChatGptOAuth && (
                              <input
                                type="password"
                                className="input mono"
                                style={{ fontSize: 12, background: 'var(--bg-surface)' }}
                                value={editApiKey}
                                onChange={(e) => setEditApiKey(e.target.value)}
                                placeholder="Replace API key (leave blank to keep current)"
                                autoComplete="off"
                              />
                            )}
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                              <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                                {editDiscovering
                                  ? `Refreshing models from ${isChatGptOAuth ? 'ChatGPT' : meta?.name || p.provider}…`
                                  : `${editModels.length} models available`}
                              </span>
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => setEditingId(null)}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={editSaving}
                                  onClick={() => handleSaveEditSaved(p.id)}
                                >
                                  <Check size={12} /> {editSaving ? 'Saving…' : 'Save'}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ alignSelf: 'flex-start', color: 'var(--ink-secondary)', marginTop: 2 }}
                    onClick={() => setTab('add')}
                  >
                    <Plus size={13} /> Connect another model
                  </button>
                </>
              )}
            </div>
          )}

          {/* TAB 2: ADD MODEL (OAUTH + API KEY) */}
          {tab === 'add' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* OAuth Cards */}
              <div className="llm-oauth-grid">
                <div className="llm-oauth-card">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <strong style={{ fontSize: 13.5 }}>ChatGPT Plan</strong>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          color: 'var(--teal)',
                          background: '#1F6B5C1A',
                          padding: '2px 7px',
                          borderRadius: 99,
                        }}
                      >
                        OAuth
                      </span>
                    </div>
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.4 }}>
                      Use your Plus, Pro, or Business subscription directly.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ background: '#1E1C1A', color: '#FFFFFF', justifyContent: 'center', padding: '8px 12px' }}
                    disabled={chatgptStarting}
                    onClick={() => void handleStartChatGptOAuth()}
                  >
                    <Sparkles size={13} />
                    {chatgptStarting ? 'Opening ChatGPT…' : 'Continue with ChatGPT'}
                  </button>
                </div>

                <div className="llm-oauth-card">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <strong style={{ fontSize: 13.5 }}>OpenRouter</strong>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          color: 'var(--ink-secondary)',
                          background: 'var(--bg-canvas)',
                          padding: '2px 7px',
                          borderRadius: 99,
                        }}
                      >
                        1-Click
                      </span>
                    </div>
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.4 }}>
                      25+ free models and 500+ paid models (Claude, Gemini, Grok).
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ justifyContent: 'center', padding: '8px 12px' }}
                    disabled={openRouterConnecting}
                    onClick={() => void handleConnectOpenRouterOAuth()}
                  >
                    <Link2 size={13} />
                    {openRouterConnecting ? 'Waiting…' : 'Connect OpenRouter'}
                  </button>
                </div>
              </div>

              {renderChatGptCallbackDrawer()}

              <div className="llm-divider">or connect with an API key</div>

              {/* Clean API Key Form */}
              <form onSubmit={handleSave} className="llm-api-form">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>Provider</span>
                  <a
                    href={preset.docsUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--coral-dark)', fontWeight: 500 }}
                  >
                    Get {preset.name} key <ExternalLink size={11} />
                  </a>
                </div>
                <select
                  className="input"
                  style={{ background: 'var(--bg-surface)', fontSize: 13 }}
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as LlmProviderId)}
                >
                  {LLM_PROVIDER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.hasFreeTier ? '(Free & Paid)' : ''}
                    </option>
                  ))}
                </select>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <label className="field" style={{ margin: 0 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>API Key</span>
                    <input
                      className="input mono"
                      style={{ background: 'var(--bg-surface)', fontSize: 12.5 }}
                      type="password"
                      autoComplete="new-password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={preset.keyPlaceholder}
                    />
                  </label>

                  <label className="field" style={{ margin: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                        Model {discoveredModels.length > 0 ? `(${discoveredModels.length})` : ''}
                      </span>
                      {preset.supportsLiveDiscovery && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '0 4px', height: 'auto', fontSize: 11, color: 'var(--ink-muted)' }}
                          disabled={discovering}
                          onClick={handleDiscoverForForm}
                          title="Fetch live available models from provider"
                        >
                          <RefreshCw size={11} className={discovering ? 'spin' : ''} />
                          {discovering ? 'Loading' : 'Live list'}
                        </button>
                      )}
                    </div>
                    <select
                      className="input"
                      style={{ background: 'var(--bg-surface)', fontSize: 12.5 }}
                      value={selectedAddDropdownValue}
                      onChange={(e) => {
                        if (e.target.value === CUSTOM_MODEL_SENTINEL) {
                          setUseCustomModel(true);
                        } else {
                          setUseCustomModel(false);
                          setModel(e.target.value);
                        }
                      }}
                    >
                      {addModelOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                      <option value={CUSTOM_MODEL_SENTINEL}>Custom model ID…</option>
                    </select>
                  </label>
                </div>

                {useCustomModel && (
                  <input
                    className="input mono"
                    style={{ background: 'var(--bg-surface)', fontSize: 12.5 }}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={preset.defaultModel}
                  />
                )}

                {provider === 'custom' && (
                  <input
                    className="input mono"
                    style={{ background: 'var(--bg-surface)', fontSize: 12.5 }}
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="Custom HTTPS Base URL (e.g. https://api.groq.com/openai/v1)"
                  />
                )}

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={isDefault}
                      onChange={(e) => setIsDefault(e.target.checked)}
                    />
                    Set as default
                  </label>
                  <button type="submit" className="btn btn-primary btn-sm" style={{ padding: '7px 14px' }} disabled={saving}>
                    <KeyRound size={12} /> {saving ? 'Saving…' : 'Save Model'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        {/* Quiet 1-Line Trust Footer */}
        <div className="llm-modal-trust">
          <ShieldCheck size={14} style={{ color: 'var(--teal)', flexShrink: 0 }} />
          <span>Encrypted server-side (AES-256) · Only schema metadata is sent to AI models, never raw client numbers.</span>
        </div>
      </div>
    </div>
  );
};
