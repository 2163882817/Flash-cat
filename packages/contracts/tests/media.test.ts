import { describe, expect, it } from 'vitest';
import {
  ALLOWED_UPLOAD_MIME_TYPES, ContractValidationError, MAX_DECODED_PIXELS, MAX_UPLOAD_BYTES,
  MEDIA_CONTRACT_VERSION, MEDIA_PURPOSES, MEDIA_STATUSES, MediaTransitionError,
  UNREFERENCED_UPLOAD_TTL_MS, UPLOAD_INTENT_TTL_MS, canReferenceMedia, canTransitionMedia,
  decodeMediaObject, decodeMediaStatus, decodeMediaUploadIntent, transitionMediaStatus,
} from '@lumi/contracts';
import type { MediaAction, MediaStatus } from '@lumi/contracts';

const id = '123e4567-e89b-42d3-a456-426614174000';
const intent = {
  mediaId: id,
  purpose: 'POST_IMAGE',
  objectKey: 'quarantine/2026/10/ab12.png',
  uploadUrl: 'https://storage.example.com/bucket/quarantine/ab12.png?sig=abc&expires=600',
  contentType: 'image/png',
  maxSizeBytes: MAX_UPLOAD_BYTES,
  expiresAt: '2026-10-28T10:20:00Z',
};
const media = (status: unknown = 'READY', extra: Record<string, unknown> = {}) => ({
  mediaId: id, ownerId: id, purpose: 'POST_IMAGE', status,
  contentType: 'image/png', sizeBytes: 1024, width: 800, height: 600, ...extra,
});

