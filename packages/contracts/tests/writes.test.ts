import { describe, expect, it } from 'vitest';
import {
  ContractValidationError, DOMAIN_ERROR_STATUS, IDEMPOTENCY_RESULT_TTL_MS, RevisionConflictError,
  WRITE_CONTRACT_VERSION, assertRevisionMatches, decodeIdempotencyKey, decodeIdempotencyOperation,
  decodeIdempotencyRecord, decodeIfMatch, decodeRequestBodyHash, decodeRevision, formatIfMatch,
  idempotencyReplay, isRevisionCurrent,
} from '@lumi/contracts';

const record = {
  key: '0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10',
  operation: 'POST:/posts',
  requestHash: 'a'.repeat(64),
  resultStatus: 202,
  createdAt: '2026-10-28T10:00:00Z',
  expiresAt: '2026-10-29T10:00:00Z',
};

describe('幂等键契约', () => {
  it('幂等键接受 16–128 个可见字符，拒绝空白、Unicode 与过短键', () => {
    expect(WRITE_CONTRACT_VERSION).toBe(1);
    expect(IDEMPOTENCY_RESULT_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(decodeIdempotencyKey('0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10')).toBe('0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10');
    expect(decodeIdempotencyKey('k'.repeat(16))).toBe('k'.repeat(16));
    expect(decodeIdempotencyKey('k'.repeat(128))).toBe('k'.repeat(128));
    for (const key of ['k'.repeat(15), 'k'.repeat(129), 'with space', '中文键名', '-leading', 'key\n', '', null, 42]) {
      expect(() => decodeIdempotencyKey(key)).toThrow(ContractValidationError);
    }
  });

  it('请求体哈希为 64 位小写十六进制', () => {
    expect(decodeRequestBodyHash('a'.repeat(64))).toBe('a'.repeat(64));
    expect(decodeRequestBodyHash('0123456789abcdef'.repeat(4))).toBe('0123456789abcdef'.repeat(4));
    for (const hash of ['A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 'z'.repeat(64), '', null, 7]) {
      expect(() => decodeRequestBodyHash(hash)).toThrow(ContractValidationError);
    }
  });

  it('操作标签接受方法与路径组合，拒绝空白和查询文本', () => {
    expect(decodeIdempotencyOperation('POST:/posts')).toBe('POST:/posts');
    expect(decodeIdempotencyOperation('POST:/recruitments/abc/applications/def/decision')).toContain('decision');
    for (const operation of ['POST /posts', 'POST:/posts?id=1', '', 'x'.repeat(129), ':/posts', null, 9]) {
      expect(() => decodeIdempotencyOperation(operation)).toThrow(ContractValidationError);
    }
  });

  it('幂等记录冻结，有效期必须晚于创建时间，结果状态限 2xx 与 4xx', () => {
    const result = decodeIdempotencyRecord(record);
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.resultStatus).toBe(202);
    for (const resultStatus of [199, 301, 500, 503, 404.5, '202', null]) {
      expect(() => decodeIdempotencyRecord({ ...record, resultStatus })).toThrow(ContractValidationError);
    }
    expect(() => decodeIdempotencyRecord({ ...record, expiresAt: '2026-10-28T10:00:00Z' })).toThrow(ContractValidationError);
    expect(() => decodeIdempotencyRecord({ ...record, expiresAt: '2026-10-27T10:00:00Z' })).toThrow(ContractValidationError);
    expect(() => decodeIdempotencyRecord({ ...record, createdAt: '2026-10-28 10:00:00' })).toThrow(ContractValidationError);
    expect(() => decodeIdempotencyRecord({ ...record, key: 'short' })).toThrow(ContractValidationError);
  });

  it('同键同体返回重放、同键异体返回冲突，冲突码映射 409', () => {
    expect(idempotencyReplay(record, 'a'.repeat(64))).toBe('REPLAY');
    expect(idempotencyReplay(record, 'b'.repeat(64))).toBe('BODY_CONFLICT');
    expect(DOMAIN_ERROR_STATUS.IDEMPOTENCY_BODY_CONFLICT).toBe(409);
    expect(() => idempotencyReplay({ ...record, requestHash: 'short' }, 'a'.repeat(64))).toThrow(ContractValidationError);
    expect(() => idempotencyReplay(record, 'nothex')).toThrow(ContractValidationError);
  });
});

describe('修订冲突契约', () => {
  it('修订号为正整数，接受数字与完整数字文本', () => {
    expect(decodeRevision(1)).toBe(1);
    expect(decodeRevision(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
    expect(decodeRevision('12')).toBe(12);
    for (const revision of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, '0', '01', '1.5', '', 'abc', null]) {
      expect(() => decodeRevision(revision)).toThrow(ContractValidationError);
    }
  });

  it('If-Match 仅接受强 ETag 数字格式', () => {
    expect(formatIfMatch(3)).toBe('"3"');
    expect(decodeIfMatch('"3"')).toBe(3);
    expect(decodeIfMatch(formatIfMatch(99))).toBe(99);
    for (const value of ['3', 'W/"3"', '*', '"0"', '"-1"', '"abc"', '"1.5"', '"3', '3"', '""', '"01"', '', null, 3]) {
      expect(() => decodeIfMatch(value)).toThrow(ContractValidationError);
    }
  });

  it('版本一致时通过，不一致时抛出保留两个版本号的冲突错误', () => {
    expect(isRevisionCurrent(7, 7)).toBe(true);
    expect(isRevisionCurrent('7', 7)).toBe(true);
    expect(isRevisionCurrent(7, 8)).toBe(false);
    expect(() => assertRevisionMatches(7, 7)).not.toThrow();
    let error: unknown;
    try { assertRevisionMatches(7, 8); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(RevisionConflictError);
    const conflict = error as RevisionConflictError;
    expect(conflict.code).toBe('REVISION_CONFLICT');
    expect(conflict.expected).toBe(7);
    expect(conflict.current).toBe(8);
    expect(() => assertRevisionMatches(Number.NaN, 1)).toThrow(ContractValidationError);
  });
});
