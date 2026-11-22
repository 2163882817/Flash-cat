import 'server-only';
import { decodeContentState, decodeObjectId, decodeUtcTimestamp } from '@lumi/contracts';
import { projectPublicPost } from './public-post';

export const SAMPLE_POST_ID = '123e4567-e89b-42d3-a456-426614174000';
const states = ['PUBLISHED', 'PENDING_REVIEW', 'HIDDEN', 'DELETED'] as const;

// Explicit isolated fixtures. No real API and no automatic demo fallback.
export function readSamplePublicPost(rawId: string) {
  let id;
  try { id = decodeObjectId(rawId); } catch { return null; }
  const index = states.findIndex((_, position) => id === SAMPLE_POST_ID.slice(0, -1) + position);
  if (index < 0) return null;
  return projectPublicPost({
    id,
    state: decodeContentState({ status: states[index], versionApplicability: 'NEEDS_REVIEW' }),
    publishedRevision: {
      title: index === 0 ? '怎样把提问写得更清楚？' : 'SSR_PRIVATE_REVISION_SENTINEL',
      description: '带上版本、玩法和尝试过的方法，让营地里的交流更容易开始。此文为独立的 SSR 验证样例。',
      paragraphs: [
        '先说明你遇到了什么，再补充正在游玩的版本、玩法和区服。没有确认的信息可以直接写“未说明”，不用猜测。',
        '把已经尝试过的方法和仍然卡住的地方分别写出来。配图前检查画面，避免把手机号、私有游戏 UID 或其他个人信息带入公开帖子。',
        '这是一篇用于验证网页阅读能力的固定样例，不包含游戏数值、真实玩家记录或线上社区统计。',
      ],
      publishedAt: decodeUtcTimestamp('2026-10-28T02:00:00Z'),
      sources: [{ label: '阅读能力验证依据：Next.js 服务端组件文档', url: 'https://nextjs.org/docs/app/getting-started/server-and-client-components' }],
    },
  });
}
