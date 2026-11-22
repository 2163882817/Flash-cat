import { describe, expect, it } from 'vitest';
import {
  CONTENT_ACTIONS, CONTENT_STATUSES, VERSION_APPLICABILITIES,
  ContentTransitionError, ContractValidationError, canTransitionContent,
  changeVersionApplicability, decodeContentAction, decodeContentState,
  decodeContentStatus, decodeVersionApplicability, transitionContentState,
} from '@lumi/contracts';
import type { ContentAction, ContentState, ContentStatus } from '@lumi/contracts';

const state = (status: ContentStatus): ContentState => ({ status, versionApplicability: 'NEEDS_REVIEW' });

describe('发布生命周期与版本适用性分离', () => {
  it('所有发布状态均可与三种适用性独立组合，未知字段不进入状态对象', () => {
    for (const status of CONTENT_STATUSES) for (const versionApplicability of VERSION_APPLICABILITIES) {
      expect(decodeContentState({ status, versionApplicability, internalNote: 'private' })).toEqual({ status, versionApplicability });
    }
  });

  it('拒绝混用两类枚举、中文标签、未知状态和缺失字段', () => {
    for (const value of ['VERIFIED', 'NEEDS_REVIEW', 'HISTORICAL', '已发布', 'published', 'toString', null]) {
      expect(() => decodeContentStatus(value)).toThrow(ContractValidationError);
    }
    for (const value of ['PUBLISHED', 'HIDDEN', 'DELETED', '已核实', '', undefined]) {
      expect(() => decodeVersionApplicability(value)).toThrow(ContractValidationError);
    }
    expect(() => decodeContentState({ status: 'PUBLISHED' })).toThrow(ContractValidationError);
    expect(() => decodeContentState({ status: 'VERIFIED', versionApplicability: 'PUBLISHED' })).toThrow(ContractValidationError);
  });

  it('版本适用性只能显式更改，不改变内容是否隐藏或删除', () => {
    for (const status of CONTENT_STATUSES) {
      const before = state(status);
      const after = changeVersionApplicability(before, 'VERIFIED');
      expect(after).toEqual({ status, versionApplicability: 'VERIFIED' });
      expect(before).toEqual({ status, versionApplicability: 'NEEDS_REVIEW' });
      expect(after).not.toBe(before);
    }
    expect(changeVersionApplicability({ status: 'PUBLISHED', versionApplicability: 'VERIFIED' }, 'HISTORICAL').status).toBe('PUBLISHED');
  });
});

describe('规格中的显式内容流转', () => {
  const cases: [ContentStatus, ContentAction, ContentStatus][] = [
    ['DRAFT', 'SUBMIT', 'PENDING_REVIEW'],
    ['PENDING_REVIEW', 'APPROVE', 'PUBLISHED'],
    ['PENDING_REVIEW', 'REJECT', 'REJECTED'],
    ['REJECTED', 'REVISE', 'DRAFT'],
    ['PUBLISHED', 'HIDE', 'HIDDEN'],
    ['HIDDEN', 'RESTORE', 'PUBLISHED'],
    ['PUBLISHED', 'WITHDRAW', 'DELETED'],
    ['HIDDEN', 'DELETE', 'DELETED'],
  ];

  it.each(cases)('%s 执行 %s 到 %s，保留独立适用性并且不修改原对象', (from, action, to) => {
    const before = Object.freeze(state(from));
    const next = transitionContentState(before, action);
    expect(canTransitionContent(before, action)).toBe(true);
    expect(next).toEqual({ status: to, versionApplicability: 'NEEDS_REVIEW' });
    expect(before.status).toBe(from);
    expect(Object.isFrozen(next)).toBe(true);
  });

  it('逐个检查非允许组合；错误不会修改当前状态或变成成功', () => {
    for (const status of CONTENT_STATUSES) for (const action of CONTENT_ACTIONS) {
      const before = state(status);
      const allowed = cases.some(([from, validAction]) => from === status && validAction === action);
      if (allowed) continue;
      expect(canTransitionContent(before, action)).toBe(false);
      expect(() => transitionContentState(before, action)).toThrow(ContentTransitionError);
      expect(before).toEqual(state(status));
    }
  });

  it('驳回后必须先回草稿再提交，不能直接批准或重新提交', () => {
    const rejected = transitionContentState(transitionContentState(state('DRAFT'), 'SUBMIT'), 'REJECT');
    expect(() => transitionContentState(rejected, 'APPROVE')).toThrow(ContentTransitionError);
    expect(() => transitionContentState(rejected, 'SUBMIT')).toThrow(ContentTransitionError);
    expect(transitionContentState(transitionContentState(rejected, 'REVISE'), 'SUBMIT').status).toBe('PENDING_REVIEW');
  });

  it('隐藏只能显式复核恢复，已删除状态没有恢复或重新提交路径', () => {
    const hidden = transitionContentState(state('PUBLISHED'), 'HIDE');
    expect(canTransitionContent(hidden, 'APPROVE')).toBe(false);
    expect(transitionContentState(hidden, 'RESTORE').status).toBe('PUBLISHED');
    const deleted = transitionContentState(hidden, 'DELETE');
    for (const action of CONTENT_ACTIONS) expect(canTransitionContent(deleted, action)).toBe(false);
  });

  it('超时不对应任何放行操作，已发布内容也不能直接回到待审', () => {
    expect(() => decodeContentAction('REVIEW_TIMEOUT')).toThrow(ContractValidationError);
    expect(canTransitionContent(state('PENDING_REVIEW'), 'REVIEW_TIMEOUT')).toBe(false);
    expect(canTransitionContent(state('PUBLISHED'), 'SUBMIT')).toBe(false);
    expect(canTransitionContent(state('DRAFT'), 'APPROVE')).toBe(false);
    expect(canTransitionContent({ status: 'VERIFIED', versionApplicability: 'PUBLISHED' }, 'HIDE')).toBe(false);
  });

  it('重复批准属于状态冲突；幂等重放留给服务端事务层处理', () => {
    const published = transitionContentState(state('PENDING_REVIEW'), 'APPROVE');
    try { transitionContentState(published, 'APPROVE'); }
    catch (error) {
      expect(error).toMatchObject({ code: 'CONTENT_STATE_CONFLICT', status: 'PUBLISHED', action: 'APPROVE' });
      return;
    }
    throw new Error('Expected a repeated approval to conflict');
  });
});
