import { describe, expect, it } from 'vitest';
import {
  decryptJson,
  encryptJson,
  generateApiKey,
  hashApiKey,
  signSessionToken,
  verifySessionToken,
} from '../src/server/crypto.js';

describe('crypto utilities', () => {
  it('encrypts and decrypts JSON payloads with AES-256-GCM', () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const payload = { accessToken: 'EAA_secret_token', refreshToken: '1//refresh', accountId: 'act_123' };

    const encrypted = encryptJson(payload, key);
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain('EAA_secret_token');

    const decrypted = decryptJson(encrypted, key);
    expect(decrypted).toEqual(payload);
  });

  it('rejects tampered ciphertext', () => {
    const key = 'a'.repeat(64);
    const encrypted = encryptJson({ secret: 'value' }, key);
    const parts = encrypted.split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => decryptJson(parts.join(':'), key)).toThrow();
  });

  it('generates and hashes Windsor API keys consistently', () => {
    const generated = generateApiKey();
    expect(generated.rawKey.startsWith('uno_live_')).toBe(true);
    expect(generated.prefix).toBe(generated.rawKey.slice(0, 15));
    expect(hashApiKey(generated.rawKey)).toBe(generated.hash);
  });

  it('signs and verifies HMAC session tokens with expiration', () => {
    const secret = 'super-secret-admin-pass';
    const validToken = signSessionToken(secret, Date.now() + 60_000);
    expect(verifySessionToken(validToken, secret)).toBe(true);
    expect(verifySessionToken(validToken, 'wrong-secret')).toBe(false);

    const expiredToken = signSessionToken(secret, Date.now() - 1000);
    expect(verifySessionToken(expiredToken, secret)).toBe(false);
  });
});
