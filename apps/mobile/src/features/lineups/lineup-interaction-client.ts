import {decodeLineupBookmarkInput, decodeObjectId} from '@lumi/contracts';
import type {LineupBookmarkPage, LineupBookmarkState, LineupHelpfulState, LineupInteractionState} from '@lumi/contracts';
import {authenticatedWrite, AuthError, withAuthLock} from '../auth/auth-client';

const target = (id: string) => 'lineups/' + decodeObjectId(id);

function read<T>(path: string, signal: AbortSignal, owner?: string): Promise<T> {
  const request = async () => {
    const result = await fetch('/api/v1/' + path, {
      signal, cache: 'no-store', credentials: owner ? 'include' : 'omit',
      headers: owner ? {'X-Expected-Account': owner} : {},
    });
    if (!result.ok) throw new AuthError(result.status);
    return (await result.json()).data as T;
  };
  return owner ? withAuthLock(request) : request();
}

export const readLineupInteractions = (id: string, signal: AbortSignal, owner?: string) =>
  read<LineupInteractionState>(target(id) + '/interactions', signal, owner);

export const readLineupBookmarks = (owner: string, signal: AbortSignal, after?: string) =>
  read<LineupBookmarkPage>('me/lineup-bookmarks' + (after ? '?after=' + encodeURIComponent(after) : ''), signal, owner);

export const setLineupBookmark = (id: string, active: boolean, expectedVersion: number, owner: string, signal: AbortSignal) =>
  authenticatedWrite<LineupBookmarkState>('PUT', target(id) + '/bookmark', decodeLineupBookmarkInput({active, expectedVersion}),
    undefined, owner, undefined, {signal});

export const markLineupHelpful = (id: string, owner: string, signal: AbortSignal) =>
  authenticatedWrite<LineupHelpfulState>('PUT', target(id) + '/helpful', {}, undefined, owner, undefined, {signal});

export function lineupInteractionError(failure: unknown) {
  if (failure instanceof AuthError) {
    if (failure.status === 409) return '收藏状态已变化，请刷新后再试。';
    if ([401, 412].includes(failure.status)) return '登录状态已变化，请重新登录。';
    if ([403, 404].includes(failure.status)) return '当前阵容暂不可互动。';
  }
  return '暂时无法完成操作，请稍后重试。';
}
