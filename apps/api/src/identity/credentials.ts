import { createHmac, createSecretKey, randomBytes, timingSafeEqual } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { inspect } from 'node:util';

export type CredentialPurpose = 'REFRESH' | 'WEB_SESSION';
export interface CredentialConfig {
  readonly namespace: 'local' | 'staging' | 'production';
  readonly activeKeyId: string;
  readonly keys: readonly { readonly id: string; readonly secret: Uint8Array }[];
}
export interface GeneratedCredential {
  /** Sensitive: only reveal after the persistence transaction commits. */
  reveal(): string;
  /** Internal storage/query value, never a bearer credential or a log field. */
  storageHash(): string;
  toJSON(): string;
  toString(): string;
}
export interface CredentialIssuer {
  issue(purpose: CredentialPurpose): GeneratedCredential;
  /** Syntax + digest derivation only; database/session state must still authorize it. */
  readHash(purpose: CredentialPurpose, value: unknown): string | null;
  matches(purpose: CredentialPurpose, value: unknown, expectedHash: unknown): boolean;
}
export class CredentialError extends Error {
  readonly name = 'CredentialError';
  readonly code: 'CREDENTIAL_CONFIG_INVALID' | 'CREDENTIAL_PURPOSE_INVALID' | 'CREDENTIAL_GENERATION_FAILED' | 'CREDENTIAL_HASH_FAILED';
  constructor(code: CredentialError['code']) { super('认证凭据操作无法完成'); this.code = code; }
}

const REDACTED = '[REDACTED_CREDENTIAL]';
const markers = Object.freeze({ REFRESH: 'r', WEB_SESSION: 'w' });
const isPurpose = (value: unknown): value is CredentialPurpose => value === 'REFRESH' || value === 'WEB_SESSION';
const keyId = (value: unknown): value is string => typeof value === 'string' && value.length >= 1 && value.length <= 16 &&
  /^[a-z0-9]/.test(value) && !/[^a-z0-9_-]/.test(value);
const isHash = (value: unknown): value is string => typeof value === 'string' && value.length === 64 && !/[^0-9a-f]/.test(value);
const invalidConfig = (): never => { throw new CredentialError('CREDENTIAL_CONFIG_INVALID'); };
function fields(value: unknown, names: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== names.length ||
    !names.every(name => Object.hasOwn(value, name) && 'value' in Object.getOwnPropertyDescriptor(value, name)!)) return invalidConfig();
  return value as Record<string, unknown>;
}

class SecretCredential implements GeneratedCredential {
  readonly #raw: string;
  readonly #hash: string;
  constructor(raw: string, hash: string) { this.#raw = raw; this.#hash = hash; Object.freeze(this); }
  reveal() { return this.#raw; }
  storageHash() { return this.#hash; }
  toJSON() { return REDACTED; }
  toString() { return REDACTED; }
  [Symbol.toPrimitive]() { return REDACTED; }
  [inspect.custom]() { return REDACTED; }
}

// Server-only primitive. No global environment reader, default key or startup issuance.
export function createCredentialIssuer(value: CredentialConfig): CredentialIssuer {
  const config = fields(value, ['namespace', 'activeKeyId', 'keys']);
  const { namespace, activeKeyId } = config;
  if (typeof namespace !== 'string' || !['local', 'staging', 'production'].includes(namespace) ||
    !keyId(activeKeyId) || !Array.isArray(config.keys) || config.keys.length < 1 || config.keys.length > 3) return invalidConfig();
  const keys = new Map<string, KeyObject>();
  for (const item of config.keys) {
    const entry = fields(item, ['id', 'secret']);
    if (!keyId(entry.id) || keys.has(entry.id) || !(entry.secret instanceof Uint8Array) || entry.secret.byteLength !== 32) return invalidConfig();
    // Own a copy: later mutation of caller buffers cannot change the issuer's digests.
    const copy = Buffer.from(entry.secret);
    try { keys.set(entry.id, createSecretKey(copy)); }
    catch { return invalidConfig(); }
    finally { copy.fill(0); }
  }
  const activeKey = keys.get(activeKeyId);
  if (!activeKey) return invalidConfig();
  function hash(raw: string, key: KeyObject) {
    try { return createHmac('sha256', key).update('lumi-credential-hash:c1\0', 'ascii').update(raw, 'ascii').digest('hex'); }
    catch { throw new CredentialError('CREDENTIAL_HASH_FAILED'); }
  }
  function readHash(purpose: CredentialPurpose, raw: unknown): string | null {
    if (!isPurpose(purpose) || typeof raw !== 'string' || raw.length > 81) return null;
    const parts = raw.split('.');
    if (parts.length !== 6 || parts[0] !== 'lumi' || parts[1] !== 'c1' || parts[2] !== markers[purpose] || parts[3] !== namespace || !keyId(parts[4])) return null;
    const key = keys.get(parts[4]), payload = parts[5];
    if (!key || payload.length !== 43 || /[^A-Za-z0-9_-]/.test(payload)) return null;
    const bytes = Buffer.from(payload, 'base64url');
    if (bytes.length !== 32 || bytes.toString('base64url') !== payload) return null;
    return hash(raw, key);
  }
  return Object.freeze({
    issue(purpose: CredentialPurpose): GeneratedCredential {
      if (!isPurpose(purpose)) throw new CredentialError('CREDENTIAL_PURPOSE_INVALID');
      let raw: string;
      try { raw = `lumi.c1.${markers[purpose]}.${namespace}.${activeKeyId}.${randomBytes(32).toString('base64url')}`; }
      catch { throw new CredentialError('CREDENTIAL_GENERATION_FAILED'); }
      return new SecretCredential(raw, hash(raw, activeKey));
    },
    readHash,
    matches(purpose: CredentialPurpose, raw: unknown, expectedHash: unknown): boolean {
      if (!isHash(expectedHash)) return false;
      const actual = readHash(purpose, raw);
      if (actual === null) return false;
      try { return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expectedHash, 'hex')); }
      catch { throw new CredentialError('CREDENTIAL_HASH_FAILED'); }
    },
  });
}
