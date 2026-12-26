import React, { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AI_SANDBOX_CSP_POLICY, type AiSdkQueryRequest } from '../../shared/ai-dashboards';
import type { DashboardLayoutMode } from '../../shared/dashboards';

export interface AiDashboardFrameHandle {
  triggerPrint: (mode: DashboardLayoutMode) => void;
  notifyFiltersChanged: () => void;
}

interface Props {
  htmlCode: string;
  filterVersion: number;
  title?: string;
  minHeight?: number;
  onSdkQuery: (req: AiSdkQueryRequest) => Promise<Record<string, unknown>>;
  onRuntimeError?: (errorMessage: string | null) => void;
  onLoadingChange?: (loading: boolean) => void;
}

function createChannelToken(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildInjectedBootstrap(token: string, includeChartJs: boolean): string {
  const chartTag = includeChartJs
    ? '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js" crossorigin="anonymous"></script>'
    : '';

  return `<script>
(function () {
  var CHANNEL_TOKEN = ${JSON.stringify(token)};
  var pending = Object.create(null);
  var pendingAcks = Object.create(null);
  var filterListeners = [];
  var seq = 0;

  // Guard sandboxed History API calls (replaceState/pushState throw SecurityError in opaque srcDoc iframes)
  try {
    if (window.history) {
      var origReplace = window.history.replaceState;
      var origPush = window.history.pushState;
      if (typeof origReplace === 'function') {
        window.history.replaceState = function () {
          try { return origReplace.apply(this, arguments); } catch (_e) {}
        };
      }
      if (typeof origPush === 'function') {
        window.history.pushState = function () {
          try { return origPush.apply(this, arguments); } catch (_e) {}
        };
      }
    }
  } catch (_e) {}

  // Guard opaque-origin storage APIs (localStorage/sessionStorage/cookie throw SecurityError in sandboxed frames)
  function createMemoryStorage() {
    var store = Object.create(null);
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, String(k)) ? store[String(k)] : null; },
      setItem: function (k, v) { store[String(k)] = String(v); },
      removeItem: function (k) { delete store[String(k)]; },
      clear: function () { store = Object.create(null); },
      key: function (i) { var keys = Object.keys(store); return i >= 0 && i < keys.length ? keys[i] : null; },
      get length() { return Object.keys(store).length; }
    };
  }
  ['localStorage', 'sessionStorage'].forEach(function (prop) {
    try {
      var test = window[prop];
      if (!test) throw new Error('missing');
      test.getItem('__uno_test__');
    } catch (_e) {
      try {
        Object.defineProperty(window, prop, { value: createMemoryStorage(), configurable: true });
      } catch (_e2) {}
    }
  });
  try {
    void document.cookie;
  } catch (_e) {
    try {
      var memCookie = '';
      Object.defineProperty(document, 'cookie', {
        get: function () { return memCookie; },
        set: function (v) { memCookie = String(v || ''); },
        configurable: true
      });
    } catch (_e2) {}
  }

  function postWithRetry(ackId, message) {
    var timers = [];
    var send = function () {
      try { window.parent.postMessage(message, '*'); } catch (_e) {}
    };
    send();
    [150, 450, 1000].forEach(function (delay) {
      timers.push(setTimeout(function () {
        if (pendingAcks[ackId]) send();
      }, delay));
    });
    pendingAcks[ackId] = timers;
  }

  function clearAck(ackId) {
    var timers = pendingAcks[ackId];
    if (timers) {
      timers.forEach(function (t) { clearTimeout(t); });
      delete pendingAcks[ackId];
    }
  }

  function cleanPayload(raw) {
    var src = raw && typeof raw === 'object' ? raw : { action: 'summary' };
    var out = {};
    for (var k in src) {
      if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
      var v = src[k];
      if (v === null || v === undefined || v === '' || typeof v === 'function') continue;
      out[k] = v;
    }
    try {
      out = JSON.parse(JSON.stringify(out));
    } catch (_e) {
      out = { action: typeof out.action === 'string' ? out.action : 'summary' };
    }
    if (!out || typeof out !== 'object') out = { action: 'summary' };
    if (!out.action) out.action = 'summary';
    return out;
  }

  function sendQuery(payload) {
    return new Promise(function (resolve, reject) {
      var reqId = 'req_' + (++seq) + '_' + Date.now();
      var timer = setTimeout(function () {
        clearAck(reqId);
        if (pending[reqId]) {
          delete pending[reqId];
          reject(new Error('UNO Data query timed out after 30s'));
        }
      }, 30000);
      pending[reqId] = { resolve: resolve, reject: reject, timer: timer };
      try {
        postWithRetry(reqId, {
          type: 'uno:sdk-query',
          token: CHANNEL_TOKEN,
          requestId: reqId,
          payload: cleanPayload(payload)
        });
      } catch (err) {
        clearAck(reqId);
        clearTimeout(timer);
        delete pending[reqId];
        reject(err);
      }
    });
  }

  function reportError(message) {
    var errId = 'err_' + (++seq) + '_' + Date.now();
    postWithRetry(errId, {
      type: 'uno:runtime-error',
      token: CHANNEL_TOKEN,
      ackId: errId,
      message: String(message || 'Unknown dashboard script error').slice(0, 1200)
    });
  }

  window.addEventListener('error', function (e) {
    if (!e) return;
    if (e.target && e.target !== window && !e.message) return;
    var rawMsg = e.message ? String(e.message) : '';
    if (!rawMsg || /ResizeObserver loop/i.test(rawMsg)) return;
    var msg = rawMsg + (e.lineno ? ' (line ' + e.lineno + ')' : '');
    reportError(msg);
  });

  window.addEventListener('unhandledrejection', function (e) {
    var reason = e && e.reason;
    var msg = reason && reason.message ? reason.message : String(reason || 'Unhandled promise rejection');
    reportError(msg);
  });

  window.addEventListener('message', function (e) {
    var d = e && e.data;
    if (!d || d.token !== CHANNEL_TOKEN) return;

    if (d.type === 'uno:ack' && d.ackId) {
      clearAck(d.ackId);
      return;
    }

    if (d.type === 'uno:sdk-response' && d.requestId && pending[d.requestId]) {
      clearAck(d.requestId);
      var entry = pending[d.requestId];
      clearTimeout(entry.timer);
      delete pending[d.requestId];
      if (d.ok) {
        entry.resolve(d.data);
      } else {
        entry.reject(new Error(d.error || 'UNO Data query failed'));
      }
      return;
    }

    if (d.type === 'uno:filters-changed') {
      filterListeners.forEach(function (fn) {
        try { fn(d.filters || {}); } catch (err) { reportError(err && err.message ? err.message : String(err)); }
      });
      return;
    }

    if (d.type === 'uno:print') {
      var mode = d.layoutMode === 'portrait_letter' ? 'portrait_letter' : 'landscape_16_9';
      var styleId = '__uno_ai_print_page_style';
      var el = document.getElementById(styleId);
      if (!el) {
        el = document.createElement('style');
        el.id = styleId;
        document.head.appendChild(el);
      }
      el.textContent = mode === 'portrait_letter'
        ? '@media print { @page { size: letter portrait; margin: 0.3in; } body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } }'
        : '@media print { @page { size: 13.333in 7.5in landscape; margin: 0.2in; } body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } }';
      setTimeout(function () { window.print(); }, 80);
    }
  });

  // UNO.query and UNO.breakdowns resolve to an array of rows that also carries .rows, .rowCount
  // and .dateRange, so reports written either way keep working.
  function toRowList(result) {
    if (!result || !Array.isArray(result.rows)) return result;
    var list = result.rows.map(addCamelCaseNames);
    Object.keys(result).forEach(function (key) {
      Object.defineProperty(list, key, { value: key === 'rows' ? list : result[key], configurable: true });
    });
    return list;
  }

  // Rows use snake_case. The camelCase copies are non-enumerable so tables built from keys show no duplicates.
  function addCamelCaseNames(row) {
    if (!row || typeof row !== 'object') return row;
    Object.keys(row).forEach(function (key) {
      var camel = key.replace(/_([a-z0-9])/g, function (_m, c) { return c.toUpperCase(); });
      if (!(camel in row)) {
        Object.defineProperty(row, camel, { value: row[key], configurable: true, writable: true });
      }
    });
    return row;
  }

  function safeNum(v) {
    var n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  window.UNO = {
    reportData: function (opts) {
      return sendQuery(Object.assign({}, opts || {}, { action: 'reportData' }));
    },
    meta: function (opts) {
      return sendQuery(Object.assign({}, opts || {}, { action: 'meta' }));
    },
    summary: function (opts) {
      return sendQuery(Object.assign({}, opts || {}, { action: 'summary' }));
    },
    query: function (opts) {
      return sendQuery(Object.assign({}, opts || {}, { action: 'query' })).then(toRowList);
    },
    breakdowns: function (opts) {
      return sendQuery(Object.assign({}, opts || {}, { action: 'breakdowns' })).then(toRowList);
    },
    copyLink: function (hashState) {
      try {
        window.parent.postMessage({
          type: 'uno:copy-link',
          token: CHANNEL_TOKEN,
          hashState: typeof hashState === 'string' ? hashState : ''
        }, '*');
        return Promise.resolve(true);
      } catch (_e) {
        return Promise.resolve(false);
      }
    },
    openExternal: function (url) {
      var clean = typeof url === 'string' ? url.trim() : '';
      if (!new RegExp('^https?://', 'i').test(clean)) return false;
      try {
        window.parent.postMessage({
          type: 'uno:open-url',
          token: CHANNEL_TOKEN,
          url: clean
        }, '*');
        return true;
      } catch (_e) {
        try { window.open(clean, '_blank', 'noopener,noreferrer'); return true; } catch (_e2) { return false; }
      }
    },
    onFiltersChange: function (cb) {
      if (typeof cb === 'function') {
        filterListeners.push(cb);
      }
      return function () {
        filterListeners = filterListeners.filter(function (fn) { return fn !== cb; });
      };
    },
    format: {
      currency: function (v, currency) {
        var n = safeNum(v);
        try {
          return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: currency || 'USD',
            maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2
          }).format(n);
        } catch (_e) {
          return '$' + n.toFixed(2);
        }
      },
      number: function (v) {
        return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(safeNum(v));
      },
      decimal: function (v, digits) {
        var d = typeof digits === 'number' ? digits : 2;
        return new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).format(safeNum(v));
      },
      compact: function (v) {
        var n = safeNum(v);
        var abs = Math.abs(n);
        if (abs >= 1e9) return (n / 1e9).toFixed(1) + 'B';
        if (abs >= 1e6) return (n / 1e6).toFixed(1) + 'M';
        if (abs >= 1e3) return (n / 1e3).toFixed(abs >= 1e4 ? 0 : 1) + 'K';
        return Number.isInteger(n) ? String(n) : n.toFixed(1);
      },
      percent: function (v, digits) {
        var d = typeof digits === 'number' ? digits : 2;
        return safeNum(v).toFixed(d) + '%';
      },
      ratio: function (v) {
        return safeNum(v).toFixed(2) + 'x';
      },
      delta: function (current, previous) {
        var c = safeNum(current);
        var p = safeNum(previous);
        if (p === 0) {
          if (c === 0) return { pct: 0, label: '0.0%', direction: 'flat' };
          return { pct: null, label: 'New', direction: c > 0 ? 'up' : 'down' };
        }
        var pct = ((c - p) / Math.abs(p)) * 100;
        var sign = pct > 0 ? '+' : '';
        return {
          pct: Number(pct.toFixed(1)),
          label: sign + pct.toFixed(1) + '%',
          direction: pct > 0.05 ? 'up' : pct < -0.05 ? 'down' : 'flat'
        };
      }
    }
  };

  // Intercept external http(s) anchor clicks inside sandboxed srcDoc iframe so they always open cleanly in a new tab
  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!target || !target.closest) return;
    var anchor = target.closest('a[href]');
    if (!anchor) return;
    var href = (anchor.getAttribute('href') || '').trim();
    if (new RegExp('^https?://', 'i').test(href)) {
      e.preventDefault();
      window.UNO.openExternal(href);
    }
  }, true);
})();
</script>
${chartTag}`;
}

export const SANDBOX_CSP_POLICY = AI_SANDBOX_CSP_POLICY;

export function compileSandboxedHtml(rawHtml: string, token: string): string {
  // Remove any LLM-emitted CSP meta tags so they cannot tighten our sandbox policy and block UNO/fonts/images
  let cleaned = rawHtml
    .trim()
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');

  // Strip Chart.js script tags loaded from disallowed CDNs (e.g. cdnjs/unpkg) so our pinned jsDelivr Chart.js is injected instead
  cleaned = cleaned.replace(
    /<script\b[^>]*\bsrc\s*=\s*["'](?!https:\/\/cdn\.jsdelivr\.net\/)[^"']*(?:chart\.js|chart\.umd|chart\.min\.js)[^"']*["'][^>]*>\s*<\/script>/gi,
    ''
  );

  const alreadyHasAllowedChartJs =
    /<script\b[^>]*\bsrc\s*=\s*["']https:\/\/cdn\.jsdelivr\.net\/[^"']*(?:chart\.js|chart\.umd|chart\.min\.js)[^"']*["']/i.test(
      cleaned
    );
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP_POLICY}" />`;
  const bootstrap = `${cspMeta}\n${buildInjectedBootstrap(token, !alreadyHasAllowedChartJs)}`;

  if (/<head[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<head[^>]*>/i, (m) => `${m}\n${bootstrap}`);
  }
  if (/<html[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${bootstrap}</head>`);
  }
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />${bootstrap}</head><body>${cleaned}</body></html>`;
}

export const AiDashboardFrame = React.forwardRef<AiDashboardFrameHandle, Props>(
  ({ htmlCode, filterVersion, title, minHeight = 680, onSdkQuery, onRuntimeError, onLoadingChange }, ref) => {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const onSdkQueryRef = useRef(onSdkQuery);
    const onRuntimeErrorRef = useRef(onRuntimeError);
    const onLoadingChangeRef = useRef(onLoadingChange);
    const inFlightRef = useRef(0);
    const [renderNonce, setRenderNonce] = useState(0);

    onSdkQueryRef.current = onSdkQuery;
    onRuntimeErrorRef.current = onRuntimeError;
    onLoadingChangeRef.current = onLoadingChange;

    const channelToken = useMemo(() => createChannelToken(), [htmlCode, renderNonce]);
    const channelTokenRef = useRef(channelToken);
    channelTokenRef.current = channelToken;

    const compiledDoc = useMemo(() => {
      if (!htmlCode.trim()) return '';
      return compileSandboxedHtml(htmlCode, channelToken);
    }, [htmlCode, channelToken]);
    const compiledDocRef = useRef(compiledDoc);
    compiledDocRef.current = compiledDoc;
    const mountedTokenRef = useRef<string | null>(null);
    const lastErrorRef = useRef<string | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        triggerPrint: (mode: DashboardLayoutMode) => {
          iframeRef.current?.contentWindow?.postMessage(
            { type: 'uno:print', token: channelTokenRef.current, layoutMode: mode },
            '*'
          );
        },
        notifyFiltersChanged: () => {
          iframeRef.current?.contentWindow?.postMessage(
            { type: 'uno:filters-changed', token: channelTokenRef.current },
            '*'
          );
        },
      }),
      []
    );

    const handledRequestsRef = useRef<Set<string>>(new Set());

    // Synchronously validate HTML structure without eval/new Function (strict parent CSP safe).
    // Full JS syntax validation runs server-side via vm.Script; runtime/syntax errors inside the
    // isolated sandbox frame report back via uno:runtime-error.
    useLayoutEffect(() => {
      handledRequestsRef.current.clear();
      mountedTokenRef.current = null;
      lastErrorRef.current = null;
      inFlightRef.current = 0;
      onLoadingChangeRef.current?.(false);

      const trimmed = htmlCode.trim();
      if (!trimmed) {
        onRuntimeErrorRef.current?.(null);
        return;
      }
      const openScripts = (trimmed.match(/<script\b[^>]*>/gi) || []).length;
      const closeScripts = (trimmed.match(/<\/script>/gi) || []).length;
      if (openScripts === 0 || openScripts > closeScripts) {
        onRuntimeErrorRef.current?.(
          'This generated HTML was cut off before its live data script finished. Click "1-Click Auto-Fix" or "Restore Previous Version".'
        );
        return;
      }
      // Extract inline script bodies to check for any window.UNO reference (supports UNO., UNO?., const uno = window.UNO, destructuring, etc.)
      const inlineBodies: string[] = [];
      const scriptScanRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
      let m: RegExpExecArray | null;
      while ((m = scriptScanRe.exec(trimmed)) !== null) {
        const attrs = m[1] || '';
        const body = (m[2] || '').trim();
        if (body && !/\bsrc\s*=/i.test(attrs)) {
          inlineBodies.push(body);
        }
      }
      const combinedInlineJs = inlineBodies.join('\n');
      const usesUno = /\bUNO\b|['"]UNO['"]/.test(combinedInlineJs);
      if (inlineBodies.length === 0 || !usesUno) {
        onRuntimeErrorRef.current?.(
          'This report is missing its live window.UNO data script. Click "1-Click Auto-Fix with AI" to connect it to live data.'
        );
        return;
      }
      onRuntimeErrorRef.current?.(null);
    }, [htmlCode, renderNonce]);

    // Push filter change event into live iframe without reloading the entire document
    const prevFilterVersionRef = useRef(filterVersion);
    useEffect(() => {
      if (prevFilterVersionRef.current !== filterVersion) {
        prevFilterVersionRef.current = filterVersion;
        if (iframeRef.current?.contentWindow && htmlCode.trim()) {
          iframeRef.current.contentWindow.postMessage(
            { type: 'uno:filters-changed', token: channelTokenRef.current },
            '*'
          );
        }
      }
    }, [filterVersion, htmlCode]);

    // Register message bridge synchronously during commit so early sandbox-ready / postMessages are never missed
    useLayoutEffect(() => {
      const handleMessage = async (event: MessageEvent) => {
        if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
        const msg = event.data;
        const activeToken = channelTokenRef.current;
        if (!msg || typeof msg !== 'object' || msg.token !== activeToken) return;

        if (msg.type === 'uno:sandbox-ready') {
          if (mountedTokenRef.current === activeToken) return;
          const doc = compiledDocRef.current;
          if (!doc) return;
          mountedTokenRef.current = activeToken;
          iframeRef.current?.contentWindow?.postMessage(
            { type: 'uno:sandbox-mount', token: activeToken, html: doc },
            '*'
          );
          return;
        }

        if (msg.type === 'uno:runtime-error') {
          if (typeof msg.ackId === 'string') {
            iframeRef.current?.contentWindow?.postMessage(
              { type: 'uno:ack', token: activeToken, ackId: msg.ackId },
              '*'
            );
          }
          const errMsg = String(msg.message || 'Dashboard script error');
          if (lastErrorRef.current === errMsg) return;
          lastErrorRef.current = errMsg;
          onRuntimeErrorRef.current?.(errMsg);
          return;
        }

        if (msg.type === 'uno:copy-link') {
          try {
            const hashPart = typeof msg.hashState === 'string' ? msg.hashState.replace(/^#/, '') : '';
            const base = `${window.location.origin}${window.location.pathname}`;
            const url = hashPart ? `${base}#${hashPart}` : window.location.href;
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(url);
            }
          } catch {
            // Clipboard permission may be unavailable in some contexts
          }
          return;
        }

        if (msg.type === 'uno:open-url' && typeof msg.url === 'string') {
          const cleanUrl = msg.url.trim();
          if (/^https?:\/\//i.test(cleanUrl)) {
            window.open(cleanUrl, '_blank', 'noopener,noreferrer');
          }
          return;
        }

        if (msg.type === 'uno:sdk-query' && typeof msg.requestId === 'string') {
          iframeRef.current?.contentWindow?.postMessage(
            { type: 'uno:ack', token: activeToken, ackId: msg.requestId },
            '*'
          );
          if (handledRequestsRef.current.has(msg.requestId)) {
            return;
          }
          handledRequestsRef.current.add(msg.requestId);
          if (handledRequestsRef.current.size > 200) {
            const first = handledRequestsRef.current.values().next().value;
            if (first) handledRequestsRef.current.delete(first);
          }

          inFlightRef.current += 1;
          onLoadingChangeRef.current?.(true);
          try {
            let data: Record<string, unknown>;
            try {
              data = await onSdkQueryRef.current(msg.payload as AiSdkQueryRequest);
            } catch (firstErr) {
              const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
              const isTransient = /Failed to fetch|NetworkError|HTTP 502|HTTP 503|HTTP 504|timeout/i.test(firstMsg);
              if (!isTransient || channelTokenRef.current !== activeToken) throw firstErr;
              await new Promise((resolve) => setTimeout(resolve, 600));
              if (channelTokenRef.current !== activeToken) return;
              data = await onSdkQueryRef.current(msg.payload as AiSdkQueryRequest);
            }
            if (channelTokenRef.current !== activeToken) return;
            if (lastErrorRef.current && /^Live data query failed:/i.test(lastErrorRef.current)) {
              lastErrorRef.current = null;
              onRuntimeErrorRef.current?.(null);
            }
            iframeRef.current?.contentWindow?.postMessage(
              {
                type: 'uno:sdk-response',
                token: activeToken,
                requestId: msg.requestId,
                ok: true,
                data,
              },
              '*'
            );
          } catch (err) {
            if (channelTokenRef.current !== activeToken) return;
            const errMsg = err instanceof Error ? err.message : String(err);
            const bannerMsg = `Live data query failed: ${errMsg}`;
            lastErrorRef.current = bannerMsg;
            onRuntimeErrorRef.current?.(bannerMsg);
            iframeRef.current?.contentWindow?.postMessage(
              {
                type: 'uno:sdk-response',
                token: activeToken,
                requestId: msg.requestId,
                ok: false,
                error: errMsg,
              },
              '*'
            );
          } finally {
            if (channelTokenRef.current === activeToken) {
              inFlightRef.current = Math.max(0, inFlightRef.current - 1);
              if (inFlightRef.current === 0) {
                onLoadingChangeRef.current?.(false);
              }
            }
          }
        }
      };

      window.addEventListener('message', handleMessage);
      return () => {
        window.removeEventListener('message', handleMessage);
        inFlightRef.current = 0;
        onLoadingChangeRef.current?.(false);
      };
    }, []);

    if (!compiledDoc) {
      return null;
    }

    return (
      <iframe
        key={`${channelToken}-${renderNonce}`}
        ref={iframeRef}
        title={title || 'AI Dashboard Preview'}
        sandbox="allow-scripts allow-modals"
        src={`/api/ai-sandbox-host?t=${channelToken}`}
        style={{
          width: '100%',
          height: '100%',
          minHeight,
          border: 'none',
          background: '#FFFFFF',
          display: 'block',
        }}
        onError={() => setRenderNonce((n) => n + 1)}
      />
    );
  }
);

AiDashboardFrame.displayName = 'AiDashboardFrame';
