import {describe, expect, it} from 'vitest';
import {
  decodeAdminLineupReportCase,
  decodeAdminLineupReportPage,
  decodeAdminWorkbench,
  decodeLineupReportDecision,
  decodeLineupReportInput,
  decodeLineupReportPage,
  decodeLineupReportReceipt,
} from '../src/index.ts';

const id = '11111111-1111-4111-8111-111111111111';
const lineupId = '22222222-2222-4222-8222-222222222222';
const revisionId = '33333333-3333-4333-8333-333333333333';
const timestamp = '2026-12-07T10:00:00.000Z';

describe('lineup report contracts', () => {
  it('validates lineup report input and rejects unknown keys', () => {
    const input = decodeLineupReportInput({
      lineupId,
      revisionId,
      reason: 'MISINFORMATION',
      details: '  数值说明有误  ',
      evidence: '附说明',
    });
    expect(input).toEqual({
      lineupId,
      revisionId,
      reason: 'MISINFORMATION',
      details: '数值说明有误',
      evidence: '附说明',
    });
    expect(() => decodeLineupReportInput({...input, extra: 1})).toThrow();
    expect(() => decodeLineupReportInput({...input, reason: 'UNKNOWN'})).toThrow();
  });

  it('validates lineup report receipts and pages', () => {
    const receipt = decodeLineupReportReceipt({
      id,
      lineupId,
      revisionId,
      revision: 2,
      reason: 'SPAM',
      details: '刷屏内容',
      evidence: '',
      status: 'PROCESSING',
      result: '正在核实中',
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    expect(receipt.revision).toBe(2);
    const page = decodeLineupReportPage({items: [receipt], hasMore: false, nextCursor: null});
    expect(page.items).toHaveLength(1);
    expect(() => decodeLineupReportReceipt({...receipt, revision: 0})).toThrow();
  });

  it('validates admin lineup report decisions, cases, and workbench queue', () => {
    const decision = decodeLineupReportDecision({
      expectedVersion: 2,
      status: 'ACTIONED',
      result: '确认违规，已停止公开目标阵容修订。',
    });
    expect(decision.status).toBe('ACTIONED');
    expect(() => decodeLineupReportDecision({expectedVersion: 1, status: 'SUBMITTED', result: '无效'})).toThrow();

    const item = decodeAdminLineupReportCase({
      id,
      lineupId,
      revisionId,
      revision: 1,
      version: 2,
      status: 'PROCESSING',
      result: '核查中',
      createdAt: timestamp,
      updatedAt: timestamp,
      title: '测试公开阵容',
      gameplayId: 'synthetic-mode',
      gameVersion: '1.0',
      hidden: false,
      count: 2,
      submissions: [{reason: 'SPAM', details: '说明', evidence: '证据'}],
      history: [{fromState: 'SUBMITTED', toState: 'PROCESSING', result: '核查中', createdAt: timestamp}],
    });
    expect(decodeAdminLineupReportPage({items: [item], hasMore: false, nextCursor: null}).items[0]?.title).toBe('测试公开阵容');
    expect(decodeAdminWorkbench({capturedAt: timestamp, counts: {lineupReports: 3}}).counts.lineupReports).toBe(3);
  });
});
