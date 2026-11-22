import { expect, it, vi } from 'vitest';
import { createApiClient } from '@lumi/api-client';
import { decodePrivateProfile, decodePublicProfile, toPublicProfile } from '@lumi/contracts';

const baseUrl = 'https://community.example/api/v1';
const id = '123e4567-e89b-42d3-a456-426614174000';
const publishedProfile = { nickname: '营地玩家', bio: '已审核简介' };

it('公开资料先在发送端投影，再经请求层解码，不含待审资料或私有 UID', async () => {
  const data = toPublicProfile({ userId: id, publishedProfile, pendingProfile: { nickname: '待审昵称' }, gameProfile: { visibility: 'PUBLIC', uid: 'synthetic-private-uid' }, phone: 'synthetic-phone' });
  const wire = JSON.stringify({ data, requestId: 'public-profile-1' });
  expect(wire).not.toContain('synthetic-');
  expect(wire).not.toContain('待审昵称');
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(wire, { headers: { 'Content-Type': 'application/json' } }));
  expect(await createApiClient({ baseUrl, fetch }).request('/users/' + id, { decode: decodePublicProfile })).toEqual({ data, requestId: 'public-profile-1', status: 200 });
});

it('接收端白名单丢弃额外字段；服务端仍须在序列化前投影', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data: { userId: id, ...publishedProfile, device: 'synthetic-device', gameProfile: { visibility: 'PRIVATE', uid: 'synthetic-private-uid' } }, requestId: 'public-profile-2' }));
  const result = await createApiClient({ baseUrl, fetch }).request('/users/' + id, { decode: decodePublicProfile });
  expect(result.data).not.toHaveProperty('device');
  expect(result.data.gameProfile).toBeNull();
});

it('本人读取契约保留私有 UID，继续使用 no-store 请求配置', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data: { userId: id, publishedProfile, gameProfile: { uid: '000123' }, adminRole: 'ADMIN' }, requestId: 'private-profile-1' }));
  const result = await createApiClient({ baseUrl, fetch }).request('/me/profile', { decode: decodePrivateProfile });
  expect(result.data.gameProfile).toMatchObject({ uid: '000123', visibility: 'PRIVATE', uidVisibility: 'PRIVATE' });
  expect(result.data).not.toHaveProperty('adminRole');
  expect(fetch.mock.calls[0][1]?.cache).toBe('no-store');
});

it('不合规公开资料返回 INVALID_RESPONSE 并保留请求编号，不回退演示资料', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data: { userId: id, nickname: 'x' }, requestId: 'invalid-profile-1' }));
  await expect(createApiClient({ baseUrl, fetch }).request('/users/' + id, { decode: decodePublicProfile })).rejects.toMatchObject({ kind: 'invalid-response', code: 'INVALID_RESPONSE', requestId: 'invalid-profile-1' });
  expect(fetch).toHaveBeenCalledOnce();
});
