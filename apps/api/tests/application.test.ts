import 'reflect-metadata';
import { Body, Controller, Delete, Get, HttpCode, HttpException, Module, Param, Post } from '@nestjs/common';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { decodeApiError, decodeApiSuccess, decodeRequestId } from '@lumi/contracts';
import { createApiClient } from '@lumi/api-client';
import { AppModule } from '../src/app.module.js';
import { createApiApplication } from '../src/application.js';
import type { RequestSummary } from '../src/application.js';
import { readApiConfig } from '../src/config.js';

@Controller('probe')
class ProbeController {
  @Get('failure')
  failure() { throw new Error('SYNTHETIC_SECRET_STACK phone token sql'); }
  @Get('status/:status')
  status(@Param('status') status: string) { throw new HttpException({ message: 'SYNTHETIC_SUPPLIER_SECRET', details: 'private' }, Number(status)); }
  @Post('echo')
  @HttpCode(202)
  echo(@Body() body: unknown) { return { received: body, status: 'PENDING_REVIEW' }; }
  @Delete('nothing')
  @HttpCode(204)
  nothing() { return undefined; }
}
@Module({ imports: [AppModule], controllers: [ProbeController] })
class TestModule {}

let app: Awaited<ReturnType<typeof createApiApplication>>;
const logs: RequestSummary[] = [];
beforeAll(async () => { app = await createApiApplication(TestModule, log => logs.push(log)); }, 20000);
afterAll(async () => { await app?.close(); });

it('真实 Nest/Fastify 路由返回共享成功外壳，只声明进程存活', async () => {
  const response = await app.inject({ method: 'GET', url: '/api/v1/health/live' });
  expect(response.statusCode).toBe(200);
  const result = decodeApiSuccess(response.json(), value => value);
  expect(result.data).toEqual({ status: 'ok', check: 'process' });
  expect(response.headers['x-request-id']).toBe(result.requestId);
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  expect(response.headers['x-powered-by']).toBeUndefined();
});

it('追踪编号由服务器生成，不接受传入的编号或凭据作为追踪值', async () => {
  const responses = await Promise.all([1, 2].map(() => app.inject({ method: 'GET', url: '/api/v1/health/live', headers: { 'x-request-id': 'SYNTHETIC_CLIENT_SECRET' } })));
  for (const response of responses) {
    expect(decodeRequestId(response.json().requestId)).not.toBe('SYNTHETIC_CLIENT_SECRET');
    expect(response.body).not.toContain('SYNTHETIC_CLIENT_SECRET');
  }
  expect(responses[0].json().requestId).not.toBe(responses[1].json().requestId);
});

it.each(['/health/live', '/api/v1/health/ready', '/api/v1/me/profile', '/api/v1/no-route?token=SYNTHETIC_QUERY_SECRET'])('未实现路径 %s 返回统一 404，不回显路径或内部数据', async url => {
  const response = await app.inject({ method: 'GET', url });
  expect(response.statusCode).toBe(404);
  expect(decodeApiError(response.json()).code).toBe('NOT_FOUND');
  expect(response.body).not.toContain('SYNTHETIC');
  expect(response.body).not.toContain(url);
});

