import { createCipheriv, createDecipheriv, createHmac, createSecretKey, randomBytes, timingSafeEqual } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { inspect } from 'node:util';
import { decodeObjectId } from '@lumi/contracts';

export interface PhoneProtectionConfig {
  readonly namespace: 'local' | 'staging' | 'production';
  readonly activeEncryptionKeyId: string;
  readonly encryptionKeys: readonly { readonly id: string; readonly secret: Uint8Array }[];
  readonly lookupKey: { readonly id: string; readonly secret: Uint8Array };
}
export interface ProtectedPhone {
  storage(): Readonly<{ encryptedIdentifier: string; identifierHmac: string }>;
  toJSON(): string;
  toString(): string;
}
export interface PrivatePhone { reveal(): string; toJSON(): string; toString(): string }
export interface PhoneProtector {
  seal(userId: string, phone: unknown): ProtectedPhone;
  lookup(phone: unknown): string;
  open(value: { userId: string; encryptedIdentifier: string; identifierHmac: string }): PrivatePhone | null;
}
export class PhoneProtectionError extends Error {
  readonly name = 'PhoneProtectionError';
  readonly code: 'PHONE_CONFIG_INVALID' | 'PHONE_INPUT_INVALID' | 'PHONE_PROTECTION_FAILED';
  constructor(code: PhoneProtectionError['code']) { super('手机号身份操作无法完成'); this.code = code; }
}
const invalidConfig = (): never => { throw new PhoneProtectionError('PHONE_CONFIG_INVALID'); };
const invalidInput = (): never => { throw new PhoneProtectionError('PHONE_INPUT_INVALID'); };
const keyId = (value: unknown): value is string => typeof value === 'string' && value.length >= 1 && value.length <= 16 && /^[a-z0-9]/.test(value) && !/[^a-z0-9_-]/.test(value);
function fields(value: unknown, names: readonly string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== names.length ||
    !names.every(name => Object.hasOwn(value, name) && 'value' in Object.getOwnPropertyDescriptor(value, name)!)) return invalidConfig();
  return value as Record<string, unknown>;
}
function phone(value: unknown): string {
  if (typeof value !== 'string' || value.length !== 11 || !/^1[3-9][0-9]{9}$/.test(value)) return invalidInput();
  return value;
}
function user(value: unknown): string {
  if (typeof value !== 'string' || value.length !== 36) return invalidInput();
  try { return decodeObjectId(value); } catch { return invalidInput(); }
}
function bytes(value: string, length: number): Buffer | null {
  if (/[^A-Za-z0-9_-]/.test(value) || value.length !== Math.ceil(length * 8 / 6)) return null;
  const decoded = Buffer.from(value, 'base64url');
  return decoded.length === length && decoded.toString('base64url') === value ? decoded : null;
}
class SealedPhone implements ProtectedPhone {
  readonly #cipher: string;
  readonly #index: string;
  constructor(cipher: string, index: string) { this.#cipher = cipher; this.#index = index; Object.freeze(this); }
  storage() { return Object.freeze({ encryptedIdentifier: this.#cipher, identifierHmac: this.#index }); }
  toJSON() { return '[REDACTED_PHONE_IDENTITY]'; }
  toString() { return this.toJSON(); }
  [Symbol.toPrimitive]() { return this.toJSON(); }
  [inspect.custom]() { return this.toJSON(); }
}
class OpenedPhone implements PrivatePhone {
  readonly #phone: string;
  constructor(value: string) { this.#phone = value; Object.freeze(this); }
  reveal() { return this.#phone; }
  toJSON() { return '[REDACTED_PHONE]'; }
  toString() { return this.toJSON(); }
  [Symbol.toPrimitive]() { return this.toJSON(); }
  [inspect.custom]() { return this.toJSON(); }
}

// Server-only: no default keys, global singleton, provider registration or SMS delivery.
export function createPhoneProtector(value: PhoneProtectionConfig): PhoneProtector {
  const config = fields(value, ['namespace', 'activeEncryptionKeyId', 'encryptionKeys', 'lookupKey']);
  const { namespace, activeEncryptionKeyId } = config;
  const lookupConfig = fields(config.lookupKey, ['id', 'secret']);
  if (typeof namespace !== 'string' || !['local','staging','production'].includes(namespace) || !keyId(activeEncryptionKeyId) ||
    !Array.isArray(config.encryptionKeys) || config.encryptionKeys.length < 1 || config.encryptionKeys.length > 3 ||
    !keyId(lookupConfig.id) || !(lookupConfig.secret instanceof Uint8Array) || lookupConfig.secret.byteLength !== 32) return invalidConfig();
  const lookupKeyId = lookupConfig.id;
  const encryptionKeys = new Map<string, KeyObject>();
  let lookupKey: KeyObject;
  const lookupCopy = Buffer.from(lookupConfig.secret);
  try {
    lookupKey = createSecretKey(lookupCopy);
    for (const item of config.encryptionKeys) {
      const entry = fields(item, ['id', 'secret']);
      if (!keyId(entry.id) || encryptionKeys.has(entry.id) || !(entry.secret instanceof Uint8Array) || entry.secret.byteLength !== 32) return invalidConfig();
      const copy = Buffer.from(entry.secret);
      try {
        if (timingSafeEqual(copy, lookupCopy)) return invalidConfig();
        encryptionKeys.set(entry.id, createSecretKey(copy));
      } finally { copy.fill(0); }
    }
  } catch { return invalidConfig(); }
  finally { lookupCopy.fill(0); }
  const activeKey = encryptionKeys.get(activeEncryptionKeyId);
  if (!activeKey) return invalidConfig();
  function lookup(value: unknown) {
    const identifier = phone(value);
    try {
      const digest = createHmac('sha256', lookupKey).update(`lumi-phone-lookup:p1\0${namespace}\0sms_cn\0`, 'ascii').update(identifier, 'ascii').digest('hex');
      return `p1.${namespace}.${lookupKeyId}.${digest}`;
    } catch { throw new PhoneProtectionError('PHONE_PROTECTION_FAILED'); }
  }
  const aad = (userId: string, index: string, encryptionKeyId: string) => Buffer.from(JSON.stringify(['lumi-phone','p1',namespace,'sms_cn',userId,index,encryptionKeyId]), 'ascii');
  return Object.freeze({
    lookup,
    seal(userId: string, value: unknown): ProtectedPhone {
      const owner = user(userId), identifier = phone(value), index = lookup(identifier);
      try {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', activeKey, iv, { authTagLength: 16 });
        cipher.setAAD(aad(owner, index, activeEncryptionKeyId));
        const encrypted = Buffer.concat([cipher.update(identifier, 'ascii'), cipher.final()]);
        const envelope = `lumi.p1.${namespace}.${activeEncryptionKeyId}.${iv.toString('base64url')}.${encrypted.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}`;
        return new SealedPhone(envelope, index);
      } catch { throw new PhoneProtectionError('PHONE_PROTECTION_FAILED'); }
    },
    open(value: { userId: string; encryptedIdentifier: string; identifierHmac: string }): PrivatePhone | null {
      if (!value || typeof value !== 'object' || typeof value.encryptedIdentifier !== 'string' || value.encryptedIdentifier.length > 91 ||
        typeof value.identifierHmac !== 'string' || value.identifierHmac.length > 95) return null;
      let owner: string;
      try { owner = user(value.userId); } catch { return null; }
      const parts = value.encryptedIdentifier.split('.'), index = value.identifierHmac.split('.');
      if (parts.length !== 7 || parts[0] !== 'lumi' || parts[1] !== 'p1' || parts[2] !== namespace || !keyId(parts[3]) ||
        index.length !== 4 || index[0] !== 'p1' || index[1] !== namespace || index[2] !== lookupKeyId || index[3].length !== 64 || /[^0-9a-f]/.test(index[3])) return null;
      const key = encryptionKeys.get(parts[3]), iv = bytes(parts[4], 12), encrypted = bytes(parts[5], 11), tag = bytes(parts[6], 16);
      if (!key || !iv || !encrypted || !tag) return null;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
        decipher.setAAD(aad(owner, value.identifierHmac, parts[3]));
        decipher.setAuthTag(tag);
        const identifier = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
        const expected = lookup(identifier);
        if (!timingSafeEqual(Buffer.from(expected, 'ascii'), Buffer.from(value.identifierHmac, 'ascii'))) return null;
        return new OpenedPhone(identifier);
      } catch { return null; }
    },
  });
}
