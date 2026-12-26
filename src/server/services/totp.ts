import crypto from 'node:crypto';
import { hashPasscode, verifyPasscode } from '../crypto.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Generates a 160-bit RFC 6238 TOTP secret encoded as Base32. */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpAuthUri(params: {
  secret: string;
  accountEmail: string;
  issuer?: string;
}): string {
  const issuer = params.issuer || 'UNO Data';
  const label = `${issuer}:${params.accountEmail}`;
  const query = new URLSearchParams({
    secret: params.secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${encodeURIComponent(label)}?${query.toString()}`;
}

export function computeTotpCode(secretBase32: string, counter: number): string {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const code = binary % 10 ** TOTP_DIGITS;
  return String(code).padStart(TOTP_DIGITS, '0');
}

/** Verifies a 6-digit TOTP code with +/-1 step drift tolerance using constant-time equality. */
export function verifyTotpCode(secretBase32: string, code: string, nowMs = Date.now(), window = 1): boolean {
  const cleaned = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned) || !secretBase32) return false;
  const currentCounter = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  const providedBuf = Buffer.from(cleaned, 'utf8');
  let matched = false;
  for (let delta = -window; delta <= window; delta += 1) {
    const expected = computeTotpCode(secretBase32, currentCounter + delta);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      matched = true;
    }
  }
  return matched;
}

export function generateRecoveryCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

export function hashRecoveryCodes(codes: string[]): string[] {
  return codes.map((c) => hashPasscode(c.replace(/-/g, '').trim().toUpperCase()));
}

/** Returns remaining hashes if a recovery code matches, or null if invalid. */
export function consumeRecoveryCode(candidate: string, storedHashes: string[]): string[] | null {
  const normalized = String(candidate || '').replace(/[-\s]/g, '').trim().toUpperCase();
  if (normalized.length < 8 || !Array.isArray(storedHashes) || storedHashes.length === 0) {
    return null;
  }
  let matchIdx = -1;
  for (let i = 0; i < storedHashes.length; i += 1) {
    if (matchIdx === -1 && verifyPasscode(normalized, storedHashes[i])) {
      matchIdx = i;
    }
  }
  if (matchIdx === -1) return null;
  return storedHashes.filter((_, idx) => idx !== matchIdx);
}
