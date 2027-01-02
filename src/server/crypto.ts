import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

let cachedKey: Buffer | null = null;

function resolveEncryptionKey(configuredKey?: string | null): Buffer {
  if (configuredKey) {
    if (/^[0-9a-fA-F]{64}$/.test(configuredKey)) {
      return Buffer.from(configuredKey, 'hex');
    }
    if (process.env.NODE_ENV === 'production' && configuredKey.length < 32) {
      throw new Error('ENCRYPTION_KEY must be a 64-character hex string or at least 32 characters in production.');
    }
    return crypto.createHash('sha256').update(configuredKey).digest();
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('ENCRYPTION_KEY environment variable is required in production.');
  }

  if (cachedKey) return cachedKey;

  const baseDir = process.env.PGLITE_DIR?.trim()
    ? path.dirname(path.resolve(process.env.PGLITE_DIR.trim()))
    : path.resolve(process.cwd(), 'data');
  const keyFile = path.join(baseDir, '.dev-encryption-key');
  try {
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(hex)) {
        cachedKey = Buffer.from(hex, 'hex');
        return cachedKey;
      }
    }
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
    cachedKey = generated;
    return cachedKey;
  } catch {
    cachedKey = crypto.randomBytes(32);
    return cachedKey;
  }
}

export function encryptJson(payload: Record<string, unknown>, configuredKey?: string | null): string {
  const key = resolveEncryptionKey(configuredKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptJson<T = Record<string, unknown>>(encoded: string, configuredKey?: string | null): T {
  const parts = encoded.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted payload format');
  }
  const key = resolveEncryptionKey(configuredKey);
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return JSON.parse(plaintext) as T;
}

export function generateApiKey(): { rawKey: string; prefix: string; hash: string } {
  const secret = crypto.randomBytes(24).toString('base64url');
  const rawKey = `uno_live_${secret}`;
  const prefix = rawKey.slice(0, 15);
  const hash = hashApiKey(rawKey);
  return { rawKey, prefix, hash };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasscode(passcode: string, storedHash: string): boolean {
  if (!passcode || !storedHash) return false;
  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(passcode, salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  // Backwards compatibility for legacy SHA-256 passcode hashes
  return timingSafeStringEqual(hashApiKey(passcode), storedHash);
}

export function signSessionToken(secret: string, expiresAtMs: number): string {
  const payload = String(expiresAtMs);
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined, secret: string): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const exp = Number(payload);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function createId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export interface ViewerSessionPayload {
  dashboardId: string;
  email: string;
  role: 'viewer' | 'editor';
  clientScope?: string | null;
  passcodeFingerprint?: string | null;
  exp: number;
}

export function signViewerToken(payload: ViewerSessionPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyViewerToken(token: string | undefined, secret: string): ViewerSessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as ViewerSessionPayload;
    if (!parsed || typeof parsed.dashboardId !== 'string' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}
