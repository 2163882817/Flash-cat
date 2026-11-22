import { randomBytes, createHmac } from 'node:crypto';
import { inspect, format } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { createCredentialIssuer, CredentialError } from '../src/identity/credentials.js';
import type { CredentialConfig, CredentialPurpose } from '../src/identity/credentials.js';

vi.mock('node:crypto', async importOriginal => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomBytes: vi.fn(actual.randomBytes), createHmac: vi.fn(actual.createHmac) };
});
afterEach(() => { vi.clearAllMocks(); });

// Public synthetic protocol fixtures, not deployment secrets.
const key = () => Uint8Array.from({ length: 32 }, (_, index) => index);
const secondKey = () => Uint8Array.from({ length: 32 }, (_, index) => 255 - index);
const config = (): CredentialConfig => ({ namespace: 'local', activeKeyId: 'k1', keys: [{ id: 'k1', secret: key() }] });
const fixture = `lumi.c1.r.local.k1.${Buffer.alloc(32, 66).toString('base64url')}`;
const vector = '681e2865a71a1038c9149b3e2475ac6c3d84913e9af146d88f3c2260d38bc3d0';

it('固定协议向量保持稳定，派生摘要不代表存在已登录会话', () => {
  const issuer = createCredentialIssuer(config());
  expect(issuer.readHash('REFRESH', fixture)).toBe(vector);
  expect(issuer.matches('REFRESH', fixture, vector)).toBe(true);
});

it.each(['REFRESH', 'WEB_SESSION'] as const)('%s 生成 32 字节随机载荷，返回存储兼容摘要', purpose => {
  const issuer = createCredentialIssuer(config());
  const generated = issuer.issue(purpose);
  const raw = generated.reveal();
  expect(raw.split('.')).toHaveLength(6);
  expect(Buffer.from(raw.split('.')[5], 'base64url')).toHaveLength(32);
  expect(issuer.readHash(purpose, raw)).toBe(generated.storageHash());
  expect(generated.storageHash()).toMatch(/^[0-9a-f]{64}$/);
  expect(issuer.matches(purpose, raw, generated.storageHash())).toBe(true);
  expect(Object.isFrozen(generated)).toBe(true);
});

it('重复生成使用新随机载荷，不依赖 Math.random、时钟或固定测试值', () => {
  const issuer = createCredentialIssuer(config());
  const fallback = vi.spyOn(Math, 'random').mockImplementation(() => { throw new Error('forbidden'); });
  try {
    const values = Array.from({ length: 64 }, () => issuer.issue('REFRESH').reveal());
    expect(new Set(values).size).toBe(64);
    expect(vi.mocked(randomBytes)).toHaveBeenCalledTimes(64);
    expect(vi.mocked(randomBytes).mock.calls.every(call => call[0] === 32)).toBe(true);
  } finally { fallback.mockRestore(); }
});

it('用途与环境隔离，改写头部后也不能匹配原摘要', () => {
  const issuer = createCredentialIssuer(config());
  expect(issuer.readHash('WEB_SESSION', fixture)).toBeNull();
  const web = fixture.replace('.r.', '.w.');
  expect(issuer.readHash('WEB_SESSION', web)).not.toBe(vector);
  expect(issuer.matches('WEB_SESSION', web, vector)).toBe(false);
  const staging = createCredentialIssuer({ ...config(), namespace: 'staging' });
  expect(staging.readHash('REFRESH', fixture)).toBeNull();
  expect(staging.matches('REFRESH', fixture.replace('.local.', '.staging.'), vector)).toBe(false);
});

