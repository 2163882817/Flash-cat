import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, createApiClient } from '@lumi/api-client';

const baseUrl = 'https://community.example/api/v1';
const identity = (value: unknown) => value;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const success = () => json({ data: { id: 'post-1', status: 'PENDING_REVIEW' }, requestId: 'request-1' }, 202);

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('API 请求与演示数据的独立边界', () => {
  it('保留 202 和待审业务数据，安全编码查询，默认禁用缓存和重定向', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(success());
    const client = createApiClient({ baseUrl, fetch });
    const result = await client.request('/posts', { decode: identity, query: { q: '噜咪 & 家园', page: 2, enabled: false, absent: null } });
    expect(client.mode).toBe('api');
    expect(result).toEqual({ data: { id: 'post-1', status: 'PENDING_REVIEW' }, requestId: 'request-1', status: 202 });
    const [url, init] = fetch.mock.calls[0];
    const parsed = new URL(String(url));
    expect(parsed.origin + parsed.pathname).toBe(`${baseUrl}/posts`);
    expect(parsed.searchParams.get('q')).toBe('噜咪 & 家园');
    expect(parsed.searchParams.get('enabled')).toBe('false');
    expect(parsed.searchParams.has('absent')).toBe(false);
    expect(init).toMatchObject({ method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    expect(new Headers(init?.headers).get('Accept')).toBe('application/json');
  });

  it('按 JSON 发送写入，透传同一幂等键和修订头', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(success());
    const client = createApiClient({ baseUrl: `${baseUrl}/`, fetch });
    await client.request('/posts/post-1', { method: 'PATCH', body: { title: '新标题' }, headers: { 'Idempotency-Key': 'same-key', 'If-Match': '3' }, decode: identity });
    const [, init] = fetch.mock.calls[0];
    expect(init?.body).toBe(JSON.stringify({ title: '新标题' }));
    expect(new Headers(init?.headers).get('Idempotency-Key')).toBe('same-key');
    expect(new Headers(init?.headers).get('If-Match')).toBe('3');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
  });

  it('业务解码器验证成功响应，缺失业务字段会拒绝', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({ data: { wrong: true }, requestId: 'schema-check' }));
    const client = createApiClient({ baseUrl, fetch });
    await expect(client.request('/posts/post-1', { decode: value => {
      if (!value || typeof value !== 'object' || !('id' in value)) throw new Error('private validator details');
      return value;
    } })).rejects.toMatchObject({ kind: 'invalid-response', code: 'INVALID_RESPONSE', requestId: 'schema-check', status: 200 });
  });

  it('204 空响应仍交给业务解码器，保留响应头请求编号', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 204, headers: { 'X-Request-Id': 'delete-1' } }));
    const decode = vi.fn((value: unknown) => { expect(value).toBeUndefined(); return undefined; });
    expect(await createApiClient({ baseUrl, fetch }).request('/posts/post-1', { method: 'DELETE', decode })).toEqual({ data: undefined, requestId: 'delete-1', status: 204 });
    expect(decode).toHaveBeenCalledOnce();
  });

  it.each([400, 401, 403, 404, 409, 422, 429, 503])('HTTP %i 保留业务错误码与请求编号，不伪造成功或自动重试', async status => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({ code: `SERVICE_${status}`, message: 'SQL secret stack must not become UI text', details: { field: 'title' }, requestId: 'failed-1' }, status));
    const request = createApiClient({ baseUrl, fetch }).request('/posts', { method: 'POST', body: {}, decode: identity });
    await expect(request).rejects.toMatchObject({ kind: 'http', code: `SERVICE_${status}`, status, requestId: 'failed-1', details: { field: 'title' } });
    await expect(request).rejects.not.toMatchObject({ message: expect.stringContaining('SQL secret') });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('HTML 错误页保留 HTTP 分类，不把响应原文放入提示', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('<html>server stack trace</html>', { status: 502, headers: { 'Content-Type': 'text/html', 'X-Request-Id': 'gateway-1' } }));
    await expect(createApiClient({ baseUrl, fetch }).request('/posts', { decode: identity })).rejects.toMatchObject({ kind: 'http', status: 502, code: 'HTTP_ERROR', requestId: 'gateway-1', message: '服务器请求失败，请稍后重试' });
  });

  it.each([
    new Response('<html>not JSON</html>'),
    new Response('{broken', { headers: { 'Content-Type': 'application/json' } }),
    json({ data: {}, requestId: '' }),
    json({ requestId: 'no-data' }),
  ])('拒绝协议不完整的成功响应', async response => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
    await expect(createApiClient({ baseUrl, fetch }).request('/posts', { decode: identity })).rejects.toMatchObject({ kind: 'invalid-response', code: 'INVALID_RESPONSE' });
  });

  it('网络异常只返回安全错误，不回退演示数据或重试写请求', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError('https://user:secret@private.invalid internal error'));
    const request = createApiClient({ baseUrl, fetch }).request('/posts', { method: 'POST', body: {}, decode: identity });
    await expect(request).rejects.toMatchObject({ kind: 'network', code: 'NETWORK_ERROR', message: '网络请求失败，请稍后重试' });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('超时覆盖完整响应读取，即使传输实现忽略取消也按时返回', async () => {
    vi.useFakeTimers();
    const response = new Response(new ReadableStream<Uint8Array>({ start() {} }), { headers: { 'Content-Type': 'application/json' } });
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
    const request = createApiClient({ baseUrl, fetch, timeoutMs: 25 }).request('/posts', { decode: identity });
    const rejection = expect(request).rejects.toMatchObject({ kind: 'timeout', code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(25);
    await rejection;
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('调用者取消可中止请求，传输使用独立 signal', async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise<Response>(() => {}));
    const request = createApiClient({ baseUrl, fetch }).request('/posts', { signal: caller.signal, decode: identity });
    const rejection = expect(request).rejects.toMatchObject({ kind: 'aborted', code: 'ABORTED' });
    caller.abort();
    await rejection;
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('取消后不再把迟到响应传给业务解码器', async () => {
    let complete!: (response: Response) => void;
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise<Response>(resolve => { complete = resolve; }));
    const caller = new AbortController();
    const decode = vi.fn(identity);
    const request = createApiClient({ baseUrl, fetch }).request('/posts', { signal: caller.signal, decode });
    const rejection = expect(request).rejects.toMatchObject({ kind: 'aborted' });
    caller.abort();
    await rejection;
    complete(success());
    await Promise.resolve();
    await Promise.resolve();
    expect(decode).not.toHaveBeenCalled();
  });

  it('提前取消不发送请求；完成后移除监听器并清理定时器', async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(success());
    const client = createApiClient({ baseUrl, fetch });
    await client.request('/posts', { signal: caller.signal, decode: identity });
    const transportSignal = fetch.mock.calls[0][1]?.signal;
    caller.abort();
    expect(transportSignal?.aborted).toBe(false);
    await expect(client.request('/posts', { signal: caller.signal, decode: identity })).rejects.toMatchObject({ kind: 'aborted' });
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['https://other.example/posts', '//other.example/posts', '/../auth', '/%2e%2e/auth', '/posts?raw=query', '/posts#fragment', '/posts\\other', '/posts/%2fsecret'])('拒绝越界或混杂查询的路径 %s', async path => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    await expect(createApiClient({ baseUrl, fetch }).request(path, { decode: identity })).rejects.toBeInstanceOf(ApiClientError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('拒绝非法地址、时限与 GET 正文，失败配置不会触发请求', async () => {
    expect(() => createApiClient({ baseUrl: 'invalid' })).toThrow(ApiClientError);
    expect(() => createApiClient({ baseUrl: 'https://user:secret@example.com/api/v1' })).toThrow(ApiClientError);
    expect(() => createApiClient({ baseUrl, timeoutMs: Infinity })).toThrow(ApiClientError);
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createApiClient({ baseUrl, fetch });
    await expect(client.request('/posts', { timeoutMs: 0, decode: identity })).rejects.toMatchObject({ kind: 'configuration' });
    await expect(client.request('/posts', { body: {}, decode: identity })).rejects.toMatchObject({ kind: 'configuration' });
    const body: { self?: unknown } = {}; body.self = body;
    await expect(client.request('/posts', { method: 'POST', body, decode: identity })).rejects.toMatchObject({ kind: 'configuration' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
