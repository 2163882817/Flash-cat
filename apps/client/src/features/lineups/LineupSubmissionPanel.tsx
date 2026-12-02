import {useEffect, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import type {LineupSubmission} from '@lumi/contracts';
import {AuthError} from '../auth/auth-client';
import {lineupEditorError, readLineupSubmission, submitLineupDraft} from './lineup-client';
import {lineupUrl} from './public-lineup-client';

const labels = {PENDING_REVIEW: '待审核', APPROVED: '审核通过', REJECTED: '已驳回'};

export function LineupSubmissionPanel({id, version, owner, disabled}: {
  id: string; version: number; owner: string; disabled: boolean;
}) {
  const [receipt, setReceipt] = useState<LineupSubmission | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setError('');
    void readLineupSubmission(id, owner, request.signal).then(item => {
      if (!request.signal.aborted) setReceipt(item);
    }, failure => {
      if (!request.signal.aborted) setError(lineupEditorError(failure));
    }).finally(() => {
      if (!request.signal.aborted) setBusy(false);
    });
    return () => request.abort();
  }, [id, owner, refresh]);

  async function submit() {
    const request = active.current;
    if (!request || busy || disabled || receipt?.state === 'PENDING_REVIEW' || receipt?.draftVersion === version) return;
    setBusy(true);
    setError('');
    try {
      const item = await submitLineupDraft(id, version, owner, request.signal);
      if (!request.signal.aborted) setReceipt(item);
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof AuthError && failure.status === 409
        ? '草稿、待审状态或资料版本已变化。请刷新审核状态，并按当前规则重新保存草稿。'
        : lineupEditorError(failure));
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <section className="lineup-editor-section" aria-label="阵容审核">
    <h2>阵容审核</h2>
    {receipt
      ? <p role="status">修订 {receipt.revision} · {labels[receipt.state]}{receipt.reason && `。理由：${receipt.reason}`}</p>
      : <p>{busy ? '正在读取审核状态…' : '提交后，审核员会看到这一版已保存的内容。'}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="button-row">
      <button type="button" className="button primary"
        disabled={busy || disabled || !!error || receipt?.state === 'PENDING_REVIEW' || receipt?.draftVersion === version}
        onClick={() => void submit()}>提交审核</button>
      <button type="button" className="button secondary" disabled={busy} onClick={() => setRefresh(value => value + 1)}>刷新审核状态</button>
      {receipt?.state === 'APPROVED' && <Link className="button secondary" to={lineupUrl(receipt.lineupId, receipt.id)}>查看公开修订</Link>}
    </div>
  </section>;
}
