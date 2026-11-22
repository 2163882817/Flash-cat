import { expect, it, vi } from 'vitest';
import { createApiClient } from '@lumi/api-client';
import { decodeContentState } from '@lumi/contracts';

const baseUrl = 'https://community.example/api/v1';

it('请求层接受两类状态独立的正式响应，不把历史内容转换成已删除', async () => {
  const data = { status: 'PUBLISHED', versionApplicability: 'HISTORICAL' };
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data, requestId: 'content-state-1' }));
  expect((await createApiClient({ baseUrl, fetch }).request('/posts/example', { decode: decodeContentState })).data).toEqual(data);
});

it.each([
  { status: 'VERIFIED', versionApplicability: 'PUBLISHED' },
  { status: 'PUBLISHED' },
  { status: 'PENDING_REVIEW', versionApplicability: 'UNKNOWN' },
])('请求层拒绝混用、缺失或未知状态，不用默认值补成合规状态', async data => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data, requestId: 'content-state-invalid' }));
  await expect(createApiClient({ baseUrl, fetch }).request('/posts/example', { decode: decodeContentState })).rejects.toMatchObject({ kind: 'invalid-response', code: 'INVALID_RESPONSE', requestId: 'content-state-invalid' });
  expect(fetch).toHaveBeenCalledOnce();
});
