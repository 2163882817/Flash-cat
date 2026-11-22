import { describe, expect, it } from 'vitest';
import {
  ContractValidationError, decodeObjectId, decodeUtcTimestamp, decodeRequestId,
  decodePageCursor, decodePageRequest, decodeCursorPage, decodeApiSuccess, decodeApiError,
} from '@lumi/contracts';

const id = '123e4567-e89b-42d3-a456-426614174000';
const identity = (value: unknown) => value;

describe('真实 API 的 ID 与 UTC 时间契约', () => {
  it('UUIDv4 规范化为小写，不把演示 ID、手机号或其他 UUID 版本当作业务主键', () => {
    expect(decodeObjectId(id.toUpperCase())).toBe(id);
    for (const value of ['me', 'first-partner', '13800138000', 123, '', '00000000-0000-0000-0000-000000000000', id.replace('-42d3-', '-12d3-'), id.replace('-a456-', '-7456-')]) {
      expect(() => decodeObjectId(value)).toThrow(ContractValidationError);
    }
  });

  it('保留 UTC 秒、毫秒与数据库微秒精度，不做本地时区转换', () => {
    for (const value of ['2026-10-28T02:00:00Z', '2026-10-28T02:00:00.123Z', '2026-10-28T02:00:00.123456Z', '2000-02-29T23:59:59Z']) {
      expect(decodeUtcTimestamp(value)).toBe(value);
    }
  });

  it('拒绝不存在的日期、非 UTC 表示及超出约定精度的时间', () => {
    for (const value of ['1900-02-29T00:00:00Z', '2025-02-29T00:00:00Z', '2026-04-31T00:00:00Z', '2026-13-01T00:00:00Z', '2026-10-28T24:00:00Z', '2026-10-28T00:00:60Z', '2026-10-28T00:00:00+08:00', '2026-10-28T00:00:00+00:00', '2026-10-28T00:00:00', '2026-10-28T00:00:00.1234567Z', '0000-01-01T00:00:00Z', null]) {
      expect(() => decodeUtcTimestamp(value)).toThrow(ContractValidationError);
    }
  });

  it('追踪编号独立于对象 ID，拒绝空白与控制字符', () => {
    expect(decodeRequestId('request-1:part.2')).toBe('request-1:part.2');
    for (const value of ['', ' request-1', 'request\n1', 'r'.repeat(129), null]) {
      expect(() => decodeRequestId(value)).toThrow(ContractValidationError);
    }
  });

  it('校验异常只标识字段，不把输入内容复制进错误提示', () => {
    try { decodeObjectId('private-input-13800138000'); }
    catch (error) {
      expect(error).toBeInstanceOf(ContractValidationError);
      expect(error).toMatchObject({ path: 'id', code: 'CONTRACT_VALIDATION_FAILED' });
      expect((error as Error).message).not.toContain('13800138000');
      return;
    }
    throw new Error('Expected an invalid object ID');
  });
});