it('生产模块没有假登录、短信或探针异常路由', async () => {
  const production = await createApiApplication();
  try {
    for (const url of ['/api/v1/auth/sms/request', '/api/v1/auth/login', '/api/v1/probe/failure']) {
      expect((await production.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(404);
    }
  } finally { await production.close(); }
});

it('未知内部错误返回 500，不返回堆栈、错误原文或供应商字段', async () => {
  const response = await app.inject({ method: 'GET', url: '/api/v1/probe/failure' });
  expect(response.statusCode).toBe(500);
  expect(decodeApiError(response.json()).code).toBe('INTERNAL_ERROR');
  expect(Object.keys(response.json()).sort()).toEqual(['code', 'message', 'requestId']);
  expect(response.body).not.toContain('SYNTHETIC');
  expect(response.body).not.toContain('stack');
});

it.each([[401, 'UNAUTHENTICATED'], [403, 'FORBIDDEN'], [409, 'REVISION_CONFLICT'], [422, 'VALIDATION_FAILED'], [429, 'RATE_LIMITED'], [503, 'DEPENDENCY_UNAVAILABLE']] as const)('HTTP %s 保持失败语义，使用本地错误提示', async (status, code) => {
  const response = await app.inject({ method: 'GET', url: `/api/v1/probe/status/${status}` });
  expect(response.statusCode).toBe(status);
  expect(decodeApiError(response.json()).code).toBe(code);
  expect(response.body).not.toContain('SYNTHETIC');
});

it('损坏 JSON 经相同响应边界返回 400 和追踪编号', async () => {
  const response = await app.inject({ method: 'POST', url: '/api/v1/probe/echo', headers: { 'content-type': 'application/json' }, payload: '{"SYNTHETIC_BODY_SECRET":' });
  expect(response.statusCode).toBe(400);
  expect(decodeApiError(response.json()).code).toBe('INVALID_ARGUMENT');
  expect(response.headers['x-request-id']).toBe(response.json().requestId);
  expect(response.body).not.toContain('SYNTHETIC');
});

it('超大正文和不支持的格式不绕过统一错误外壳', async () => {
  const large = await app.inject({ method: 'POST', url: '/api/v1/probe/echo', payload: { text: 'x'.repeat(17000) } });
  expect(large.statusCode).toBe(413);
  expect(decodeApiError(large.json()).code).toBe('PAYLOAD_TOO_LARGE');
  const unsupported = await app.inject({ method: 'POST', url: '/api/v1/probe/echo', headers: { 'content-type': 'application/octet-stream' }, payload: 'SYNTHETIC_BODY_SECRET' });
  expect(unsupported.statusCode).toBe(415);
  expect(decodeApiError(unsupported.json()).code).toBe('UNSUPPORTED_MEDIA_TYPE');
  expect(unsupported.body).not.toContain('SYNTHETIC');
});

it('202 不转成已发布，204 空响应保留追踪头', async () => {
  const accepted = await app.inject({ method: 'POST', url: '/api/v1/probe/echo', payload: { text: 'test' } });
  expect(accepted.statusCode).toBe(202);
  expect(accepted.json().data.status).toBe('PENDING_REVIEW');
  const empty = await app.inject({ method: 'DELETE', url: '/api/v1/probe/nothing' });
  expect(empty.statusCode).toBe(204);
  expect(empty.body).toBe('');
  expect(decodeRequestId(empty.headers['x-request-id'])).toBeTruthy();
});

it('不默认开放跨源凭据，不读取 Cookie 或认证头创建登录态', async () => {
  const response = await app.inject({ method: 'OPTIONS', url: '/api/v1/health/live', headers: { origin: 'https://example.com', 'access-control-request-method': 'GET', cookie: 'session=SYNTHETIC_COOKIE_SECRET', authorization: 'Bearer SYNTHETIC_TOKEN_SECRET' } });
  expect(response.headers['access-control-allow-origin']).toBeUndefined();
  expect(response.headers['access-control-allow-credentials']).toBeUndefined();
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(response.body).not.toContain('SYNTHETIC');
});

it('请求摘要只含追踪号、方法、路由模板、状态与耗时，排除私人请求信息', async () => {
  const response = await app.inject({ method: 'POST', url: '/api/v1/probe/echo?token=SYNTHETIC_QUERY_SECRET', headers: { authorization: 'Bearer SYNTHETIC_TOKEN_SECRET', cookie: 'session=SYNTHETIC_COOKIE_SECRET' }, payload: { text: 'SYNTHETIC_BODY_SECRET' } });
  const summary = logs.find(log => log.requestId === response.json().requestId)!;
  expect(summary).toBeDefined();
  expect(Object.keys(summary).sort()).toEqual(['elapsedMs', 'method', 'requestId', 'route', 'statusCode']);
  expect(summary.route).toBe('/api/v1/probe/echo');
  expect(summary.statusCode).toBe(202);
  expect(summary.elapsedMs).toBeGreaterThanOrEqual(0);
  expect(JSON.stringify(logs)).not.toContain('SYNTHETIC');
});

it('日志接收器失败不改写已完成的响应', async () => {
  const reporter = vi.fn(() => { throw new Error('SYNTHETIC_LOG_FAILURE'); });
  const isolated = await createApiApplication(undefined, reporter);
  try { expect((await isolated.inject({ method: 'GET', url: '/api/v1/health/live' })).statusCode).toBe(200); expect(reporter).toHaveBeenCalledOnce(); } finally { await isolated.close(); }
});

it('现有 API 客户端可以解析实际服务外壳与错误，不回退演示数据', async () => {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await app.inject({ method: init?.method as 'GET' ?? 'GET', url: new URL(String(input)).pathname });
    return new Response(response.body, { status: response.statusCode, headers: { 'content-type': 'application/json', 'x-request-id': String(response.headers['x-request-id']) } });
  };
  const api = createApiClient({ baseUrl: 'http://127.0.0.1:4000/api/v1', fetch });
  expect((await api.request('/health/live', { decode: value => value })).data).toEqual({ status: 'ok', check: 'process' });
  await expect(api.request('/missing', { decode: value => value })).rejects.toMatchObject({ kind: 'http', status: 404, code: 'NOT_FOUND' });
});

it('端口严格校验，默认回环，不回显无效环境值', () => {
  expect(readApiConfig({})).toEqual({ host: '127.0.0.1', port: 4000 });
  expect(readApiConfig({ API_PORT: '65535' }).port).toBe(65535);
  for (const API_PORT of ['', '0', '65536', '-1', '4000\n', ' 4000', '4e3', 'SYNTHETIC_CONFIG_SECRET']) {
    expect(() => readApiConfig({ API_PORT })).toThrow('API_PORT 配置无效');
  }
});
