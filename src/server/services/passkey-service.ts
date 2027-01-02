import crypto from 'node:crypto';
import type { AuthenticatorTransport } from '@simplewebauthn/server';
import type { PasskeySummary } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { Database } from '../db/index.js';

export type WebAuthnPurpose = 'register' | 'authenticate';

export interface StoredPasskey extends PasskeySummary {
  userId: string;
  credentialId: string;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
}

export interface ResolvedWebAuthnConfig {
  rpId: string;
  rpName: string;
  origin: string;
}

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export function resolveWebAuthnConfig(config: AppConfig): ResolvedWebAuthnConfig {
  let derivedRpId = 'localhost';
  let derivedOrigin = `http://localhost:${config.port || 3001}`;
  try {
    const parsed = new URL(config.appUrl);
    derivedRpId = parsed.hostname;
    derivedOrigin = parsed.origin;
  } catch {
    // Fallback to localhost defaults if APP_URL is malformed
  }

  return {
    rpId: config.webauthn?.rpId?.trim() || derivedRpId,
    rpName: config.webauthn?.rpName?.trim() || 'UNO Data',
    origin: (config.webauthn?.origin?.trim() || derivedOrigin).replace(/\/+$/, ''),
  };
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const s = String(value);
  return s ? new Date(s).toISOString() : null;
}

