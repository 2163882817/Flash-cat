import {decodeLineupDraftWrite, decodeObjectId, formatIfMatch} from '@lumi/contracts';
import type {LineupDraftSummary, LineupDraftWrite, LineupEditorRule, LineupSubmission, SavedLineupDraft} from '@lumi/contracts';
import {authenticatedWrite, AuthError, withAuthLock} from '../auth/auth-client';

const path = 'me/lineup-drafts';

function read<T>(suffix: string, owner: string, signal?: AbortSignal): Promise<T> {
  return withAuthLock(async () => {
    const response = await fetch('/api/v1/' + path + suffix, {
      cache: 'no-store', credentials: 'include', signal, headers: {'X-Expected-Account': owner},
    });
    if (!response.ok) throw new AuthError(response.status);
    return (await response.json()).data;
  });
}

export const lineupRules = (owner: string, signal?: AbortSignal) =>
  read<{items: LineupEditorRule[]}>('/editor-options', owner, signal);
export const lineupDrafts = (owner: string, signal?: AbortSignal) =>
  read<{items: LineupDraftSummary[]}>('', owner, signal);
export const lineupDraft = (id: string, owner: string) =>
  read<SavedLineupDraft>('/' + decodeObjectId(id), owner);
export async function readLineupSubmission(id: string, owner: string, signal: AbortSignal) {
  try { return await read<LineupSubmission>('/' + decodeObjectId(id) + '/submission', owner, signal); }
  catch (error) {
    if (error instanceof AuthError && error.status === 404) return null;
    throw error;
  }
}
export const submitLineupDraft = (id: string, version: number, owner: string, signal: AbortSignal) =>
  authenticatedWrite<LineupSubmission>('POST', path + '/' + decodeObjectId(id) + '/submission', {},
    undefined, owner, formatIfMatch(version), {signal});

export function saveLineupDraft(id: string, version: number, payload: Partial<LineupDraftWrite>, owner: string, forkOf?: string) {
  const input = {...decodeLineupDraftWrite(payload), ...(forkOf ? {forkOf: decodeObjectId(forkOf)} : {})};
  return authenticatedWrite<SavedLineupDraft>('PUT', path + '/' + decodeObjectId(id), input,
    undefined, owner, version ? formatIfMatch(version) : undefined, version ? undefined : {ifNoneMatch: '*'});
}

export const copyLineupDraft = (id: string, lineupId: string, revisionId: string, owner: string, signal: AbortSignal) =>
  authenticatedWrite<SavedLineupDraft>('PUT', path + '/' + decodeObjectId(id) + '/copy',
    {lineupId: decodeObjectId(lineupId), revisionId: decodeObjectId(revisionId)}, undefined, owner, undefined, {signal});

export function lineupEditorError(error: unknown) {
  if (error instanceof AuthError) {
    if ([401, 403, 412].includes(error.status)) return '登录或页面验证已变化，请重新登录后再试。';
    if (error.status === 404) return '阵容草稿或服务暂不可用。';
    if (error.status === 409) return '草稿或玩法规则已更新。请刷新规则，或核对已保存的草稿。';
    if (error.status === 422) return '请核对槽位、养成条件和关联帖子。部分角色或帖子可能已下架。';
    if (error.status === 429) return '阵容草稿已达上限。';
  }
  return '暂时无法完成操作，请检查填写内容或稍后重试。';
}

export function lineupPostId(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  if (!value.includes('/')) return decodeObjectId(value);
  const url = new URL(value, window.location.origin);
  const matched = /^\/(?:posts|questions)\/([^/]+)\/?$/.exec(url.pathname);
  if (url.origin !== window.location.origin || url.username || url.password || !matched) throw new Error('invalid post link');
  return decodeObjectId(matched[1]);
}
