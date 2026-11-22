import { randomBytes, createHmac } from 'node:crypto';
import { inspect, format } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { createPhoneProtector, PhoneProtectionError } from './fixtures/legacy-phone-protection.js';
import type { PhoneProtectionConfig } from './fixtures/legacy-phone-protection.js';

vi.mock('node:crypto', async importOriginal => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomBytes: vi.fn(actual.randomBytes), createHmac: vi.fn(actual.createHmac) };
});
afterEach(() => { vi.clearAllMocks(); });
const USER = '123e4567-e89b-42d3-a456-426614174000', OTHER = '123e4567-e89b-42d3-a456-426614174001';
const PHONE = '19900000001';
const key = (start: number) => Uint8Array.from({ length: 32 }, (_, i) => start + i);
const config = (): PhoneProtectionConfig => ({ namespace: 'local', activeEncryptionKeyId: 'enc1', encryptionKeys: [{ id: 'enc1', secret: key(0) }], lookupKey: { id: 'idx1', secret: key(64) } });

it('公开 p1 兼容向量固定检索及 AAD 格式，避免改协议后无声丢失旧身份', () => {
  const vault = createPhoneProtector(config());
  const identifierHmac = 'p1.local.idx1.cb24c5fac9ea11bacce76c8e59ecc693c192e4bd13553f4a8392552b122d78f4';
  const encryptedIdentifier = 'lumi.p1.local.enc1.ERERERERERERERER.sVmtj4gwH55YTxQ.Wt_5RVcMig6MdIH5tcXruQ';
  expect(vault.lookup(PHONE)).toBe(identifierHmac);
  expect(vault.open({ userId: USER, encryptedIdentifier, identifierHmac })?.reveal()).toBe(PHONE);
});

it('AES-GCM 往返，号码不进入可序列化存储，带密钥检索标识稳定', () => {
  const vault = createPhoneProtector(config()), first = vault.seal(USER, PHONE), second = vault.seal(USER, PHONE);
  expect(first.storage().encryptedIdentifier).not.toBe(second.storage().encryptedIdentifier);
  expect(first.storage().identifierHmac).toBe(second.storage().identifierHmac);
  expect(first.storage().identifierHmac).toBe(vault.lookup(PHONE));
  expect(first.storage().identifierHmac).toMatch(/^p1\.local\.idx1\.[a-f0-9]{64}$/);
  expect(vault.lookup('19900000002')).not.toBe(vault.lookup(PHONE));
  expect(JSON.stringify(first.storage())).not.toContain(PHONE);
  expect(vault.open({ userId: USER, ...first.storage() })?.reveal()).toBe(PHONE);
  expect(vault.open({ userId: USER.toUpperCase(), ...first.storage() })?.reveal()).toBe(PHONE);
});

it('随机 nonce 为 12 字节，认证标签 16 字节，密文载荷恰好 11 字节', () => {
  const vault = createPhoneProtector(config());
  const envelopes = Array.from({ length: 16 }, () => vault.seal(USER, PHONE).storage().encryptedIdentifier);
  expect(new Set(envelopes).size).toBe(16);
  for (const envelope of envelopes) {
    const parts = envelope.split('.');
    expect(parts).toHaveLength(7);
    expect([parts[4],parts[5],parts[6]].map(value => Buffer.from(value, 'base64url').length)).toEqual([12,11,16]);
  }
  expect(vi.mocked(randomBytes).mock.calls.every(call => call[0] === 12)).toBe(true);
});

it('密文绑定用户和 HMAC，不能换到其他记录，也不能跨环境解密', () => {
  const vault = createPhoneProtector(config()), data = vault.seal(USER, PHONE).storage();
  expect(vault.open({ userId: OTHER, ...data })).toBeNull();
  expect(vault.open({ userId: USER, ...data, identifierHmac: vault.lookup('19900000002') })).toBeNull();
  const staging = createPhoneProtector({ ...config(), namespace: 'staging' });
  expect(staging.lookup(PHONE)).not.toBe(vault.lookup(PHONE));
  expect(staging.open({ userId: USER, ...data })).toBeNull();
  expect(staging.open({ userId: USER, encryptedIdentifier: data.encryptedIdentifier.replace('.local.', '.staging.'), identifierHmac: staging.lookup(PHONE) })).toBeNull();
});

it.each([4,5,6])('篡改 envelope 第 %s 段后必须认证失败，不返回部分明文', position => {
  const vault = createPhoneProtector(config()), data = vault.seal(USER, PHONE).storage(), parts = data.encryptedIdentifier.split('.');
  const binary = Buffer.from(parts[position], 'base64url'); binary[0] ^= 1; parts[position] = binary.toString('base64url');
  expect(vault.open({ userId: USER, ...data, encryptedIdentifier: parts.join('.') })).toBeNull();
});

it('保留旧加密 key 可读取旧记录，新密文使用 active key；替换 key ID 即使材料相同也认证失败', () => {
  const old = createPhoneProtector(config()), data = old.seal(USER, PHONE).storage();
  const keys = [...config().encryptionKeys, { id: 'enc2', secret: key(128) }];
  const rolling = createPhoneProtector({ ...config(), activeEncryptionKeyId: 'enc2', encryptionKeys: keys });
  expect(rolling.open({ userId: USER, ...data })?.reveal()).toBe(PHONE);
  expect(rolling.seal(USER, PHONE).storage().encryptedIdentifier.split('.')[3]).toBe('enc2');
  expect(rolling.lookup(PHONE)).toBe(data.identifierHmac);
  const removed = createPhoneProtector({ ...config(), activeEncryptionKeyId: 'enc2', encryptionKeys: [keys[1]] });
  expect(removed.open({ userId: USER, ...data })).toBeNull();
  const renamed = createPhoneProtector({ ...config(), activeEncryptionKeyId: 'enc2', encryptionKeys: [{ id: 'enc2', secret: key(0) }] });
  expect(renamed.open({ userId: USER, ...data, encryptedIdentifier: data.encryptedIdentifier.replace('.enc1.', '.enc2.') })).toBeNull();
});