describe('上传对象契约', () => {
  it('上传限制常量与允许类型按规格冻结', () => {
    expect(MEDIA_CONTRACT_VERSION).toBe(1);
    expect(MAX_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_DECODED_PIXELS).toBe(40_000_000);
    expect(UPLOAD_INTENT_TTL_MS).toBe(10 * 60 * 1000);
    expect(UNREFERENCED_UPLOAD_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect([...ALLOWED_UPLOAD_MIME_TYPES]).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    expect(Object.isFrozen(ALLOWED_UPLOAD_MIME_TYPES)).toBe(true);
    expect([...MEDIA_PURPOSES]).toEqual(['POST_IMAGE', 'COMMENT_IMAGE', 'AVATAR']);
    expect([...MEDIA_STATUSES]).toEqual(['PENDING_UPLOAD', 'PROCESSING', 'READY', 'REJECTED', 'FAILED']);
  });

  it('上传授权解码后冻结，保留签名查询串', () => {
    const result = decodeMediaUploadIntent(intent);
    expect(result.uploadUrl).toContain('?sig=abc&expires=600');
    expect(result.objectKey).toBe('quarantine/2026/10/ab12.png');
    expect(Object.isFrozen(result)).toBe(true);
    expect(decodeMediaUploadIntent({ ...intent, uploadUrl: 'https://storage.example.com/x?sig=%E7%A7%92' }).uploadUrl).toBe('https://storage.example.com/x?sig=%E7%A7%92');
  });

  it('上传地址必须为无凭据、无片段的 HTTPS 地址', () => {
    for (const uploadUrl of [
      'http://storage.example.com/x',
      'ftp://storage.example.com/x',
      'https://user:pass@storage.example.com/x',
      'https://storage.example.com/x#frag',
      'https://storage.example.com/x with space',
      'https://storage.example.com/\\x',
      'not a url',
      '',
      null,
      123,
    ]) {
      expect(() => decodeMediaUploadIntent({ ...intent, uploadUrl })).toThrow(ContractValidationError);
    }
  });

  it('对象键限定为隔离区相对路径，拒绝越界与遍历', () => {
    expect(decodeMediaUploadIntent({ ...intent, objectKey: 'a/b/c.jpg' }).objectKey).toBe('a/b/c.jpg');
    for (const objectKey of [
      '/absolute/key',
      'trailing/',
      '../escape',
      'a/./b',
      'a/../b',
      'double//slash',
      'back\\slash',
      'with space',
      '.',
      '',
      'x'.repeat(257),
      null,
      42,
    ]) {
      expect(() => decodeMediaUploadIntent({ ...intent, objectKey })).toThrow(ContractValidationError);
    }
  });

  it('大小与类型限制：10 MB 内整数、仅 JPEG/PNG/WebP，有效期必须为 UTC 时间', () => {
    for (const maxSizeBytes of [0, -1, 1.5, MAX_UPLOAD_BYTES + 1, Number.MAX_SAFE_INTEGER, '1048576', null]) {
      expect(() => decodeMediaUploadIntent({ ...intent, maxSizeBytes })).toThrow(ContractValidationError);
    }
    for (const contentType of ['image/svg+xml', 'image/gif', 'image/webp;quality=80', 'IMAGE/PNG', '', null]) {
      expect(() => decodeMediaUploadIntent({ ...intent, contentType })).toThrow(ContractValidationError);
    }
    for (const expiresAt of ['2026-10-28 10:20:00', '2026-10-28T10:20:00+08:00', '2026-13-01T00:00:00Z', null]) {
      expect(() => decodeMediaUploadIntent({ ...intent, expiresAt })).toThrow(ContractValidationError);
    }
    for (const purpose of ['USER_UPLOAD', 'post_image', true, null]) {
      expect(() => decodeMediaUploadIntent({ ...intent, purpose })).toThrow(ContractValidationError);
    }
    expect(() => decodeMediaUploadIntent({ ...intent, mediaId: 'demo-fire' })).toThrow(ContractValidationError);
  });

  it('媒体对象解码丢弃未知字段并冻结，不暴露存储路径', () => {
    const result = decodeMediaObject({ ...media(), quarantinePath: 's3://bucket/quarantine/x', originalUrl: 'https://cdn.example.com/x', moderationNote: 'note' });
    expect(Object.keys(result)).toEqual(['mediaId', 'ownerId', 'purpose', 'status', 'contentType', 'sizeBytes', 'width', 'height']);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('READY 必须具备实际类型、大小和解码尺寸，处理中允许字段为空', () => {
    for (const key of ['contentType', 'sizeBytes', 'width', 'height']) {
      expect(() => decodeMediaObject(media('READY', { [key]: null }))).toThrow(ContractValidationError);
    }
    const processing = decodeMediaObject(media('PROCESSING', { contentType: null, sizeBytes: null, width: null, height: null }));
    expect(processing).toMatchObject({ status: 'PROCESSING', contentType: null, width: null });
  });

  it('解码像素总量不超过 40 MP，尺寸与字节数逐项校验', () => {
    expect(decodeMediaObject(media('READY', { width: 8000, height: 5000 })).width).toBe(8000);
    expect(() => decodeMediaObject(media('READY', { width: 8000, height: 5001 }))).toThrow(ContractValidationError);
    expect(() => decodeMediaObject(media('PROCESSING', { width: 8000, height: 5001 }))).toThrow(ContractValidationError);
    for (const [width, height] of [[0, 100], [100, -1], [1.5, 1], ['800', 600], [null, 600]]) {
      expect(() => decodeMediaObject(media('PROCESSING', { width, height }))).toThrow(ContractValidationError);
    }
    for (const sizeBytes of [0, -1, 1024.5, MAX_UPLOAD_BYTES + 1, '1024']) {
      expect(() => decodeMediaObject(media('PROCESSING', { sizeBytes }))).toThrow(ContractValidationError);
    }
    expect(() => decodeMediaObject(media('PROCESSING', { contentType: 'image/gif' }))).toThrow(ContractValidationError);
  });

  it('六条合法流转生效，终态与非法操作被拒绝', () => {
    const edges: ReadonlyArray<[MediaStatus, MediaAction, MediaStatus]> = [
      ['PENDING_UPLOAD', 'COMPLETE', 'PROCESSING'],
      ['PROCESSING', 'APPROVE', 'READY'],
      ['PROCESSING', 'REJECT', 'REJECTED'],
      ['PROCESSING', 'FAIL', 'FAILED'],
      ['FAILED', 'MANUAL_APPROVE', 'READY'],
      ['FAILED', 'MANUAL_REJECT', 'REJECTED'],
    ];
    for (const [from, action, to] of edges) {
      expect(canTransitionMedia(from, action)).toBe(true);
      expect(transitionMediaStatus(from, action)).toBe(to);
    }
    for (const status of ['READY', 'REJECTED'] as const) {
      for (const action of ['COMPLETE', 'APPROVE', 'REJECT', 'FAIL', 'MANUAL_APPROVE', 'MANUAL_REJECT'] as const) {
        expect(canTransitionMedia(status, action)).toBe(false);
        expect(() => transitionMediaStatus(status, action)).toThrow(MediaTransitionError);
      }
    }
    expect(canTransitionMedia('PENDING_UPLOAD', 'APPROVE')).toBe(false);
    expect(() => transitionMediaStatus('PENDING_UPLOAD', 'APPROVE')).toThrow(MediaTransitionError);
    expect(canTransitionMedia('nonsense', 'COMPLETE')).toBe(false);
    expect(canTransitionMedia('PROCESSING', 'RESET')).toBe(false);
    let error: unknown;
    try { transitionMediaStatus('READY', 'COMPLETE'); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(MediaTransitionError);
    expect((error as MediaTransitionError).status).toBe('READY');
    expect((error as MediaTransitionError).action).toBe('COMPLETE');
  });

  it('只有 READY 可被发布引用，状态解码拒绝未知值', () => {
    for (const status of MEDIA_STATUSES) expect(canReferenceMedia(status)).toBe(status === 'READY');
    for (const status of [undefined, null, 'ready', 42]) expect(canReferenceMedia(status)).toBe(false);
    expect(decodeMediaStatus('PROCESSING')).toBe('PROCESSING');
    for (const status of ['PENDING', 'ready', '', null, 7]) {
      expect(() => decodeMediaStatus(status)).toThrow(ContractValidationError);
    }
  });
});
