import type {PublicLineupDetail, PublicLineupPage} from '@lumi/contracts';

export class PublicLineupError extends Error {
  constructor(readonly status: number) { super('阵容暂不可用'); }
}

export function lineupUrl(id: string, revisionId?: string) {
  return '/lineups/' + encodeURIComponent(id) + (revisionId ? '?revision=' + encodeURIComponent(revisionId) : '');
}

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/v1' + path, {signal, cache: 'no-store', credentials: 'omit'});
  if (!response.ok) throw new PublicLineupError(response.status);
  return (await response.json()).data as T;
}

export const listPublicLineups = (signal: AbortSignal, after?: string) =>
  read<PublicLineupPage>('/lineups' + (after ? '?after=' + encodeURIComponent(after) : ''), signal);

export const readPublicLineup = (id: string, revision: string | undefined, signal: AbortSignal) =>
  read<PublicLineupDetail>(lineupUrl(id, revision), signal);

export const listLineupHistory = (id: string, signal: AbortSignal, before?: string) =>
  read<PublicLineupPage>(lineupUrl(id) + '/history' + (before ? '?before=' + encodeURIComponent(before) : ''), signal);
