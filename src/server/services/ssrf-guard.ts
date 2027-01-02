import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = async (hostname) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / shared
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // multicast & reserved/broadcast
  return false;
}

function expandIpv6Hextets(rawIp: string): number[] | null {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  // Convert trailing dotted-quad IPv4 to two hextets if present
  const v4TailMatch = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(ip);
  let normalized = ip;
  if (v4TailMatch && net.isIPv4(v4TailMatch[2])) {
    const octets = v4TailMatch[2].split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${v4TailMatch[1]}${hi}:${lo}`;
  }
  const halves = normalized.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const full = halves.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left;
  if (full.length !== 8) return null;
  const out: number[] = [];
  for (const h of full) {
    const val = parseInt(h, 16);
    if (!Number.isFinite(val) || val < 0 || val > 0xffff) return null;
    out.push(val);
  }
  return out;
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function extractMappedIpv4FromIpv6(ip: string): string | null {
  const h = expandIpv6Hextets(ip);
  if (!h) return null;
  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    return hextetsToIpv4(h[6], h[7]);
  }
  // ::/96 IPv4-compatible IPv6 (deprecated)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && (h[6] !== 0 || h[7] > 1)) {
    return hextetsToIpv4(h[6], h[7]);
  }
  // 64:ff9b::/96 NAT64 well-known prefix
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    return hextetsToIpv4(h[6], h[7]);
  }
  // 2002::/16 6to4 embedded IPv4
  if (h[0] === 0x2002) {
    return hextetsToIpv4(h[1], h[2]);
  }
  return null;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) {
    return isBlockedIpv4(ip);
  }
  if (ipVersion === 6) {
    const mappedV4 = extractMappedIpv4FromIpv6(ip);
    if (mappedV4) return isBlockedIpv4(mappedV4);

    if (ip === '::' || ip === '::1') return true;
    const h = expandIpv6Hextets(ip);
    if (!h) return true; // Fail closed on unparseable IPv6
    // :: and ::1
    if (h.every((x) => x === 0) || (h.slice(0, 7).every((x) => x === 0) && h[7] === 1)) return true;
    // 64:ff9b:1::/48 NAT64 local-use
    if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0x0001) return true;
    // 2001:db8::/32 documentation
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true;
    // 0100::/64 discard-only
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
    // fc00::/7 Unique Local Address (fc00..fdff)
    if ((h[0] & 0xfe00) === 0xfc00) return true;
    // fe80::/10 Link-local (fe80..febf)
    if ((h[0] & 0xffc0) === 0xfe80) return true;
    // fec0::/10 Site-local (deprecated)
    if ((h[0] & 0xffc0) === 0xfec0) return true;
    // ff00::/8 Multicast
    if ((h[0] & 0xff00) === 0xff00) return true;
    return false;
  }
  return false;
}

export function assertPublicHostnameSyntax(rawHost: string, options?: { disallowIpLiterals?: boolean }): string {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    throw new Error('A valid public hostname is required.');
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host === 'instance-data'
  ) {
    throw new Error('Private or internal network addresses are not allowed.');
  }

  if (net.isIP(host)) {
    if (options?.disallowIpLiterals) {
      throw new Error('Raw IP addresses are not allowed. Use a public domain name.');
    }
    if (isBlockedIpAddress(host)) {
      throw new Error('Private or internal network addresses are not allowed.');
    }
    return host;
  }

  if (!host.includes('.')) {
    throw new Error('Please enter a public domain name.');
  }

  return host;
}

export async function assertPublicHostname(
  rawHost: string,
  options?: { disallowIpLiterals?: boolean; lookupFn?: DnsLookupFn }
): Promise<string[]> {
  const host = assertPublicHostnameSyntax(rawHost, options);
  if (net.isIP(host)) {
    return [host];
  }

  const lookup = options?.lookupFn || defaultDnsLookup;
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(host);
  } catch {
    throw new Error(`Could not resolve DNS for host "${host}".`);
  }

  if (!records || records.length === 0) {
    throw new Error(`DNS returned no addresses for host "${host}".`);
  }

  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error(`Host "${host}" resolves to a private or internal IP address and is blocked.`);
    }
  }

  return records.map((r) => r.address);
}

export function validatePublicUrlSyntax(
  rawUrl: string,
  options?: { requireHttps?: boolean; disallowIpLiterals?: boolean }
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (options?.requireHttps) {
    if (parsed.protocol !== 'https:') {
      throw new Error('Only https:// URLs are allowed.');
    }
  } else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Credentials embedded in URLs are not allowed.');
  }

  assertPublicHostnameSyntax(parsed.hostname, { disallowIpLiterals: options?.disallowIpLiterals });
  return parsed;
}

export function validateShopifyDomain(input: string): string {
  const cleaned = input
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  if (!cleaned) return '';
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(cleaned)) {
    throw new Error('Invalid Shopify store domain. Use a valid *.myshopify.com domain (e.g. my-store.myshopify.com).');
  }
  return cleaned;
}

export interface SafeFetchOptions extends Omit<RequestInit, 'redirect'> {
  maxRedirects?: number;
  requireHttps?: boolean;
  disallowIpLiterals?: boolean;
  timeoutMs?: number;
  lookupFn?: DnsLookupFn;
  fetchFn?: typeof fetch;
}

async function pinnedFetch(
  url: URL,
  pinnedIp: string,
  init: RequestInit & { headers: Headers; signal?: AbortSignal }
): Promise<Response> {
  const isHttps = url.protocol === 'https:';
  const transport = isHttps ? https : http;
  const family = net.isIPv6(pinnedIp) ? 6 : 4;
  const method = (init.method || 'GET').toUpperCase();
  const headerObj: Record<string, string> = {};
  init.headers.forEach((v, k) => {
    headerObj[k] = v;
  });

  let bodyBuf: Buffer | undefined;
  if (init.body !== undefined && init.body !== null) {
    if (typeof init.body === 'string') {
      bodyBuf = Buffer.from(init.body, 'utf8');
    } else if (init.body instanceof Uint8Array) {
      bodyBuf = Buffer.from(init.body);
    } else if (init.body instanceof ArrayBuffer) {
      bodyBuf = Buffer.from(init.body);
    } else if (init.body instanceof URLSearchParams) {
      bodyBuf = Buffer.from(init.body.toString(), 'utf8');
      if (!headerObj['content-type']) {
        headerObj['content-type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
      }
    } else {
      // Fallback for streams/FormData/Blob: serialize via Response
      const ab = await new Response(init.body).arrayBuffer();
      bodyBuf = Buffer.from(ab);
    }
    if (!headerObj['content-length']) {
      headerObj['content-length'] = String(bodyBuf.byteLength);
    }
  }

  return new Promise<Response>((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method,
        headers: headerObj,
        servername: isHttps && !net.isIP(url.hostname) ? url.hostname : undefined,
        lookup: (_hostname, opts, cb) => {
          if (opts && opts.all) {
            cb(null, [{ address: pinnedIp, family }]);
            return;
          }
          cb(null, pinnedIp, family);
        },
        signal: init.signal,
      },
      (res) => {
        const status = res.statusCode ?? 500;
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) {
            for (const item of v) headers.append(k, item);
          } else {
            headers.set(k, v);
          }
        }
        const nullBody = status === 204 || status === 205 || status === 304 || method === 'HEAD' || (status >= 100 && status < 200);
        const body = nullBody ? null : (Readable.toWeb(res) as ReadableStream);
        resolve(new Response(body, { status, statusText: res.statusMessage || '', headers }));
      }
    );

    req.on('error', reject);
    if (bodyBuf && bodyBuf.byteLength > 0) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

/**
 * SSRF-hardened fetch wrapper:
 * 1. Validates protocol & hostname syntax.
 * 2. Resolves DNS and rejects private/loopback/link-local/CGNAT/ULA/NAT64/6to4 IPs.
 * 3. Pins the validated IP on live sockets to prevent DNS-rebinding TOCTOU.
 * 4. Uses redirect: 'manual' and re-validates every 3xx redirect hop.
 * 5. Strips Authorization / Cookie headers on cross-origin redirects.
 */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<Response> {
  const {
    maxRedirects = 5,
    requireHttps = false,
    disallowIpLiterals = false,
    timeoutMs,
    lookupFn,
    fetchFn,
    headers: rawHeaders,
    signal: externalSignal,
    ...restInit
  } = options;

  let currentUrl = validatePublicUrlSyntax(rawUrl, { requireHttps, disallowIpLiterals });
  let currentHeaders = new Headers(rawHeaders);

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const resolvedIps = await assertPublicHostname(currentUrl.hostname, { disallowIpLiterals, lookupFn });

    const signal =
      externalSignal || (timeoutMs !== undefined ? AbortSignal.timeout(timeoutMs) : undefined);

    const res = fetchFn
      ? await fetchFn(currentUrl.toString(), {
          ...restInit,
          headers: currentHeaders,
          redirect: 'manual',
          signal,
        })
      : await pinnedFetch(currentUrl, resolvedIps[0], {
          ...restInit,
          headers: currentHeaders,
          signal,
        });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      if (hop === maxRedirects) {
        throw new Error(`Too many redirects (exceeded ${maxRedirects}).`);
      }

      const nextUrl = validatePublicUrlSyntax(new URL(location, currentUrl).toString(), {
        requireHttps,
        disallowIpLiterals,
      });

      if (nextUrl.origin !== currentUrl.origin) {
        currentHeaders = new Headers(currentHeaders);
        currentHeaders.delete('authorization');
        currentHeaders.delete('cookie');
        currentHeaders.delete('x-api-key');
        currentHeaders.delete('x-goog-api-key');
      }

      currentUrl = nextUrl;
      continue;
    }

    return res;
  }

  throw new Error('Redirect limit exceeded.');
}