it('单一检索 key 必须稳定；更换材料/ID 后不自动假装可查询旧记录', () => {
  const old = createPhoneProtector(config()), data = old.seal(USER, PHONE).storage();
  const changed = createPhoneProtector({ ...config(), lookupKey: { id: 'idx2', secret: key(96) } });
  expect(changed.lookup(PHONE)).not.toBe(data.identifierHmac);
  expect(changed.open({ userId: USER, ...data })).toBeNull();
});

it('复制加密与检索 key，不受调用方后续修改影响', () => {
  const aes = key(0), lookup = key(64);
  const vault = createPhoneProtector({ ...config(), encryptionKeys: [{ id: 'enc1', secret: aes }], lookupKey: { id: 'idx1', secret: lookup } });
  const data = vault.seal(USER, PHONE).storage(); aes.fill(0); lookup.fill(0);
  expect(vault.lookup(PHONE)).toBe(data.identifierHmac);
  expect(vault.open({ userId: USER, ...data })?.reveal()).toBe(PHONE);
});

it.each([undefined,null,19900000001,'',` ${PHONE}`,`${PHONE}\n`,'+8619900000001','１２３４５６７８９０１','12345678901','1990000000'])('拒绝非规范大陆手机号 %#，错误不回显号码', value => {
  const vault = createPhoneProtector(config());
  expect(() => vault.lookup(value)).toThrow(PhoneProtectionError);
  expect(() => vault.seal(USER, value)).toThrow('手机号身份操作无法完成');
});

it.each([undefined,null,{}, { ...config(), namespace: 'test' }, { ...config(), activeEncryptionKeyId: 'absent' }, { ...config(), encryptionKeys: [] },
  { ...config(), encryptionKeys: [{ id: 'enc1', secret: key(0) }, { id: 'enc1', secret: key(128) }] },
  { ...config(), encryptionKeys: [{ id: 'enc1', secret: new Uint8Array(31) }] }, { ...config(), lookupKey: { id: 'idx1', secret: new Uint8Array(33) } },
  { ...config(), lookupKey: { id: 'idx1', secret: key(0) } }, { ...config(), extra: 'SYNTHETIC_SECRET' },
])('错误配置 %# 不回退默认 key，拒绝复用加密/检索材料', value => {
  expect(() => createPhoneProtector(value as PhoneProtectionConfig)).toThrow(expect.objectContaining({ code: 'PHONE_CONFIG_INVALID', message: '手机号身份操作无法完成' }));
});

it('最大长度协议仍可解密，不接受非法 owner/额外编码/未知版本/key', () => {
  const vault = createPhoneProtector({ ...config(), namespace: 'production', activeEncryptionKeyId: 'a'.repeat(16), encryptionKeys: [{ id: 'a'.repeat(16), secret: key(0) }], lookupKey: { id: 'b'.repeat(16), secret: key(64) } });
  const data = vault.seal(USER, PHONE).storage();
  expect(data.encryptedIdentifier).toHaveLength(91); expect(data.identifierHmac).toHaveLength(95);
  expect(vault.open({ userId: USER, ...data })?.reveal()).toBe(PHONE);
  expect(() => vault.seal(USER + '\n', PHONE)).toThrow(PhoneProtectionError);
  for (const cipher of [data.encryptedIdentifier + '=', data.encryptedIdentifier + '\n', data.encryptedIdentifier.replace('.p1.', '.p2.'), data.encryptedIdentifier.replace(`.${'a'.repeat(16)}.`, '.missing.'), 'x'.repeat(10000)]) {
    expect(vault.open({ userId: USER, ...data, encryptedIdentifier: cipher })).toBeNull();
  }
  expect(vault.open({ userId: OTHER, ...data })).toBeNull();
});

it('存储包装和解密结果默认脱敏，只能显式取值', () => {
  const vault = createPhoneProtector(config()), sealed = vault.seal(USER, PHONE), opened = vault.open({ userId: USER, ...sealed.storage() })!;
  expect(JSON.stringify(sealed)).toBe('"[REDACTED_PHONE_IDENTITY]"');
  expect(JSON.stringify(opened)).toBe('"[REDACTED_PHONE]"');
  for (const value of [sealed, opened]) {
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.getOwnPropertyNames(value)).toEqual([]);
    for (const text of [String(value), format('%s %o %j', value, value, value), inspect(value, { showHidden: true, customInspect: false })]) {
      expect(text).not.toContain(PHONE); expect(text).not.toContain(sealed.storage().identifierHmac); expect(text).not.toContain(sealed.storage().encryptedIdentifier);
    }
  }
});

it('随机源与 HMAC 故障不返回明文/固定密文或底层 cause', () => {
  const vault = createPhoneProtector(config());
  vi.mocked(randomBytes).mockImplementationOnce(() => { throw new Error('SYNTHETIC_SECRET'); });
  expect(() => vault.seal(USER, PHONE)).toThrow(expect.objectContaining({ code: 'PHONE_PROTECTION_FAILED' }));
  vi.mocked(createHmac).mockImplementationOnce(() => { throw new Error('SYNTHETIC_SECRET'); });
  try { vault.lookup(PHONE); throw new Error('expected failure'); }
  catch (error) { expect(error).toMatchObject({ code: 'PHONE_PROTECTION_FAILED', message: '手机号身份操作无法完成' }); expect(error).not.toHaveProperty('cause'); }
});
