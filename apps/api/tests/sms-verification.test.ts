import 'reflect-metadata';
import { BadRequestException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { expect, it } from 'vitest';
import { AppModule } from './fixtures/legacy-sms/app.module.js';
import { createApiApplication } from '../src/application.js';
import type { RequestSummary } from '../src/application.js';
import { IsolatedSmsService, SMS_TEST_FIXTURES, SmsRateLimitException } from './fixtures/legacy-sms/isolated-sms.js';

const PHONE = SMS_TEST_FIXTURES[0];
const OTHER = SMS_TEST_FIXTURES[1];
const MINUTE = 60_000;
const START = Date.parse('2026-10-29T00:00:00Z');
const UNKNOWN_ID = '123e4567-e89b-42d3-a456-426614174000';
const wrong = (code: string) => ((Number(code) + 1) % 1_000_000).toString().padStart(6, '0');
function harness() {
  let time = START;
  const sms = new IsolatedSmsService(() => time);
  sms.request({ phone: PHONE }, '127.0.0.1');
  const delivery = sms.readTestDelivery(PHONE)!;
  const body = { phone: PHONE, challengeId: delivery.challengeId, code: delivery.code };
  return { sms, body, at(value: number) { time = START + value; } };
}

it('正确号码/challenge/验证码仅成功一次，消费后删除可读取投递且不创建凭据', () => {
  const { sms, body } = harness();
  const result = sms.verify(body, '127.0.0.1');
  expect(result).toEqual({ channel: 'ISOLATED_TEST', status: 'TEST_VERIFIED' });
  expect(Object.isFrozen(result)).toBe(true);
  expect(sms.readTestDelivery(PHONE)).toBeUndefined();
  expect(() => sms.verify(body, '127.0.0.1')).toThrow(UnprocessableEntityException);
  expect(() => sms.request({ phone: PHONE }, '127.0.0.2')).toThrow(SmsRateLimitException);
});

it('前 4 次错误不作废，随后正确值仍能消费', () => {
  const { sms, body } = harness();
  for (let i = 0; i < 4; i++) expect(() => sms.verify({ ...body, code: wrong(body.code) }, `127.0.0.${i + 2}`)).toThrow(UnprocessableEntityException);
  expect(sms.readTestDelivery(PHONE)).toBeDefined();
  expect(sms.verify(body, '127.0.0.1').status).toBe('TEST_VERIFIED');
});

it('跨 IP 累计第 5 次错误立即作废，原正确值也不能再用', () => {
  const { sms, body } = harness();
  for (let i = 0; i < 5; i++) expect(() => sms.verify({ ...body, code: wrong(body.code) }, `127.0.0.${i + 2}`)).toThrow(UnprocessableEntityException);
  expect(sms.readTestDelivery(PHONE)).toBeUndefined();
  expect(() => sms.verify(body, '127.0.0.8')).toThrow(UnprocessableEntityException);
});

it.each([[5 * MINUTE - 1, true], [5 * MINUTE, false], [5 * MINUTE + 1, false]] as const)('有效期边界 %s 毫秒，成功=%s', (elapsed, valid) => {
  const { sms, body, at } = harness(); at(elapsed);
  if (valid) expect(sms.verify(body, '127.0.0.1').status).toBe('TEST_VERIFIED');
  else expect(() => sms.verify(body, '127.0.0.1')).toThrow(UnprocessableEntityException);
  expect(sms.readTestDelivery(PHONE)).toBeUndefined();
});

it('新投递立即替换旧 challenge，旧 ID 的尝试不能作废新投递', () => {
  const { sms, body, at } = harness();
  at(MINUTE); sms.request({ phone: PHONE }, '127.0.0.1');
  const next = sms.readTestDelivery(PHONE)!;
  expect(next.challengeId).not.toBe(body.challengeId);
  for (let i = 0; i < 5; i++) expect(() => sms.verify(body, '127.0.0.1')).toThrow(UnprocessableEntityException);
  expect(sms.verify({ phone: PHONE, challengeId: next.challengeId, code: next.code }, '127.0.0.1').status).toBe('TEST_VERIFIED');
});

it('猜测其他 ID 或使用其他测试号码不扣除正确 challenge 的错误次数', () => {
  const { sms, body } = harness();
  sms.request({ phone: OTHER }, '127.0.0.2');
  const other = sms.readTestDelivery(OTHER)!;
  for (let i = 0; i < 5; i++) {
    expect(() => sms.verify({ ...body, phone: OTHER }, '127.0.0.3')).toThrow(UnprocessableEntityException);
    expect(() => sms.verify({ ...body, challengeId: UNKNOWN_ID }, '127.0.0.4')).toThrow(UnprocessableEntityException);
  }
  expect(sms.verify({ phone: OTHER, challengeId: other.challengeId, code: other.code }, '127.0.0.2').status).toBe('TEST_VERIFIED');
  expect(sms.verify(body, '127.0.0.1').status).toBe('TEST_VERIFIED');
});

it('challenge 使用共享 UUIDv4 语义，大小写规范化后仍可验证', () => {
  const { sms, body } = harness();
  expect(sms.verify({ ...body, challengeId: body.challengeId.toUpperCase() }, '127.0.0.1').status).toBe('TEST_VERIFIED');
});

it.each([
  undefined, null, [], {}, { code: undefined }, { code: 123456 }, { code: '12345' }, { code: '1234567' },
  { code: '１２３４５６' }, { code: '123456\n' }, { code: ' abcde' }, { challengeId: `${UNKNOWN_ID}\n` },
  { challengeId: '123e4567-e89b-12d3-a456-426614174000' }, { phone: '13812345678' }, { remainingAttempts: 100 },
])('无效校验格式 %# 返回 400，不销毁现有投递', patch => {
  const { sms, body } = harness();
  const input = patch && !Array.isArray(patch) && Object.keys(patch).length ? { ...body, ...patch } : patch;
  expect(() => sms.verify(input, '127.0.0.1')).toThrow(BadRequestException);
  expect(sms.verify(body, '127.0.0.1').status).toBe('TEST_VERIFIED');
});

it('请求与校验共享来源额度，触发 429 不消费正确验证码', () => {
  const { sms, body } = harness();
  for (let i = 0; i < 9; i++) expect(() => sms.verify({}, '127.0.0.1')).toThrow(BadRequestException);
  expect(() => sms.verify(body, '127.0.0.1')).toThrow(SmsRateLimitException);
  expect(sms.readTestDelivery(PHONE)).toBeDefined();
  expect(sms.verify(body, '127.0.0.2').status).toBe('TEST_VERIFIED');
});

it('被拒绝的重发不重置错误次数，验证失效也不清除发送间隔', () => {
  const { sms, body } = harness();
  for (let i = 0; i < 4; i++) expect(() => sms.verify({ ...body, code: wrong(body.code) }, '127.0.0.1')).toThrow(UnprocessableEntityException);
  expect(() => sms.request({ phone: PHONE }, '127.0.0.1')).toThrow(SmsRateLimitException);
  expect(() => sms.verify({ ...body, code: wrong(body.code) }, '127.0.0.1')).toThrow(UnprocessableEntityException);
  expect(sms.readTestDelivery(PHONE)).toBeUndefined();
  expect(() => sms.request({ phone: PHONE }, '127.0.0.2')).toThrow(SmsRateLimitException);
});

it('成功校验不清除号码每小时发送额度', () => {
  const { sms, body, at } = harness();
  sms.verify(body, '127.0.0.1');
  for (let i = 1; i < 5; i++) {
    at(i * MINUTE); sms.request({ phone: PHONE }, '127.0.0.1');
    const next = sms.readTestDelivery(PHONE)!;
    sms.verify({ phone: PHONE, challengeId: next.challengeId, code: next.code }, '127.0.0.1');
  }
  at(5 * MINUTE); expect(() => sms.request({ phone: PHONE }, '127.0.0.1')).toThrow(SmsRateLimitException);
});

it('过期后重发获得新的 5 次预算，旧 challenge 永不恢复', () => {
  const { sms, body, at } = harness();
  at(5 * MINUTE); expect(() => sms.verify(body, '127.0.0.1')).toThrow(UnprocessableEntityException);
  sms.request({ phone: PHONE }, '127.0.0.1');
  const next = sms.readTestDelivery(PHONE)!;
  for (let i = 0; i < 4; i++) expect(() => sms.verify({ phone: PHONE, challengeId: next.challengeId, code: wrong(next.code) }, '127.0.0.2')).toThrow(UnprocessableEntityException);
  expect(sms.verify({ phone: PHONE, challengeId: next.challengeId, code: next.code }, '127.0.0.2').status).toBe('TEST_VERIFIED');
  expect(() => sms.verify(body, '127.0.0.1')).toThrow(UnprocessableEntityException);
});

it('没有已发 challenge 的实例、失效后或时钟回拨均不能恢复旧凭据', () => {
  const { sms, body, at } = harness();
  const other = new IsolatedSmsService(() => START);
  expect(() => other.verify(body, '127.0.0.1')).toThrow(UnprocessableEntityException);
  at(5 * MINUTE); expect(() => sms.verify(body, '127.0.0.1')).toThrow(UnprocessableEntityException);
  at(0); expect(() => sms.verify(body, '127.0.0.1')).toThrow(UnprocessableEntityException);
});

it('缺失可信来源或容量不足关闭失败，不消费挑战', () => {
  const { sms, body } = harness();
  expect(() => sms.verify(body, '')).toThrow(ServiceUnavailableException);
  for (let i = 0; i < 511; i++) expect(() => sms.verify({}, `source-${i}`)).toThrow(BadRequestException);
  expect(() => sms.verify(body, 'new-source')).toThrow(ServiceUnavailableException);
  expect(sms.verify(body, '127.0.0.1').status).toBe('TEST_VERIFIED');
});

type App = Awaited<ReturnType<typeof createApiApplication>>;
async function withApp(run: (app: App, logs: RequestSummary[]) => Promise<void>) {
  const logs: RequestSummary[] = [];
  const app = await createApiApplication(AppModule.configure({ channel: 'isolated-test', environment: 'test' }), summary => logs.push(summary));
  try { await run(app, logs); } finally { await app.close(); }
}
async function issue(app: App) {
  const response = await app.inject({ method: 'POST', url: '/api/v1/auth/sms/request', payload: { phone: PHONE } });
  expect(response.statusCode).toBe(202);
  const delivery = app.get(IsolatedSmsService).readTestDelivery(PHONE)!;
  return { phone: PHONE, challengeId: delivery.challengeId, code: delivery.code };
}
function verify(app: App, payload: unknown, remoteAddress = '127.0.0.1', headers = {}) {
  return app.inject({ method: 'POST', url: '/api/v1/auth/sms/verify', payload: payload as object, remoteAddress, headers });
}

it('实际 HTTP 控制器仅返回测试成功外壳与私有缓存头，不返回身份凭据', async () => withApp(async (app, logs) => {
  const body = await issue(app);
  const response = await verify(app, body);
  expect(response.statusCode).toBe(200);
  expect(response.json().data).toEqual({ channel: 'ISOLATED_TEST', status: 'TEST_VERIFIED' });
  expect(response.json().requestId).toBe(response.headers['x-request-id']);
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(response.body).not.toContain(PHONE);
  expect(app.get(IsolatedSmsService).readTestDelivery(PHONE)).toBeUndefined();
  const replay = await verify(app, body);
  expect(replay.statusCode).toBe(422);
  expect(replay.json().code).toBe('VALIDATION_FAILED');
  for (const log of logs) {
    expect(Object.keys(log).sort()).toEqual(['elapsedMs', 'method', 'requestId', 'route', 'statusCode']);
    expect(Object.values(log)).not.toContain(body.code);
  }
  expect(JSON.stringify(logs)).not.toContain(PHONE);
}));

it('两个同时提交的正确 HTTP 校验只有一个能消费', async () => withApp(async app => {
  const body = await issue(app);
  const responses = await Promise.all([verify(app, body), verify(app, body)]);
  expect(responses.map(response => response.statusCode).sort()).toEqual([200, 422]);
}));

it('HTTP 第 5 次错误与失效后正确值、未知 ID 均返回相同 422 文案', async () => withApp(async app => {
  const body = await issue(app);
  const responses = [];
  for (let i = 0; i < 5; i++) responses.push(await verify(app, { ...body, code: wrong(body.code) }, `127.0.0.${i + 2}`));
  responses.push(await verify(app, body));
  responses.push(await verify(app, { ...body, challengeId: UNKNOWN_ID }));
  for (const response of responses) {
    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ code: 'VALIDATION_FAILED', message: '请求未通过校验', requestId: response.headers['x-request-id'] });
  }
  expect(app.get(IsolatedSmsService).readTestDelivery(PHONE)).toBeUndefined();
}));