it('显式保留旧 key 可读旧摘要，新凭据使用 active key，移除旧 key 拒绝旧值', () => {
  const keys = [{ id: 'k1', secret: key() }, { id: 'k2', secret: secondKey() }];
  const rolling = createCredentialIssuer({ ...config(), activeKeyId: 'k2', keys });
  expect(rolling.readHash('REFRESH', fixture)).toBe(vector);
  const fresh = rolling.issue('REFRESH');
  expect(fresh.reveal().split('.')[4]).toBe('k2');
  expect(rolling.matches('REFRESH', fresh.reveal(), fresh.storageHash())).toBe(true);
  const retired = createCredentialIssuer({ ...config(), activeKeyId: 'k2', keys: [keys[1]] });
  expect(retired.readHash('REFRESH', fixture)).toBeNull();
  expect(retired.matches('REFRESH', fresh.reveal(), fresh.storageHash())).toBe(true);
});

it('key ID 也参与摘要，重启保持相同配置可稳定派生，改用同 ID 新密钥不能匹配', () => {
  const another = createCredentialIssuer(config());
  expect(another.readHash('REFRESH', fixture)).toBe(vector);
  const renamed = createCredentialIssuer({ ...config(), activeKeyId: 'k2', keys: [{ id: 'k2', secret: key() }] });
  expect(renamed.matches('REFRESH', fixture.replace('.k1.', '.k2.'), vector)).toBe(false);
  const replaced = createCredentialIssuer({ ...config(), keys: [{ id: 'k1', secret: secondKey() }] });
  expect(replaced.matches('REFRESH', fixture, vector)).toBe(false);
});

it('复制调用方密钥及配置，后续修改原缓冲区不改变现有 issuer', () => {
  const original = key(); const keys = [{ id: 'k1', secret: original }];
  const data = { namespace: 'local' as const, activeKeyId: 'k1', keys };
  const issuer = createCredentialIssuer(data);
  original.fill(255); keys[0].id = 'changed'; data.activeKeyId = 'changed';
  expect(issuer.readHash('REFRESH', fixture)).toBe(vector);
  expect(issuer.issue('REFRESH').reveal().split('.')[4]).toBe('k1');
});

it('最大合法 key ID 和环境仍可生成、派生；底层比较只接受规范摘要', () => {
  const issuer = createCredentialIssuer({ namespace: 'production', activeKeyId: 'a'.repeat(16), keys: [{ id: 'a'.repeat(16), secret: key() }] });
  const generated = issuer.issue('REFRESH');
  expect(generated.reveal()).toHaveLength(81);
  expect(issuer.matches('REFRESH', generated.reveal(), generated.storageHash())).toBe(true);
  for (const expected of [undefined, null, 123, 'a'.repeat(63), 'a'.repeat(65), vector.toUpperCase(), vector + '\n']) {
    expect(issuer.matches('REFRESH', generated.reveal(), expected)).toBe(false);
  }
  const different = (generated.storageHash()[0] === '0' ? '1' : '0') + generated.storageHash().slice(1);
  expect(issuer.matches('REFRESH', generated.reveal(), different)).toBe(false);
});

it.each([undefined, null, 123, {}, '', 'Bearer ' + fixture, fixture + '\n', ' ' + fixture, fixture + '=', fixture.replace('c1', 'c2'), fixture.replace('.k1.', '.missing.'), fixture.replace('.r.', '.R.'), fixture.replace('.local.', '.production.'), fixture + '.extra', 'x'.repeat(1_000_000)])('不规范或未知凭据 %# 直接拒绝，不回显输入', raw => {
  const issuer = createCredentialIssuer(config());
  expect(issuer.readHash('REFRESH', raw)).toBeNull();
  expect(issuer.matches('REFRESH', raw, vector)).toBe(false);
});

it('拒绝等价非规范 base64url 编码，不能为同一载荷制造第二个凭据拼写', () => {
  const payload = fixture.split('.')[5];
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const alias = payload.slice(0, -1) + alphabet[alphabet.indexOf(payload.at(-1)!) + 1];
  expect(Buffer.from(alias, 'base64url')).toEqual(Buffer.from(payload, 'base64url'));
  expect(createCredentialIssuer(config()).readHash('REFRESH', fixture.replace(payload, alias))).toBeNull();
});

