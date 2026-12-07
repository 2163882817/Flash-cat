import {describe, expect, it} from 'vitest';
import {
  decodeAdminUserPage,
  decodeAdminUserSummary,
  decodeApplyUserSanctionInput,
  decodeLiftUserSanctionInput,
} from '../src/index.ts';

const id = '11111111-1111-4111-8111-111111111111';
const sanctionId = '22222222-2222-4222-8222-222222222222';
const timestamp = '2026-12-07T12:00:00.000Z';

describe('admin user management contracts', () => {
  it('validates apply and lift sanction inputs', () => {
    expect(decodeApplyUserSanctionInput({kind: 'MUTE', permanent: false, durationHours: 24, reason: '刷屏禁言'})).toEqual({
      kind: 'MUTE',
      permanent: false,
      durationHours: 24,
      reason: '刷屏禁言',
    });
    expect(decodeApplyUserSanctionInput({kind: 'ACCOUNT_RESTRICT', permanent: true, reason: '严重违规'})).toEqual({
      kind: 'ACCOUNT_RESTRICT',
      permanent: true,
      durationHours: null,
      reason: '严重违规',
    });
    expect(() => decodeApplyUserSanctionInput({kind: 'MUTE', permanent: false, durationHours: 0, reason: '无效'})).toThrow();
    expect(() => decodeApplyUserSanctionInput({kind: 'MUTE', permanent: true, durationHours: 24, reason: '冲突'})).toThrow();
    expect(decodeLiftUserSanctionInput({reason: '复核无误解除'})).toEqual({reason: '复核无误解除'});
  });

  it('validates masked email user summary and pagination', () => {
    const user = decodeAdminUserSummary({
      id,
      nickname: '测试玩家',
      status: 'ACTIVE',
      maskedEmail: 'te***@example.com',
      createdAt: timestamp,
      sanctions: [
        {
          id: sanctionId,
          kind: 'MUTE',
          permanent: false,
          active: true,
          expiresAt: timestamp,
          reason: '刷屏禁言',
          createdAt: timestamp,
          liftedAt: null,
          liftReason: null,
        },
      ],
    });
    expect(decodeAdminUserPage({items: [user], hasMore: false, nextCursor: null}).items[0]?.maskedEmail).toBe('te***@example.com');
  });
});
