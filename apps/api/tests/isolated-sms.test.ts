import 'reflect-metadata';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { AppModule } from './fixtures/legacy-sms/app.module.js';
import { createApiApplication } from '../src/application.js';
import type { RequestSummary } from '../src/application.js';
import { IdentityModule } from './fixtures/legacy-sms/identity.module.js';
import { readSmsChannelConfig } from './fixtures/legacy-sms/sms-config.js';
import { IsolatedSmsService, SMS_TEST_FIXTURES, SmsRateLimitException } from './fixtures/legacy-sms/isolated-sms.js';

const PHONE = SMS_TEST_FIXTURES[0];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse('2026-10-29T00:00:00Z');
function harness() {
  let time = START;
  return { sms: new IsolatedSmsService(() => time), at(value: number) { time = START + value; } };
}
function rate(action: () => unknown, seconds: number) {
  try { action(); throw new Error('Expected rate rejection'); }
  catch (error) { expect(error).toBeInstanceOf(SmsRateLimitException); expect((error as SmsRateLimitException).retryAfterSeconds).toBe(seconds); }
}

it('默认关闭，开发/测试环境必须显式启用', () => {
  expect(readSmsChannelConfig({})).toEqual({ channel: 'disabled' });
  expect(readSmsChannelConfig({ NODE_ENV: 'production' })).toEqual({ channel: 'disabled' });
  for (const NODE_ENV of ['development', 'test']) {
    expect(readSmsChannelConfig({ NODE_ENV, LUMI_SMS_CHANNEL: 'isolated-test' })).toEqual({ channel: 'isolated-test', environment: NODE_ENV });
  }
});

it.each([undefined, '', 'production', 'staging', 'TEST'])('环境 %s 不能启用测试通道且错误不回显配置', NODE_ENV => {
  expect(() => readSmsChannelConfig({ NODE_ENV, LUMI_SMS_CHANNEL: 'isolated-test' })).toThrow('短信测试通道配置无效');
});

it('未知通道不回退；直接构造模块同样拒绝错误环境', () => {
  expect(() => readSmsChannelConfig({ NODE_ENV: 'development', LUMI_SMS_CHANNEL: 'SYNTHETIC_SUPPLIER_SECRET' })).toThrow('短信测试通道配置无效');
  expect(() => IdentityModule.configure({ channel: 'isolated-test', environment: 'production' } as never)).toThrow('短信测试通道配置无效');
});

it.each([undefined, null, [], {}, { phone: PHONE, code: '123456' }, { phone: PHONE, ip: '127.0.0.2' }, { phone: 19900000001 }, { phone: '+8619900000001' }, { phone: `${PHONE}\n` }, { phone: ` ${PHONE}` }, { phone: '13812345678' }])('拒绝非固定测试输入 %#，不生成发件箱记录', body => {
  const { sms } = harness();
  expect(() => sms.request(body, '127.0.0.1')).toThrow(BadRequestException);
  expect(sms.readTestDelivery(PHONE)).toBeUndefined();
});