it.each([undefined, null, {}, { ...config(), namespace: 'SYNTHETIC_SECRET' }, { ...config(), activeKeyId: 'missing' },
  { ...config(), keys: [] }, { ...config(), keys: Array.from({ length: 4 }, (_, i) => ({ id: `k${i}`, secret: key() })) },
  { ...config(), keys: [{ id: 'k1', secret: key() }, { id: 'k1', secret: key() }] },
  { ...config(), keys: [{ id: 'k1', secret: 'SYNTHETIC_SECRET' }] }, { ...config(), keys: [{ id: 'k1', secret: new Uint8Array(31) }] },
  { ...config(), keys: [{ id: 'k1', secret: new Uint8Array(33) }] }, { ...config(), activeKeyId: 'k1\n' }, { ...config(), extra: 'SYNTHETIC_SECRET' },
])('没有默认密钥或环境，错误配置 %# 使用静态错误', value => {
  let caught: unknown;
  try { createCredentialIssuer(value as CredentialConfig); } catch (error) { caught = error; }
  expect(caught).toBeInstanceOf(CredentialError);
  expect(caught).toMatchObject({ code: 'CREDENTIAL_CONFIG_INVALID', message: '认证凭据操作无法完成' });
  expect(String(caught)).not.toContain('SYNTHETIC_SECRET');
});

it('不执行配置 getter，未知用途不生成随机数，也不隐式换成刷新用途', () => {
  const getter = vi.fn(() => { throw new Error('SYNTHETIC_SECRET'); });
  const bad = { namespace: 'local', activeKeyId: 'k1', get keys() { return getter(); } };
  expect(() => createCredentialIssuer(bad as CredentialConfig)).toThrow(CredentialError);
  expect(getter).not.toHaveBeenCalled();
  const issuer = createCredentialIssuer(config());
  expect(() => issuer.issue('ACCESS' as CredentialPurpose)).toThrow(CredentialError);
  expect(issuer.readHash('ACCESS' as CredentialPurpose, fixture)).toBeNull();
  expect(vi.mocked(randomBytes)).not.toHaveBeenCalled();
});

it('常见 JSON/字符串/日志检查默认脱敏，原文与摘要必须主动取值', () => {
  const issuer = createCredentialIssuer(config()); const generated = issuer.issue('REFRESH');
  expect(JSON.stringify({ credential: generated })).toBe('{"credential":"[REDACTED_CREDENTIAL]"}');
  expect(String(generated)).toBe('[REDACTED_CREDENTIAL]');
  expect(`${generated}`).toBe('[REDACTED_CREDENTIAL]');
  expect(Object.getOwnPropertyNames(generated)).toEqual([]);
  for (const text of [format('%s %o %j', generated, generated, generated), inspect(generated), inspect(generated, { showHidden: true, customInspect: false }), inspect(issuer)]) {
    expect(text).not.toContain(generated.reveal()); expect(text).not.toContain(generated.storageHash()); expect(text).not.toContain(Buffer.from(key()).toString('hex'));
  }
});

it('随机源或摘要运算失败时关闭失败，错误不携带原文/密钥或供应商 cause', () => {
  const issuer = createCredentialIssuer(config());
  vi.mocked(randomBytes).mockImplementationOnce(() => { throw new Error('SYNTHETIC_SECRET'); });
  expect(() => issuer.issue('REFRESH')).toThrow(expect.objectContaining({ code: 'CREDENTIAL_GENERATION_FAILED' }));
  vi.mocked(createHmac).mockImplementationOnce(() => { throw new Error('SYNTHETIC_SECRET'); });
  try { issuer.readHash('REFRESH', fixture); throw new Error('expected failure'); }
  catch (error) { expect(error).toMatchObject({ code: 'CREDENTIAL_HASH_FAILED', message: '认证凭据操作无法完成' }); expect(error).not.toHaveProperty('cause'); expect(String(error)).not.toContain('SYNTHETIC_SECRET'); }
});
