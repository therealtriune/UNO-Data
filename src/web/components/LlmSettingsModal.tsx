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
  Star,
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

interface Props {
  open: boolean;
  providers: LlmProviderConfigSummary[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

const CUSTOM_MODEL_SENTINEL = '__custom__';

export const LlmSettingsModal: React.FC<Props> = ({ open, providers, onClose, onChanged, onToast }) => {
  // Add API Key form state
  const [provider, setProvider] = useState<LlmProviderId>('anthropic');
  const [label, setLabel] = useState('');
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

  useEffect(() => {
    if (!open) return;
    setModel(preset.defaultModel);
    setUseCustomModel(false);
    setBaseUrl(provider === 'custom' ? preset.defaultBaseUrl : '');
    setLabel(preset.name);
    setDiscoveredModels([]);
  }, [provider, open, preset.defaultBaseUrl, preset.defaultModel, preset.name]);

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

  const handleStartChatGptOAuth = async (reconnectProvider?: LlmProviderConfigSummary) => {
    setChatgptStarting(true);
    try {
      const res = await api.startChatGptOAuth({
        reconnectProviderId: reconnectProvider?.id,
        isDefault: !reconnectProvider,
      });
      setChatgptAuthUrl(res.authorizeUrl);
      setChatgptReconnectLabel(reconnectProvider ? reconnectProvider.label : null);
      setChatgptCallbackUrl('');
      window.open(res.authorizeUrl, '_blank', 'noopener,noreferrer');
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
      onToast(
        `Connected ${res.provider.label} (${res.provider.model}) via ChatGPT OAuth!`,
        'success'
      );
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
      const popup = window.open(res.authorizeUrl, 'uno_openrouter_oauth', 'width=540,height=680');
      if (!popup) {
        // Fallback if popup blocker intercepted
        window.location.href = res.authorizeUrl;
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
        onToast('No models returned by this provider. You can still type a custom model ID.', 'error');
      } else {
        setDiscoveredModels(res.models);
        if (!res.models.some((m) => m.id === model)) {
          setModel(res.models[0].id);
          setUseCustomModel(false);
        }
        onToast(`Loaded ${res.models.length} live models from ${preset.name}!`, 'success');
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

    // Automatically fetch live models using the server-encrypted key or OAuth session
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
        // Keep presets if live list fails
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
      onToast(
        payload.apiKey ? 'Provider and encrypted key updated! Click Test to verify.' : 'Provider updated! Click Test to verify.',
        'success'
      );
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
      onToast('Enter your provider API key first.', 'error');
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
        label: label.trim() || preset.name,
        model: model.trim(),
        baseUrl: provider === 'custom' || baseUrl.trim() ? baseUrl.trim() : null,
        apiKey: apiKey.trim(),
        isDefault: isDefault || providers.length === 0,
      });
      setApiKey('');
      setDiscoveredModels([]);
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
      if (editingId === id) setEditingId(null);
      onToast('LLM provider disconnected and removed.', 'success');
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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-lg" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 800 }}>
        <div className="modal-header">
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <Sparkles size={18} style={{ color: 'var(--coral)' }} />
              Connect AI Subscriptions &amp; Models
            </h3>
            <p className="panel-sub" style={{ marginTop: 4 }}>
              Sign in with your paid ChatGPT subscription via OAuth, connect OpenRouter in one click, or save encrypted API keys.
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Primary OAuth Subscription Sign-In Panel */}
          <div
            style={{
              padding: 16,
              borderRadius: 14,
              background:
                'linear-gradient(135deg, rgba(31, 107, 92, 0.07), rgba(250, 111, 97, 0.06))',
              border: '1.5px solid rgba(31, 107, 92, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div>
                <strong style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Link2 size={15} style={{ color: 'var(--teal)' }} />
                  Connect via OAuth (No API Key Needed)
                </strong>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                  Use your existing paid ChatGPT Go, Plus, Pro, or Business subscription directly without buying separate API credits.
                </div>
              </div>
              <a
                href="https://chatgpt.com/settings/usage"
                target="_blank"
                rel="noreferrer"
                style={{ fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--teal)', fontWeight: 600 }}
              >
                Manage ChatGPT limits <ExternalLink size={11} />
              </a>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{
                  background: '#18181B',
                  color: '#FFFFFF',
                  justifyContent: 'center',
                  padding: '10px 14px',
                  fontWeight: 600,
                }}
                disabled={chatgptStarting}
                onClick={() => void handleStartChatGptOAuth()}
              >
                <Sparkles size={14} />
                {chatgptStarting ? 'Opening ChatGPT...' : 'Continue with ChatGPT'}
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                style={{ justifyContent: 'center', padding: '10px 14px', fontWeight: 600 }}
                disabled={openRouterConnecting}
                onClick={() => void handleConnectOpenRouterOAuth()}
              >
                <Link2 size={14} />
                {openRouterConnecting ? 'Waiting for OpenRouter...' : 'Connect OpenRouter (1-Click OAuth)'}
              </button>
            </div>

            {/* Guided Step-2 Callback Paste Box after clicking Continue with ChatGPT */}
            {chatgptAuthUrl && (
              <form
                onSubmit={handleCompleteChatGptOAuth}
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-strong)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <strong style={{ fontSize: 12.5 }}>
                    {chatgptReconnectLabel
                      ? `Finish Reconnecting ${chatgptReconnectLabel}`
                      : 'Complete Sign in with ChatGPT'}
                  </strong>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <a
                      href={chatgptAuthUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-ghost btn-sm"
                      style={{ fontSize: 11.5 }}
                    >
                      Reopen Sign-In Tab <ExternalLink size={11} />
                    </a>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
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
                  <li>In the ChatGPT tab that opened, sign in and approve <strong>Use your ChatGPT plan</strong>.</li>
                  <li>
                    Your browser will redirect to <code>http://127.0.0.1:1455/auth/callback?...</code> and show a &ldquo;This site can&rsquo;t be reached&rdquo; page. That is expected.
                  </li>
                  <li>Copy the entire URL from that tab&rsquo;s address bar, paste it below, and click <strong>Finish Connection</strong>.</li>
                </ol>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="input mono"
                    style={{ flex: 1, minWidth: 260, fontSize: 12 }}
                    placeholder="http://127.0.0.1:1455/auth/callback?code=...&state=...&client_id=..."
                    value={chatgptCallbackUrl}
                    onChange={(e) => setChatgptCallbackUrl(e.target.value)}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handlePasteCallbackFromClipboard()}
                  >
                    <ClipboardPaste size={13} /> Paste
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={chatgptCompleting || !chatgptCallbackUrl.trim()}
                  >
                    <Check size={13} /> {chatgptCompleting ? 'Connecting...' : 'Finish Connection'}
                  </button>
                </div>
              </form>
            )}

            <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
              <strong>Note on Claude &amp; Gemini subscriptions:</strong> Anthropic and Google do not permit consumer OAuth in custom third-party web apps. If you have Claude Max/Ultra/Team or Google AI Pro/Ultra, claim your included monthly API credits in Claude Console or Google AI Studio and add the key below, or use the <strong>External Chat</strong> option in the Launchpad.
            </div>
          </div>

          {/* Security Notice */}
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '10px 14px',
              borderRadius: 12,
              background: 'rgba(31, 107, 92, 0.06)',
              border: '1px solid rgba(31, 107, 92, 0.18)',
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            <ShieldCheck size={16} style={{ color: 'var(--teal)', flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Server-side AES-256-GCM Encryption &amp; Zero-Data-Leakage Architecture:</strong>{' '}
              OAuth tokens and AI model keys are encrypted on the server inside UNO Data, never stored in browser{' '}
              <code>localStorage</code>, and never returned to the client. When generating dashboards, the model only
              receives schema metadata (metric/dimension IDs), never your raw account numbers.
            </div>
          </div>

          {/* Saved Providers List */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)', marginBottom: 8 }}>
              Connected Models ({providers.length})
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
                No models connected yet. Click <strong>Continue with ChatGPT</strong> above, add an API key below, or use <strong>External Chat</strong> in UNO Data to paste HTML from your chat tab.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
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
                    <div
                      key={p.id}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                        padding: '12px 14px',
                        borderRadius: 12,
                        background: 'var(--bg-surface)',
                        border: p.isDefault
                          ? '1.5px solid var(--teal)'
                          : '1px solid var(--border-subtle)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 13.5 }}>{p.label}</strong>
                            <span className="pill" style={{ fontSize: 11 }}>
                              {isChatGptOAuth
                                ? 'ChatGPT Plan OAuth'
                                : isOpenRouterOAuth
                                ? 'OpenRouter OAuth'
                                : meta?.name || p.provider}
                            </span>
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
                            {isChatGptOAuth ? (
                              <span>Account: {p.accountEmail || p.keyHint}</span>
                            ) : (
                              <span className="mono">Key: {p.keyHint}</span>
                            )}
                            {p.lastTestStatus === 'ok' && (
                              <span style={{ color: 'var(--teal)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                <CheckCircle2 size={12} /> Verified {formatRelativeTime(p.lastTestedAt)}
                              </span>
                            )}
                            {isChatGptOAuth && (
                              <a
                                href="https://chatgpt.com/settings/usage"
                                target="_blank"
                                rel="noreferrer"
                                style={{ color: 'var(--teal)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 3 }}
                              >
                                Usage &amp; limits <ExternalLink size={10} />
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
                              <XCircle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                              <span>{p.lastTestError}</span>
                            </div>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                          {!p.isDefault && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => handleSetDefault(p.id)}
                            >
                              Make Default
                            </button>
                          )}
                          {isChatGptOAuth && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => void handleStartChatGptOAuth(p)}
                              title="Reauthorize your ChatGPT session"
                            >
                              <Link2 size={12} /> Reconnect
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => (isEditing ? setEditingId(null) : void handleStartEditSaved(p))}
                            title="Edit label or model"
                          >
                            <Pencil size={12} /> {isEditing ? 'Cancel' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={testingId === p.id}
                            onClick={() => handleTest(p.id)}
                          >
                            <RefreshCw size={12} className={testingId === p.id ? 'spin' : ''} />
                            {testingId === p.id ? 'Testing...' : 'Test'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={deletingId === p.id}
                            onClick={() => handleDelete(p.id)}
                            title="Disconnect and remove"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      {/* Inline Provider Editor */}
                      {isEditing && (
                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: 10,
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-subtle)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                              {editDiscovering
                                ? `Fetching live models from ${isChatGptOAuth ? 'your ChatGPT plan' : meta?.name || p.provider}...`
                                : `Edit Provider (${editModels.length} models available)`}
                            </span>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={editSaving}
                              onClick={() => handleSaveEditSaved(p.id)}
                            >
                              <Check size={12} /> {editSaving ? 'Saving...' : 'Save Changes'}
                            </button>
                          </div>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <input
                              className="input"
                              style={{ flex: 1, minWidth: 160 }}
                              value={editLabel}
                              onChange={(e) => setEditLabel(e.target.value)}
                              placeholder="Display label"
                            />
                            {!isChatGptOAuth && (
                              <input
                                type="password"
                                className="input mono"
                                style={{ flex: 1, minWidth: 200 }}
                                value={editApiKey}
                                onChange={(e) => setEditApiKey(e.target.value)}
                                placeholder="New API key (leave blank to keep current)"
                                autoComplete="off"
                              />
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <select
                              className="input"
                              style={{ flex: 1, minWidth: 220 }}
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
                              <option value={CUSTOM_MODEL_SENTINEL}>Custom model ID...</option>
                            </select>
                            {editUseCustom && (
                              <input
                                className="input mono"
                                style={{ flex: 1, minWidth: 200 }}
                                value={editModel}
                                onChange={(e) => setEditModel(e.target.value)}
                                placeholder="Exact model ID..."
                              />
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Add New API Key Provider Form */}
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
                <Plus size={15} /> Or Add API Key Provider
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
                      {p.name} {p.hasFreeTier ? '(Free & Paid)' : '(API Key)'}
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

              <label className="field">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontWeight: 600, color: 'var(--ink-secondary)', fontSize: 12 }}>
                    Model {discoveredModels.length > 0 ? `(${discoveredModels.length} live)` : ''}
                  </span>
                  {preset.supportsLiveDiscovery && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '1px 7px', fontSize: 11 }}
                      disabled={discovering}
                      onClick={handleDiscoverForForm}
                    >
                      <RefreshCw size={11} className={discovering ? 'spin' : ''} />
                      {discovering ? 'Fetching...' : 'Fetch Live Models'}
                    </button>
                  )}
                </div>
                <select
                  className="input"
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
                  <option value={CUSTOM_MODEL_SENTINEL}>Custom model ID...</option>
                </select>
              </label>
            </div>

            {useCustomModel && (
              <label className="field">
                <span>Custom Model ID</span>
                <input
                  className="input mono"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={preset.defaultModel}
                />
              </label>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {preset.suggestedModels.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`btn btn-sm ${model === m ? 'btn-primary' : 'btn-ghost'}`}
                  style={{ fontSize: 11.5, padding: '3px 9px' }}
                  onClick={() => {
                    setModel(m);
                    setUseCustomModel(false);
                  }}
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
                {saving ? 'Encrypting & Saving...' : 'Save Encrypted Key'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