it('生成独立随机 challenge/六位验证码，响应不包含号码或验证码，5 分钟到期', () => {
  const { sms, at } = harness();
  const response = sms.request({ phone: PHONE }, '127.0.0.1');
  const delivery = sms.readTestDelivery(PHONE)!;
  expect(response).toEqual({ channel: 'ISOLATED_TEST', status: 'TEST_QUEUED', challengeId: delivery.challengeId, expiresAt: '2026-10-29T00:05:00.000Z', resendAfterSeconds: 60 });
  expect(delivery.code).toMatch(/^[0-9]{6}$/);
  expect(delivery.fixturePhone).toBe(PHONE);
  expect(response.challengeId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(Object.keys(response).sort()).toEqual(['challengeId', 'channel', 'expiresAt', 'resendAfterSeconds', 'status']);
  expect(Object.isFrozen(response)).toBe(true);
  expect(Object.isFrozen(delivery)).toBe(true);
  at(5 * MINUTE - 1); expect(sms.readTestDelivery(PHONE)).toEqual(delivery);
  at(5 * MINUTE); expect(sms.readTestDelivery(PHONE)).toBeUndefined();
});

it('同号码跨 IP 仍有 60 秒间隔，精确到边界可重发，旧投递被替换', () => {
  const { sms, at } = harness();
  const first = sms.request({ phone: PHONE }, '127.0.0.1');
  rate(() => sms.request({ phone: PHONE }, '127.0.0.2'), 60);
  at(MINUTE - 1); rate(() => sms.request({ phone: PHONE }, '127.0.0.3'), 1);
  expect(sms.readTestDelivery(PHONE)!.challengeId).toBe(first.challengeId);
  at(MINUTE);
  const second = sms.request({ phone: PHONE }, '127.0.0.2');
  expect(second.challengeId).not.toBe(first.challengeId);
  expect(sms.readTestDelivery(PHONE)!.challengeId).toBe(second.challengeId);
});

it('同号码滑动小时最多 5 次，过期验证码不重置发送额度', () => {
  const { sms, at } = harness();
  for (let i = 0; i < 5; i++) { at(i * MINUTE); sms.request({ phone: PHONE }, `127.0.0.${i + 1}`); }
  at(5 * MINUTE); rate(() => sms.request({ phone: PHONE }, '127.0.0.9'), 3300);
  at(HOUR - 1); rate(() => sms.request({ phone: PHONE }, '127.0.0.9'), 1);
  at(HOUR); expect(sms.request({ phone: PHONE }, '127.0.0.9').status).toBe('TEST_QUEUED');
});

it('同号码滑动 24 小时最多 10 次，跨小时不能清除日额度', () => {
  const { sms, at } = harness();
  for (let i = 0; i < 10; i++) { at(Math.floor(i / 5) * HOUR + (i % 5) * MINUTE); sms.request({ phone: PHONE }, `127.0.0.${i + 1}`); }
  at(2 * HOUR); rate(() => sms.request({ phone: PHONE }, '127.0.0.20'), 22 * 3600);
  at(DAY - 1); rate(() => sms.request({ phone: PHONE }, '127.0.0.20'), 1);
  at(DAY); expect(sms.request({ phone: PHONE }, '127.0.0.20').status).toBe('TEST_QUEUED');
});

it('无效请求也消耗来源分钟额度，不能通过换号码绕过，拒绝不生成投递', () => {
  const { sms, at } = harness();
  for (let i = 0; i < 10; i++) expect(() => sms.request({}, '127.0.0.1')).toThrow(BadRequestException);
  rate(() => sms.request({ phone: PHONE }, '127.0.0.1'), 60);
  expect(sms.readTestDelivery(PHONE)).toBeUndefined();
  expect(sms.request({ phone: PHONE }, '127.0.0.2').status).toBe('TEST_QUEUED');
  at(MINUTE); expect(sms.request({ phone: SMS_TEST_FIXTURES[1] }, '127.0.0.1').status).toBe('TEST_QUEUED');
});

it('来源滑动小时额度为 20 次，不能通过跨分钟绕过', () => {
  const { sms, at } = harness();
  for (let i = 0; i < 20; i++) { at(Math.floor(i / 5) * MINUTE); expect(() => sms.request({}, '127.0.0.1')).toThrow(BadRequestException); }
  at(4 * MINUTE); rate(() => sms.request({}, '127.0.0.1'), 3360);
  at(HOUR); expect(() => sms.request({}, '127.0.0.1')).toThrow(BadRequestException);
});

it('来源滑动日额度为 40 次，不能通过跨小时绕过', () => {
  const { sms, at } = harness();
  for (let i = 0; i < 40; i++) { at(Math.floor(i / 10) * HOUR); expect(() => sms.request({}, '127.0.0.1')).toThrow(BadRequestException); }
  at(4 * HOUR); rate(() => sms.request({}, '127.0.0.1'), 20 * 3600);
  at(DAY); expect(() => sms.request({}, '127.0.0.1')).toThrow(BadRequestException);
});

it('回拨时钟不能解除间隔，测试通道实例间没有验证码或额度共享', () => {
  const { sms, at } = harness();
  sms.request({ phone: PHONE }, '127.0.0.1');
  at(-MINUTE); rate(() => sms.request({ phone: PHONE }, '127.0.0.1'), 60);
  const other = harness().sms;
  expect(other.readTestDelivery(PHONE)).toBeUndefined();
  expect(other.request({ phone: PHONE }, '127.0.0.1').status).toBe('TEST_QUEUED');
});

it('来源状态有硬容量上限，容量耗尽关闭失败，过期后释放', () => {
  const { sms, at } = harness();
  for (let i = 0; i < 512; i++) expect(() => sms.request({}, `source-${i}`)).toThrow(BadRequestException);
  expect(() => sms.request({ phone: PHONE }, 'new-source')).toThrow(ServiceUnavailableException);
  expect(sms.readTestDelivery(PHONE)).toBeUndefined();
  at(DAY); expect(sms.request({ phone: PHONE }, 'new-source').status).toBe('TEST_QUEUED');
});

it('无效时钟或缺少可信来源时关闭失败，不生成验证码', () => {
  for (const value of [NaN, Infinity, -1, Number.MAX_SAFE_INTEGER]) {
    expect(() => new IsolatedSmsService(() => value).request({ phone: PHONE }, '127.0.0.1')).toThrow(ServiceUnavailableException);
  }
  expect(() => harness().sms.request({ phone: PHONE }, '')).toThrow(ServiceUnavailableException);
});

let app: Awaited<ReturnType<typeof createApiApplication>>;
const logs: RequestSummary[] = [];
beforeAll(async () => { app = await createApiApplication(AppModule.configure(readSmsChannelConfig({ NODE_ENV: 'test', LUMI_SMS_CHANNEL: 'isolated-test' })), summary => logs.push(summary)); });
afterAll(async () => { await app?.close(); });

it('显式启用的 HTTP 路由返回 202 与追踪外壳，重发返回 429/Retry-After', async () => {
  const response = await app.inject({ method: 'POST', url: '/api/v1/auth/sms/request', payload: { phone: PHONE } });
  expect(response.statusCode).toBe(202);
  expect(response.json().data).toMatchObject({ channel: 'ISOLATED_TEST', status: 'TEST_QUEUED', resendAfterSeconds: 60 });
  expect(response.headers['x-request-id']).toBe(response.json().requestId);
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(Object.keys(response.json().data).sort()).toEqual(['challengeId', 'channel', 'expiresAt', 'resendAfterSeconds', 'status']);
  expect(response.body).not.toContain(PHONE);
  const limited = await app.inject({ method: 'POST', url: '/api/v1/auth/sms/request', payload: { phone: PHONE } });
  expect(limited.statusCode).toBe(429);
  expect(limited.json().code).toBe('RATE_LIMITED');
  expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  expect(Number(limited.headers['retry-after'])).toBeLessThanOrEqual(60);
  expect(limited.body).not.toContain(PHONE);
});

it('启用通道仍拒绝真实号码/额外字段，不返回注册状态或输入', async () => {
  const responses = [];
  for (const payload of [{ phone: '13812345678' }, { phone: SMS_TEST_FIXTURES[1], code: 'SYNTHETIC_CODE_SECRET' }]) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/auth/sms/request', remoteAddress: '127.0.0.2', payload });
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe('INVALID_ARGUMENT');
    expect(response.body).not.toContain('13812345678');
    expect(response.body).not.toContain('SYNTHETIC');
    responses.push(response.json());
  }
  expect(Object.keys(responses[0]).sort()).toEqual(Object.keys(responses[1]).sort());
});

