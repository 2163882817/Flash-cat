import {useEffect, useRef, useState} from 'react';
import {Link, useNavigate} from 'react-router-dom';
import {useAccount} from '../auth/AccountContext';
import {AuthError} from '../auth/auth-client';
import {loginUrlForTarget} from '../auth/login-return';
import {copyLineupDraft, lineupEditorError} from './lineup-client';
import {lineupUrl} from './public-lineup-client';

function Copy({id, revision, owner}: {id: string; revision: string; owner: string}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef<{id: string; request: AbortController} | null>(null);
  useEffect(() => () => operation.current?.request.abort(), []);

  async function copy() {
    if (busy) return;
    const request = new AbortController();
    const draftId = operation.current?.id ?? crypto.randomUUID();
    operation.current = {id: draftId, request};
    setBusy(true);
    setError('');
    try {
      const draft = await copyLineupDraft(draftId, id, revision, owner, request.signal);
      if (!request.signal.aborted) navigate('/lineups?' + new URLSearchParams({drafts: '1', draft: draft.id}).toString());
    } catch (failure) {
      if (request.signal.aborted) return;
      if (failure instanceof AuthError && failure.status === 409) operation.current = null;
      setError(failure instanceof AuthError && failure.status === 404 ? '这个来源修订已不可复制。' : lineupEditorError(failure));
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <div>
    <button type="button" className="button primary" disabled={busy} onClick={() => void copy()}>
      {busy ? '正在复制…' : '复制为社区草稿'}
    </button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function CopyLineupDraft({id, revision}: {id: string; revision: string}) {
  const {user, loading, generation} = useAccount();
  if (loading) return null;
  return user ? <Copy key={user.id + ':' + generation} id={id} revision={revision} owner={user.id}/>
    : <Link className="button primary" to={loginUrlForTarget(lineupUrl(id, revision))}>登录后复制为社区草稿</Link>;
}
