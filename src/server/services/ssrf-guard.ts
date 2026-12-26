import dns from 'node:dns/promises';
import net from 'node:net';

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

function extractMappedIpv4FromIpv6(ip: string): string | null {
  const lower = ip.toLowerCase();
  // Dotted-quad IPv4-mapped form: ::ffff:127.0.0.1
  const dotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(lower);
  if (dotted) return dotted[1];

  // Hex IPv4-mapped form: ::ffff:7f00:1 or 0:0:0:0:0:ffff:7f00:0001
  const hexMatch = /^(?:0*:)*:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hexMatch) {
    const hi = parseInt(hexMatch[1], 16);
    const lo = parseInt(hexMatch[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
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
    // Expand first hextet to check reserved prefixes
    const firstSegment = ip.split(':')[0];
    if (firstSegment) {
      const firstVal = parseInt(firstSegment, 16);
      if (Number.isFinite(firstVal)) {
        // fc00::/7 Unique Local Address (fc00..fdff)
        if ((firstVal & 0xfe00) === 0xfc00) return true;
        // fe80::/10 Link-local (fe80..febf)
        if ((firstVal & 0xffc0) === 0xfe80) return true;
        // fec0::/10 Site-local (deprecated)
        if ((firstVal & 0xffc0) === 0xfec0) return true;
        // ff00::/8 Multicast
        if ((firstVal & 0xff00) === 0xff00) return true;
        // 0100::/64 Discard-only
        if (firstVal === 0x0100 && ip.startsWith('100::')) return true;
      }
    }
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

/**
 * SSRF-hardened fetch wrapper:
 * 1. Validates protocol & hostname syntax.
 * 2. Resolves DNS and rejects private/loopback/link-local/CGNAT/ULA IPs.
 * 3. Uses redirect: 'manual' and re-validates every 3xx redirect hop.
 * 4. Strips Authorization / Cookie headers on cross-origin redirects.
 */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<Response> {
  const {
    maxRedirects = 5,
    requireHttps = false,
    disallowIpLiterals = false,
    timeoutMs,
    lookupFn,
    fetchFn = fetch,
    headers: rawHeaders,
    signal: externalSignal,
    ...restInit
  } = options;

  let currentUrl = validatePublicUrlSyntax(rawUrl, { requireHttps, disallowIpLiterals });
  let currentHeaders = new Headers(rawHeaders);

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    await assertPublicHostname(currentUrl.hostname, { disallowIpLiterals, lookupFn });

    const signal =
      externalSignal || (timeoutMs !== undefined ? AbortSignal.timeout(timeoutMs) : undefined);

    const res = await fetchFn(currentUrl.toString(), {
      ...restInit,
      headers: currentHeaders,
      redirect: 'manual',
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