it('HTTP 来源限流忽略转发头，不消费验证码且不返回剩余错误次数', async () => withApp(async app => {
  const body = await issue(app);
  for (let i = 0; i < 9; i++) expect((await verify(app, {}, '127.0.0.1', { 'x-forwarded-for': `192.0.2.${i}` })).statusCode).toBe(400);
  const limited = await verify(app, body, '127.0.0.1', { 'x-forwarded-for': '192.0.2.99' });
  expect(limited.statusCode).toBe(429);
  expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  expect(Object.keys(limited.json()).sort()).toEqual(['code', 'message', 'requestId']);
  expect((await verify(app, body, '127.0.0.2')).statusCode).toBe(200);
}));

it('校验缺少字段、损坏 JSON 和未知额外字段均为统一 400', async () => withApp(async app => {
  const body = await issue(app);
  expect((await verify(app, { phone: PHONE })).statusCode).toBe(400);
  expect((await verify(app, { ...body, createSession: true })).statusCode).toBe(400);
  const broken = await app.inject({ method: 'POST', url: '/api/v1/auth/sms/verify', headers: { 'content-type': 'application/json' }, payload: '{"code":' });
  expect(broken.statusCode).toBe(400);
  expect(broken.json().code).toBe('INVALID_ARGUMENT');
  expect((await verify(app, body)).statusCode).toBe(200);
}));

it('默认模块的校验路径仍为 404，不提供发件箱或登录态路径', async () => {
  const disabled = await createApiApplication();
  try { expect((await verify(disabled, { phone: PHONE, challengeId: UNKNOWN_ID, code: '000000' })).statusCode).toBe(404); }
  finally { await disabled.close(); }
  await withApp(async app => {
    for (const url of ['/api/v1/auth/sms/outbox', '/api/v1/auth/login', '/api/v1/auth/session']) {
      expect((await app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(404);
    }
  });
});
