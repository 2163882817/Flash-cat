import { expect, it, vi } from 'vitest';
import { createApiClient } from '@lumi/api-client';
import { decodeCursorPage, decodeObjectId, decodeUtcTimestamp } from '@lumi/contracts';

const baseUrl = 'https://community.example/api/v1';
const id = '123e4567-e89b-42d3-a456-426614174000';
const itemDecoder = (value: unknown) => {
  if (!value || typeof value !== 'object' || !('id' in value) || !('publishedAt' in value)) throw new Error('Invalid post');
  return { id: decodeObjectId(value.id), publishedAt: decodeUtcTimestamp(value.publishedAt) };
};
const page = (item: unknown) => ({ items: [item], nextCursor: null, hasMore: false });

it('请求层复用共享外壳与业务分页解码器，返回真实 UUID 和 UTC 字段', async () => {
  const data = page({ id, publishedAt: '2026-10-28T02:00:00.123456Z' });
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data, requestId: 'contract-page-1' }));
  expect(await createApiClient({ baseUrl, fetch }).request('/posts', { decode: value => decodeCursorPage(value, itemDecoder) })).toEqual({ data, requestId: 'contract-page-1', status: 200 });
});

it.each([
  { id: 'first-partner', publishedAt: '2026-10-28T02:00:00Z' },
  { id, publishedAt: '2026-02-30T02:00:00Z' },
])('业务 ID 或时间不合契约时，请求层报告响应错误且不回退本地数据', async item => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data: page(item), requestId: 'contract-invalid-1' }));
  await expect(createApiClient({ baseUrl, fetch }).request('/posts', { decode: value => decodeCursorPage(value, itemDecoder) })).rejects.toMatchObject({ kind: 'invalid-response', code: 'INVALID_RESPONSE', requestId: 'contract-invalid-1' });
  expect(fetch).toHaveBeenCalledOnce();
});

it('不合契约的错误外壳仍保留 HTTP 分类，仅使用合法追踪头', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ code: 'NOT_FOUND', message: '', requestId: 'bad request id', details: 'not validated' }, { status: 404, headers: { 'X-Request-Id': 'header-404' } }));
  await expect(createApiClient({ baseUrl, fetch }).request('/posts', { decode: value => value })).rejects.toMatchObject({ kind: 'http', code: 'HTTP_ERROR', status: 404, requestId: 'header-404', details: undefined });
});
