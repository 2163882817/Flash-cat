import { decodeApiError, decodeApiSuccess, decodeRequestId } from '@lumi/contracts';
import type { ApiErrorEnvelope } from '@lumi/contracts';

export type ApiErrorKind = 'configuration' | 'http' | 'network' | 'timeout' | 'aborted' | 'invalid-response';

export class ApiClientError extends Error {
  readonly name = 'ApiClientError';
  readonly kind: ApiErrorKind;
  readonly code: string;
  readonly status: number | null;
  readonly requestId: string | null;
  readonly details: unknown;
  constructor(
    kind: ApiErrorKind,
    code: string,
    message: string,
    status: number | null = null,
    requestId: string | null = null,
    details: unknown = undefined,
  ) {
    super(message);
    this.kind = kind;
    this.code = code;
    this.status = status;
    this.requestId = requestId;
    this.details = details;
  }
}

export interface ApiResponse<T> {
  data: T;
  requestId: string | null;
  status: number;
}

export interface ApiRequest<T> {
  // Business schemas are deliberately supplied by the caller; a generic cast
  // cannot verify that a server actually returned the expected business data.
  decode: (data: unknown) => T;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  headers?: HeadersInit;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ApiClient {
  readonly mode: 'api';
  request<T>(path: string, options: ApiRequest<T>): Promise<ApiResponse<T>>;
}

export interface ApiClientOptions {
  // Explicit origin and API prefix, e.g. http://127.0.0.1:3000/api/v1.
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  credentials?: RequestCredentials;
}

const traceId = (value: unknown): string | null => {
  try { return decodeRequestId(value); } catch { return null; }
};
const configuration = () => new ApiClientError('configuration', 'INVALID_REQUEST', 'API 请求配置无效');
const invalidResponse = (response: Response, requestId: string | null) => new ApiClientError('invalid-response', 'INVALID_RESPONSE', '服务器响应格式不符合约定', response.status, requestId);
const jsonType = (response: Response) => /^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '');
const httpMessages: Record<number, string> = {
  400: '请求参数有误', 401: '请先登录后重试', 403: '你没有执行此操作的权限',
  404: '内容不存在或当前不可访问', 409: '内容已变化，请刷新后重试',
  422: '提交内容未通过校验', 429: '操作过于频繁，请稍后重试', 503: '服务暂时不可用，请稍后重试',
};

function checkTimeout(timeout: number): void {
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 2_147_483_647) throw configuration();
}

export function createApiClient(config: ApiClientOptions): ApiClient {
  let base: URL;
  try { base = new URL(config.baseUrl); } catch { throw configuration(); }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw configuration();
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/`;
  const defaultTimeout = config.timeoutMs ?? 10_000;
  checkTimeout(defaultTimeout);
  const transport = config.fetch ?? globalThis.fetch?.bind(globalThis);
  if (!transport) throw configuration();

  return {
    mode: 'api',
    async request<T>(path: string, options: ApiRequest<T>): Promise<ApiResponse<T>> {
      const timeout = options.timeoutMs ?? defaultTimeout;
      checkTimeout(timeout);
      let url: URL;
      let headers: Headers;
      let body: string | undefined;
      const method = options.method ?? 'GET';
      try {
        // Keep all requests under the configured API origin and prefix.
        if (!path.startsWith('/') || path.startsWith('//') || /[\\?#\u0000-\u001f]/.test(path)) throw configuration();
        for (const segment of path.slice(1).split('/')) {
          const decoded = decodeURIComponent(segment);
          if (decoded === '.' || decoded === '..' || /[\\/?#\u0000-\u001f]/.test(decoded)) throw configuration();
        }
        url = new URL(path.slice(1), base);
        if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw configuration();
        for (const [key, value] of Object.entries(options.query ?? {})) {
          if (value !== null && value !== undefined) url.searchParams.set(key, String(value));
        }
        headers = new Headers(options.headers);
        headers.set('Accept', 'application/json');
        if (options.body !== undefined) {
          if (method === 'GET') throw configuration();
          body = JSON.stringify(options.body);
          if (body === undefined) throw configuration();
          headers.set('Content-Type', 'application/json');
        }
      } catch { throw configuration(); }
      if (options.signal?.aborted) throw new ApiClientError('aborted', 'ABORTED', '请求已取消');

      const controller = new AbortController();
      let abortKind: 'aborted' | 'timeout' = 'aborted';
      let rejectAbort: (error: ApiClientError) => void = () => {};
      const abortPromise = new Promise<never>((_, reject) => { rejectAbort = reject; });
      const abortError = () => new ApiClientError(abortKind, abortKind === 'timeout' ? 'TIMEOUT' : 'ABORTED', abortKind === 'timeout' ? '请求超时，请稍后重试' : '请求已取消');
      const onAbort = () => rejectAbort(abortError());
      const onCallerAbort = () => controller.abort();
      controller.signal.addEventListener('abort', onAbort, { once: true });
      options.signal?.addEventListener('abort', onCallerAbort, { once: true });
      const timer = setTimeout(() => { abortKind = 'timeout'; controller.abort(); }, timeout);

      try {
        const task = async (): Promise<ApiResponse<T>> => {
          const response = await transport(url, {
            method, headers, body, signal: controller.signal,
            credentials: config.credentials ?? 'same-origin',
            cache: 'no-store', redirect: 'error',
          });
          if (controller.signal.aborted) throw abortError();
          const headerRequestId = traceId(response.headers.get('x-request-id'));
          if (!response.ok) {
            let errorBody: unknown;
            if (jsonType(response)) {
              try { errorBody = await response.json(); } catch { /* Keep HTTP failure even with an invalid error body. */ }
            }
            let error: ApiErrorEnvelope | undefined;
            try { error = decodeApiError(errorBody); } catch { /* Malformed error envelopes retain their HTTP classification. */ }
            // Do not turn arbitrary HTML, server stack traces, or transport
            // exception messages into product-facing error text.
            throw new ApiClientError('http', error?.code ?? 'HTTP_ERROR', httpMessages[response.status] ?? '服务器请求失败，请稍后重试', response.status, error?.requestId ?? headerRequestId, error?.details);
          }
          let data: unknown;
          let requestId = headerRequestId;
          if (response.status !== 204) {
            if (!jsonType(response)) throw invalidResponse(response, requestId);
            let envelope: unknown;
            try { envelope = await response.json(); } catch { throw invalidResponse(response, requestId); }
            try {
              const decoded = decodeApiSuccess(envelope, value => value);
              data = decoded.data;
              requestId = decoded.requestId;
            } catch { throw invalidResponse(response, requestId); }
          }
          let decoded: T;
          if (controller.signal.aborted) throw abortError();
          try { decoded = options.decode(data); } catch { throw invalidResponse(response, requestId); }
          return { data: decoded, requestId, status: response.status };
        };
        return await Promise.race([task(), abortPromise]);
      } catch (error) {
        if (error instanceof ApiClientError) throw error;
        throw new ApiClientError('network', 'NETWORK_ERROR', '网络请求失败，请稍后重试');
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onCallerAbort);
        controller.signal.removeEventListener('abort', onAbort);
      }
    },
  };
}