it('伪造 X-Forwarded-For 不改变 socket 来源额度，日志没有号码/验证码', async () => {
  for (let i = 0; i < 10; i++) {
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/sms/request', remoteAddress: '127.0.0.3', headers: { 'x-forwarded-for': `192.0.2.${i + 1}` }, payload: {} })).statusCode).toBe(400);
  }
  const limited = await app.inject({ method: 'POST', url: '/api/v1/auth/sms/request', remoteAddress: '127.0.0.3', headers: { 'x-forwarded-for': '192.0.2.99' }, payload: { phone: SMS_TEST_FIXTURES[1] } });
  expect(limited.statusCode).toBe(429);
  const delivery = app.get(IsolatedSmsService).readTestDelivery(PHONE)!;
  const json = JSON.stringify(logs);
  expect(json).not.toContain(PHONE);
  for (const log of logs) {
    expect(Object.keys(log).sort()).toEqual(['elapsedMs', 'method', 'requestId', 'route', 'statusCode']);
    expect(Object.values(log)).not.toContain(delivery.code);
  }
  expect(json).not.toContain('SYNTHETIC');
  expect(json).not.toContain('127.0.0.3');
});

it('未提供 HTTP 发件箱/验证码查询或会话接口，默认应用仍为 404', async () => {
  for (const url of ['/api/v1/auth/sms/outbox', '/api/v1/auth/sms/code', '/api/v1/auth/login']) {
    expect((await app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
  }
  const disabled = await createApiApplication();
  try { expect((await disabled.inject({ method: 'POST', url: '/api/v1/auth/sms/request', payload: { phone: PHONE } })).statusCode).toBe(404); }
  finally { await disabled.close(); }
});
