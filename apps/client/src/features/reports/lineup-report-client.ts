import {decodeLineupReportPage, decodeLineupReportReceipt} from '@lumi/contracts';
import type {decodeLineupReportInput} from '@lumi/contracts';
import {authenticatedWrite, AuthError, withAuthLock} from '../auth/auth-client';

export class LineupReportError extends Error {
  constructor(readonly status: number) {
    super(
      status === 401 ? '登录已失效，请重新登录原账号后继续。'
      : status === 412 ? '登录账号已变化，请返回原账号核对举报。'
      : status === 403 ? '页面验证已过期，请重新核对后再试。'
      : status === 404 ? '该阵容版本暂不可核对；已有提交可先查看本人回执或原样重试。'
      : status === 409 ? '该阵容版本此前已有不同内容的举报提交，请先核对“我的举报”；原输入仍保留。'
      : status === 429 ? '举报提交较频繁，请稍后再试。'
      : status === 400 ? '请检查举报原因，说明与文字证据各不超过1,000字。'
      : '阵容举报请求未完成，原输入仍保留，请重试或先核对本人回执。',
    );
  }
}

async function read<T>(path: string, owner: string, decode: (value: unknown) => T, signal?: AbortSignal) {
  return withAuthLock(async () => {
    try {
      const response = await fetch('/api/v1/' + path, {
        credentials: 'include',
        cache: 'no-store',
        headers: {'X-Expected-Account': owner},
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new LineupReportError(response.status);
      return decode((await response.json()).data);
    } catch (error) {
      throw error instanceof LineupReportError ? error : new LineupReportError(0);
    }
  });
}

export const readLineupReportReceipts = (owner: string, cursor?: string, signal?: AbortSignal) =>
  read('me/lineup-reports' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), owner, decodeLineupReportPage, signal);

export async function submitLineupReport(
  input: ReturnType<typeof decodeLineupReportInput>,
  key: string,
  owner: string,
) {
  try {
    const receipt = decodeLineupReportReceipt(await authenticatedWrite('POST', 'lineup-reports', input, key, owner));
    if (receipt.lineupId !== input.lineupId || receipt.revisionId !== input.revisionId) {
      throw new LineupReportError(0);
    }
    return receipt;
  } catch (error) {
    throw error instanceof LineupReportError ? error : new LineupReportError(error instanceof AuthError ? error.status : 0);
  }
}
