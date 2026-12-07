import {decodeProfileReportPage, decodeProfileReportReceipt} from '@lumi/contracts';
import type {decodeProfileReportInput} from '@lumi/contracts';
import {authenticatedWrite, AuthError, withAuthLock} from '../auth/auth-client';

export class ProfileReportError extends Error {
  constructor(readonly status: number) {
    super(
      status === 401 ? '登录已失效，请重新登录原账号后继续。'
      : status === 412 ? '登录账号已变化，请返回原账号核对举报。'
      : status === 403 ? '页面验证已过期，请重新核对后再试。'
      : status === 404 ? '该玩家公开主页暂不可核对；已有提交可先查看本人回执或原样重试。'
      : status === 409 ? '该主页当前快照此前已有不同内容的举报提交，请先核对“我的举报”；原输入仍保留。'
      : status === 429 ? '举报提交较频繁，请稍后再试。'
      : status === 400 ? '不能举报自己，且说明与文字证据各不超过1,000字。'
      : '用户主页举报请求未完成，原输入仍保留，请重试或先核对本人回执。',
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
      if (!response.ok) throw new ProfileReportError(response.status);
      return decode((await response.json()).data);
    } catch (error) {
      throw error instanceof ProfileReportError ? error : new ProfileReportError(0);
    }
  });
}

export const readProfileReportReceipts = (owner: string, cursor?: string, signal?: AbortSignal) =>
  read('me/profile-reports' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), owner, decodeProfileReportPage, signal);

export async function submitProfileReport(
  input: ReturnType<typeof decodeProfileReportInput>,
  key: string,
  owner: string,
) {
  try {
    const receipt = decodeProfileReportReceipt(await authenticatedWrite('POST', 'profile-reports', input, key, owner));
    if (receipt.targetUserId !== input.targetUserId) throw new ProfileReportError(0);
    return receipt;
  } catch (error) {
    throw error instanceof ProfileReportError ? error : new ProfileReportError(error instanceof AuthError ? error.status : 0);
  }
}