function parseTransports(raw: unknown): AuthenticatorTransport[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  const allowed = new Set<string>(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb']);
  return arr
    .map((t) => String(t).trim().toLowerCase())
    .filter((t): t is AuthenticatorTransport => allowed.has(t));
}

function decodePublicKey(base64url: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(base64url, 'base64url');
  const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
  out.set(buf);
  return out;
}

function mapPasskeyRow(r: Record<string, unknown>): StoredPasskey {
  const rawType = String(r.device_type || 'singleDevice');
  return {
    id: String(r.id),
    userId: String(r.user_id),
    credentialId: String(r.credential_id),
    publicKey: decodePublicKey(String(r.public_key)),
    counter: Number(r.counter || 0),
    deviceType: rawType === 'multiDevice' ? 'multiDevice' : 'singleDevice',
    backedUp: Boolean(r.backed_up),
    transports: parseTransports(r.transports_json),
    label: String(r.label || 'Passkey'),
    createdAt: toIso(r.created_at) || new Date().toISOString(),
    lastUsedAt: toIso(r.last_used_at),
  };
}

export function toPasskeySummary(p: StoredPasskey): PasskeySummary {
  return {
    id: p.id,
    label: p.label,
    deviceType: p.deviceType,
    backedUp: p.backedUp,
    transports: p.transports,
    createdAt: p.createdAt,
    lastUsedAt: p.lastUsedAt,
  };
}

export function isValidPasskeyCounterUpdate(storedCounter: number, newCounter: number): boolean {
  // Multi-device synced passkeys (e.g. iCloud Keychain, Google Password Manager) report counter=0.
  if (storedCounter === 0 && newCounter === 0) return true;
  // Hardware keys / incrementing authenticators must strictly advance their signature counter.
  return newCounter > storedCounter;
}

export async function createPasskeyChallenge(
  db: Database,
  input: {
    userId?: string | null;
    purpose: WebAuthnPurpose;
    challenge: string;
    ttlMs?: number;
  }
): Promise<{ id: string; expiresAt: string }> {
  const id = `wac_${crypto.randomBytes(12).toString('hex')}`;
  const expiresAt = new Date(Date.now() + (input.ttlMs ?? CHALLENGE_TTL_MS)).toISOString();

  // Opportunistically prune stale challenges to keep the table tiny.
  await db
    .query(`DELETE FROM webauthn_challenges WHERE expires_at < NOW() - INTERVAL '1 hour' OR used_at < NOW() - INTERVAL '1 hour'`)
    .catch(() => {});

  await db.query(
    `INSERT INTO webauthn_challenges (id, user_id, purpose, challenge, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, input.userId ?? null, input.purpose, input.challenge, expiresAt]
  );

  return { id, expiresAt };
}

export async function consumePasskeyChallenge(
  db: Database,
  input: {
    challengeId: string;
    purpose: WebAuthnPurpose;
    userId?: string | null;
  }
): Promise<{ id: string; userId: string | null; challenge: string } | null> {
  const params: unknown[] = [input.challengeId, input.purpose];
  let userClause = '';
  if (input.userId !== undefined && input.userId !== null) {
    params.push(input.userId);
    userClause = ` AND user_id = $${params.length}`;
  }

  const res = await db.query<Record<string, unknown>>(
    `UPDATE webauthn_challenges
     SET used_at = NOW()
     WHERE id = $1
       AND purpose = $2
       AND used_at IS NULL
       AND expires_at > NOW()${userClause}
     RETURNING id, user_id, challenge`,
    params
  );

  const row = res.rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    userId: row.user_id ? String(row.user_id) : null,
    challenge: String(row.challenge),
  };
}

export async function listUserPasskeys(db: Database, userId: string): Promise<StoredPasskey[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM user_passkeys WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return res.rows.map(mapPasskeyRow);
}

export async function countUserPasskeys(db: Database, userId: string): Promise<number> {
  const res = await db.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM user_passkeys WHERE user_id = $1`,
    [userId]
  );
  return Number(res.rows[0]?.cnt || 0);
}

export async function findPasskeyByCredentialId(
  db: Database,
  credentialId: string
): Promise<StoredPasskey | null> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM user_passkeys WHERE credential_id = $1 LIMIT 1`,
    [credentialId]
  );
  return res.rows[0] ? mapPasskeyRow(res.rows[0]) : null;
}

export async function insertPasskey(
  db: Database,
  input: {
    userId: string;
    credentialId: string;
    publicKey: Uint8Array;
    counter: number;
    deviceType: 'singleDevice' | 'multiDevice';
    backedUp: boolean;
    transports?: string[];
    label?: string;
  }
): Promise<StoredPasskey> {
  const id = `pk_${crypto.randomBytes(12).toString('hex')}`;
  const cleanLabel = (input.label || '').trim().slice(0, 80) || 'Passkey';
  const publicKeyB64 = Buffer.from(input.publicKey).toString('base64url');
  const transports = parseTransports(input.transports || []);

  const res = await db.query<Record<string, unknown>>(
    `INSERT INTO user_passkeys (
      id, user_id, credential_id, public_key, counter, device_type, backed_up, transports_json, label
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
    RETURNING *`,
    [
      id,
      input.userId,
      input.credentialId,
      publicKeyB64,
      Math.max(0, Math.floor(input.counter)),
      input.deviceType,
      Boolean(input.backedUp),
      JSON.stringify(transports),
      cleanLabel,
    ]
  );
  return mapPasskeyRow(res.rows[0]);
}

export async function updatePasskeyCounterAndLastUsed(
  db: Database,
  passkeyId: string,
  newCounter: number,
  expectedCounter?: number
): Promise<boolean> {
  const safeNew = Math.max(0, Math.floor(newCounter));
  if (typeof expectedCounter === 'number') {
    const res = await db.query(
      `UPDATE user_passkeys SET counter = $2, last_used_at = NOW() WHERE id = $1 AND counter = $3`,
      [passkeyId, safeNew, Math.max(0, Math.floor(expectedCounter))]
    );
    return res.rowCount > 0;
  }
  const res = await db.query(
    `UPDATE user_passkeys SET counter = $2, last_used_at = NOW() WHERE id = $1`,
    [passkeyId, safeNew]
  );
  return res.rowCount > 0;
}

export async function renamePasskey(
  db: Database,
  userId: string,
  passkeyId: string,
  label: string
): Promise<StoredPasskey | null> {
  const cleanLabel = label.trim().slice(0, 80);
  if (!cleanLabel) return null;
  const res = await db.query<Record<string, unknown>>(
    `UPDATE user_passkeys SET label = $3 WHERE id = $1 AND user_id = $2 RETURNING *`,
    [passkeyId, userId, cleanLabel]
  );
  return res.rows[0] ? mapPasskeyRow(res.rows[0]) : null;
}

export async function deletePasskey(
  db: Database,
  userId: string,
  passkeyId: string
): Promise<boolean> {
  const res = await db.query(
    `DELETE FROM user_passkeys WHERE id = $1 AND user_id = $2`,
    [passkeyId, userId]
  );
  return (res.rowCount || 0) > 0;
}
