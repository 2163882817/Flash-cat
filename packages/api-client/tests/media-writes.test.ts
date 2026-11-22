import { expect, it, vi } from 'vitest';
import { createApiClient } from '@lumi/api-client';
import {
  decodeIdempotencyKey, decodeMediaUploadIntent, decodeMediaObject, formatIfMatch,
} from '@lumi/contracts';

const baseUrl = 'https://community.example/api/v1';
const id = '123e4567-e89b-42d3-a456-426614174000';
const intent = {
  mediaId: id,
  purpose: 'POST_IMAGE',
  objectKey: 'quarantine/2026/10/ab12.png',
  uploadUrl: 'https://storage.example.com/bucket/quarantine/ab12.png?sig=abc',
  contentType: 'image/png',
  maxSizeBytes: 10 * 1024 * 1024,
  expiresAt: '2026-10-28T10:20:00Z',
};

it('创建请求透传契约校验后的幂等键，不自动重试', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data: { ok: true }, requestId: 'create-1' }));
  const key = decodeIdempotencyKey('0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10');
  await createApiClient({ baseUrl, fetch }).request('/posts', { method: 'POST', body: { title: 'x' }, decode: value => value, headers: { 'Idempotency-Key': key } });
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Idempotency-Key')).toBe(key);
  expect(fetch).toHaveBeenCalledOnce();
});

it('If-Match 按强 ETag 构造，修订与幂等两类 409 冲突码原样透出', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'REVISION_CONFLICT', message: '内容已变化', requestId: 'rev-409-1' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ code: 'IDEMPOTENCY_BODY_CONFLICT', message: '同键请求体不一致', requestId: 'idem-409-1' }, { status: 409 }));
  const client = createApiClient({ baseUrl, fetch });
  expect(formatIfMatch(7)).toBe('"7"');
  await expect(client.request('/posts/9a1b2c3d-0000-4000-8000-000000000001', {
    method: 'PATCH', body: { title: 'x' }, decode: value => value, headers: { 'If-Match': formatIfMatch(7) },
  })).rejects.toMatchObject({ kind: 'http', code: 'REVISION_CONFLICT', status: 409, requestId: 'rev-409-1' });
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get('If-Match')).toBe('"7"');
  await expect(client.request('/posts', {
    method: 'POST', body: { title: 'x' }, decode: value => value, headers: { 'Idempotency-Key': 'k'.repeat(16) },
  })).rejects.toMatchObject({ kind: 'http', code: 'IDEMPOTENCY_BODY_CONFLICT', status: 409, requestId: 'idem-409-1' });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('上传授权与媒体对象经成功外壳解码，输出冻结且不包含存储路径', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ data: intent, requestId: 'intent-1' }))
    .mockResolvedValueOnce(Response.json({ data: { mediaId: id, ownerId: id, purpose: 'POST_IMAGE', status: 'READY', contentType: 'image/png', sizeBytes: 2048, width: 800, height: 600 }, requestId: 'media-1' }));
  const client = createApiClient({ baseUrl, fetch });
  const granted = await client.request('/media/upload-intents', { method: 'POST', body: { purpose: 'POST_IMAGE' }, decode: decodeMediaUploadIntent });
  expect(granted.status).toBe(200);
  expect(granted.data.objectKey).toBe('quarantine/2026/10/ab12.png');
  expect(Object.isFrozen(granted.data)).toBe(true);
  const media = await client.request('/media/' + id, { decode: decodeMediaObject });
  expect(media.data).toMatchObject({ status: 'READY', width: 800, height: 600 });
  expect(Object.keys(media.data)).not.toContain('quarantinePath');
});

it('不合规上传授权返回 INVALID_RESPONSE 并保留请求编号，不回退演示数据', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data: { ...intent, uploadUrl: 'http://storage.example.com/x' }, requestId: 'intent-2' }));
  await expect(createApiClient({ baseUrl, fetch }).request('/media/upload-intents', { method: 'POST', decode: decodeMediaUploadIntent }))
    .rejects.toMatchObject({ kind: 'invalid-response', code: 'INVALID_RESPONSE', requestId: 'intent-2' });
  expect(fetch).toHaveBeenCalledOnce();
});
