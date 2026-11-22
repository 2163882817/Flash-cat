import { expect, it } from 'vitest';
import { decodeContentState, decodeObjectId, decodeUtcTimestamp } from '@lumi/contracts';
import { projectPublicPost } from '../src/lib/public-post';
import type { PostReadModel } from '../src/lib/public-post';

const revision = {
  title: '公开标题', description: '公开简介', paragraphs: ['第一段', '<script>alert("escaped")</script>'],
  publishedAt: decodeUtcTimestamp('2026-10-28T02:00:00Z'),
  sources: [{ label: '来源', url: 'https://nextjs.org/docs' }],
};
const post = (status = 'PUBLISHED'): PostReadModel => ({
  id: decodeObjectId('123e4567-e89b-42d3-a456-426614174000'),
  state: decodeContentState({ status, versionApplicability: 'HISTORICAL' }), publishedRevision: revision,
});

it('只选择当前已发布修订，字段白名单不带入私人或待审数据', () => {
  const input = { ...post(), pendingRevision: { title: 'PRIVATE_PENDING' }, uid: 'PRIVATE_UID' };
  const result = projectPublicPost(input);
  expect(result).toEqual({ id: input.id, title: revision.title, description: revision.description, paragraphs: revision.paragraphs, publishedAt: revision.publishedAt, versionApplicability: 'HISTORICAL', sources: revision.sources });
  expect(JSON.stringify(result)).not.toContain('PRIVATE_');
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result?.paragraphs)).toBe(true);
  expect(Object.isFrozen(result?.sources)).toBe(true);
});

it.each(['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'HIDDEN', 'DELETED'])('%s 不读取修订正文且返回相同失效结果', status => {
  expect(projectPublicPost({ ...post(status), get publishedRevision(): PostReadModel['publishedRevision'] { throw new Error('Private revision was accessed'); } })).toBeNull();
});

it('不存在或无公开修订时返回 null，不补位待审数据', () => {
  expect(projectPublicPost(null)).toBeNull();
  expect(projectPublicPost({ ...post(), publishedRevision: null })).toBeNull();
});

it.each(['javascript:alert(1)', 'http://example.com/', 'https://user:pass@example.com/'])('拒绝非安全来源 %s', url => {
  expect(() => projectPublicPost({ ...post(), publishedRevision: { ...revision, sources: [{ label: '来源', url }] } })).toThrow();
});
