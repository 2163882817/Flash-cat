import {decodeUserDataExportList, decodeUserDataExportSummary} from '@lumi/contracts';
import {authenticatedWrite, AuthError, withAuthLock} from './auth-client';

export class DataExportError extends Error {
  constructor(readonly status: number) {
    super(
      status === 401 ? '登录已失效，请重新登录后继续。'
      : status === 412 ? '登录账号已变化，请返回原账号核对导出记录。'
      : status === 410 ? '该数据副本已超过24小时下载有效期，请重新生成。'
      : status === 429 ? '24小时内最多生成3份个人数据副本，请稍后再试。'
      : '个人数据导出暂未完成，请稍后重试。',
    );
  }
}

export async function readDataExports(owner: string, signal?: AbortSignal) {
  return withAuthLock(async () => {
    try {
      const response = await fetch('/api/v1/me/data-exports', {
        credentials: 'include',
        cache: 'no-store',
        headers: {'X-Expected-Account': owner},
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new DataExportError(response.status);
      return decodeUserDataExportList((await response.json()).data);
    } catch (error) {
      throw error instanceof DataExportError ? error : new DataExportError(0);
    }
  });
}

export async function requestDataExport(owner: string) {
  try {
    return decodeUserDataExportSummary(await authenticatedWrite('POST', 'me/data-exports', {}, crypto.randomUUID(), owner));
  } catch (error) {
    throw error instanceof DataExportError ? error : new DataExportError(error instanceof AuthError ? error.status : 0);
  }
}

export async function downloadDataExport(owner: string, id: string) {
  return withAuthLock(async () => {
    try {
      const response = await fetch('/api/v1/me/data-exports/' + encodeURIComponent(id) + '/download', {
        credentials: 'include',
        cache: 'no-store',
        headers: {'X-Expected-Account': owner},
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new DataExportError(response.status);
      return await response.text();
    } catch (error) {
      throw error instanceof DataExportError ? error : new DataExportError(0);
    }
  });
}