describe('分页请求与游标分页结果', () => {
  it('请求默认 20 条，接受数字和 URL 查询中的完整数字文本，最大 50 条', () => {
    expect(decodePageRequest({})).toEqual({ limit: 20 });
    expect(decodePageRequest({ limit: 1 })).toEqual({ limit: 1 });
    expect(decodePageRequest({ limit: '50', cursor: 'opaque.token+/=' })).toEqual({ limit: 50, cursor: 'opaque.token+/=' });
  });

  it('拒绝超限、分数、截断解析和不明确的空值，不自动收紧为其他数值', () => {
    for (const limit of [0, -1, 51, 1.5, NaN, Infinity, '20abc', '', '01', null]) {
      expect(() => decodePageRequest({ limit })).toThrow(ContractValidationError);
    }
    expect(() => decodePageRequest(null)).toThrow(ContractValidationError);
  });

  it('游标只作为不透明字符串透传，拒绝空白、控制符及异常长度', () => {
    expect(decodePageCursor('next-page.signature')).toBe('next-page.signature');
    for (const cursor of ['', 'two words', 'line\nbreak', 'x'.repeat(2049), 2, null]) {
      expect(() => decodePageCursor(cursor)).toThrow(ContractValidationError);
    }
  });

  it('每个列表项都通过调用者解码，并投影为公开约定的分页字段', () => {
    const result = decodeCursorPage({ items: [id.toUpperCase()], nextCursor: 'next-1', hasMore: true, internalCount: 100 }, decodeObjectId);
    expect(result).toEqual({ items: [id], nextCursor: 'next-1', hasMore: true });
    expect(() => decodeCursorPage({ items: ['me'], nextCursor: null, hasMore: false }, decodeObjectId)).toThrow(ContractValidationError);
  });

  it('到底时明确返回 null；拒绝游标和 hasMore 冲突或缺失的结果', () => {
    expect(decodeCursorPage({ items: [], nextCursor: null, hasMore: false }, identity)).toEqual({ items: [], nextCursor: null, hasMore: false });
    for (const value of [{ items: [], hasMore: false }, { items: [], nextCursor: 'stale', hasMore: false }, { items: [], nextCursor: null, hasMore: true }, { items: [], nextCursor: null, hasMore: 'false' }]) {
      expect(() => decodeCursorPage(value, identity)).toThrow(ContractValidationError);
    }
  });

  it('支持仍在推进游标的空页，但拒绝一次超过 50 项', () => {
    expect(decodeCursorPage({ items: [], nextCursor: 'advance-1', hasMore: true }, identity).hasMore).toBe(true);
    expect(() => decodeCursorPage({ items: Array(51).fill(id), nextCursor: null, hasMore: false }, decodeObjectId)).toThrow(ContractValidationError);
  });
});

describe('通用成功与错误响应', () => {
  it('成功外壳要求 data 与追踪编号，不透传外壳上的未知字段', () => {
    expect(decodeApiSuccess({ data: id, requestId: 'r-1', stack: 'not-public' }, decodeObjectId)).toEqual({ data: id, requestId: 'r-1' });
    expect(() => decodeApiSuccess({ requestId: 'r-1' }, identity)).toThrow(ContractValidationError);
    expect(() => decodeApiSuccess({ data: {}, requestId: ' ' }, identity)).toThrow(ContractValidationError);
    expect(() => decodeApiSuccess({ data: 'me', requestId: 'r-1' }, decodeObjectId)).toThrow(ContractValidationError);
  });

  it('data 可按具体业务显式接受 null，不把 null 自动换成演示值', () => {
    expect(decodeApiSuccess({ data: null, requestId: 'r-null' }, identity).data).toBeNull();
  });

  it('分页三字段统一放入成功外壳的 data 内', () => {
    expect(decodeApiSuccess({ data: { items: [id], nextCursor: null, hasMore: false }, requestId: 'r-page' }, value => decodeCursorPage(value, decodeObjectId))).toEqual({ data: { items: [id], nextCursor: null, hasMore: false }, requestId: 'r-page' });
  });

  it('错误响应保留标准字段，可接受后续扩展业务错误码', () => {
    expect(decodeApiError({ code: 'REVISION_CONFLICT', message: '内容已变化', requestId: 'r-409', details: { revision: 3 }, stack: 'private' })).toEqual({ code: 'REVISION_CONFLICT', message: '内容已变化', requestId: 'r-409', details: { revision: 3 } });
    expect(decodeApiError({ code: 'MEDIA_NOT_READY', message: '图片处理中', requestId: 'r-media' })).toEqual({ code: 'MEDIA_NOT_READY', message: '图片处理中', requestId: 'r-media' });
  });

  it('拒绝缺失追踪编号、无说明或不合规错误码的服务端错误', () => {
    for (const value of [{ code: 'NOT_FOUND', message: '不可见' }, { code: 'NOT_FOUND', message: '', requestId: 'r-1' }, { code: 'not found', message: '不可见', requestId: 'r-1' }, []]) {
      expect(() => decodeApiError(value)).toThrow(ContractValidationError);
    }
  });
});
