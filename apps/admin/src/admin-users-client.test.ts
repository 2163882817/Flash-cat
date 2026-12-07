import {afterEach, describe, expect, it, vi} from 'vitest';

const userId = '11111111-1111-4111-8111-111111111111';
const sanctionId = '22222222-2222-4222-8222-222222222222';
const timestamp = '2026-12-07T12:00:00.000Z';
const user = {
  id: userId,
  nickname: '测试玩家',
  status: 'ACTIVE',
  maskedEmail: 'te***@example.com',
  createdAt: timestamp,
  sanctions: [],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('admin user management client', () => {
  it('reads users, applies sanction, and lifts sanction', async () => {
    const applied = {
      ...user,
      sanctions: [{
        id: sanctionId,
        kind: 'MUTE',
        permanent: false,
        active: true,
        expiresAt: timestamp,
        reason: '刷屏禁言',
        createdAt: timestamp,
        liftedAt: null,
        liftReason: null,
      }],
    };
    const lifted = {
      ...user,
      sanctions: [{
        ...applied.sanctions[0],
        active: false,
        liftedAt: timestamp,
        liftReason: '提前解除',
      }],
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({data: {items: [user], hasMore: false, nextCursor: null}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: {enabled: true, csrfToken: 'admin-csrf'}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: applied})))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: lifted})));
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./admin-client');
    expect((await client.readAdminUsers('ops_admin', {q: '测试'})).items[0]?.maskedEmail).toBe('te***@example.com');
    expect((await client.applyUserSanction(userId, {kind: 'MUTE', permanent: false, durationHours: 24, reason: '刷屏禁言'}, 'ops_admin')).sanctions[0]?.active).toBe(true);
    expect((await client.liftUserSanction(userId, sanctionId, {reason: '提前解除'}, 'ops_admin')).sanctions[0]?.active).toBe(false);
  });
});
