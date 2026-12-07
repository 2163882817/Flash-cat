import {describe, expect, it} from 'vitest';
import {
  decodeAdminProfileReportCase,
  decodeAdminProfileReportPage,
  decodeAdminWorkbench,
  decodeProfileReportDecision,
  decodeProfileReportInput,
  decodeProfileReportPage,
  decodeProfileReportReceipt,
} from '../src/index.ts';

const id = '11111111-1111-4111-8111-111111111111';
const targetUserId = '22222222-2222-4222-8222-222222222222';
const publicationId = '33333333-3333-4333-8333-333333333333';
const timestamp = '2026-12-07T12:00:00.000Z';

describe('profile report contracts', () => {
  it('validates profile report input and rejects unknown fields', () => {
    const input = decodeProfileReportInput({
      targetUserId,
      reason: 'FRAUD',
      details: '  冒充官方交易  ',
      evidence: '附文字说明',
    });
    expect(input).toEqual({
      targetUserId,
      reason: 'FRAUD',
      details: '冒充官方交易',
      evidence: '附文字说明',
    });
    expect(() => decodeProfileReportInput({...input, extra: 1})).toThrow();
    expect(() => decodeProfileReportInput({...input, reason: 'INVALID'})).toThrow();
  });

  it('validates profile report receipts and admin cases', () => {
    const receipt = decodeProfileReportReceipt({
      id,
      targetUserId,
      reason: 'FRAUD',
      details: '冒充官方交易',
      evidence: '',
      status: 'SUBMITTED',
      result: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    expect(decodeProfileReportPage({items: [receipt], hasMore: false, nextCursor: null}).items).toHaveLength(1);

    const decision = decodeProfileReportDecision({
      expectedVersion: 1,
      status: 'ACTIONED',
      result: '确认违规，已下线目标公开主页快照。',
    });
    expect(decision.status).toBe('ACTIONED');

    const item = decodeAdminProfileReportCase({
      id,
      targetUserId,
      publicationId,
      version: 2,
      status: 'ACTIONED',
      result: '确认违规，已下线目标公开主页快照。',
      createdAt: timestamp,
      updatedAt: timestamp,
      nickname: '违规昵称',
      bio: '违规简介',
      hidden: true,
      count: 1,
      submissions: [{reason: 'FRAUD', details: '冒充官方交易', evidence: ''}],
      history: [{fromState: 'SUBMITTED', toState: 'ACTIONED', result: '确认违规，已下线目标公开主页快照。', createdAt: timestamp}],
    });
    expect(decodeAdminProfileReportPage({items: [item], hasMore: false, nextCursor: null}).items[0]?.hidden).toBe(true);
    expect(decodeAdminWorkbench({capturedAt: timestamp, counts: {profileReports: 4}}).counts.profileReports).toBe(4);
  });
});
