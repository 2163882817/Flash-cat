import { decodeContentState, decodeObjectId, decodeUtcTimestamp } from '@lumi/contracts';
import type { ContentState, ObjectId, UtcTimestamp } from '@lumi/contracts';

export interface PostReadModel {
  readonly id: ObjectId;
  readonly state: ContentState;
  readonly publishedRevision: {
    readonly title: string;
    readonly paragraphs: readonly string[];
    readonly description: string;
    readonly publishedAt: UtcTimestamp;
    readonly sources: readonly { readonly label: string; readonly url: string }[];
  } | null;
}

// A route experiment, not the complete post contract or an authorization policy.
// The later API adapter must enforce all current account/content access rules.
export function projectPublicPost(post: PostReadModel | null) {
  if (!post) return null;
  const state = decodeContentState(post.state);
  if (state.status !== 'PUBLISHED' || !post.publishedRevision) return null;
  const revision = post.publishedRevision;
  const sources = revision.sources.map(source => {
    const url = new URL(source.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid public source');
    return Object.freeze({ label: source.label, url: url.href });
  });
  return Object.freeze({
    id: decodeObjectId(post.id),
    title: revision.title,
    description: revision.description,
    paragraphs: Object.freeze([...revision.paragraphs]),
    publishedAt: decodeUtcTimestamp(revision.publishedAt),
    versionApplicability: state.versionApplicability,
    sources: Object.freeze(sources),
  });
}
