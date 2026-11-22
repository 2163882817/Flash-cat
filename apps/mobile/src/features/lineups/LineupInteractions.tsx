import {useEffect, useRef, useState} from 'react';
import {Link, useLocation} from 'react-router-dom';
import {Bookmark, ThumbsUp} from 'lucide-react';
import type {LineupInteractionState} from '@lumi/contracts';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {lineupInteractionError, markLineupHelpful, readLineupInteractions, setLineupBookmark} from './lineup-interaction-client';

function Actions({id, owner}: {id: string; owner?: string}) {
  const location = useLocation();
  const [state, setState] = useState<LineupInteractionState | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setError('');
    void readLineupInteractions(id, request.signal, owner).then(result => {
      if (!request.signal.aborted) setState(result);
    }, failure => {
      if (!request.signal.aborted) setError(lineupInteractionError(failure));
    }).finally(() => {
      if (!request.signal.aborted) setBusy(false);
    });
    return () => request.abort();
  }, [id, owner, attempt]);

  async function change(action: 'bookmark' | 'helpful') {
    const request = active.current;
    if (!request || !owner || busy || !state) return;
    setBusy(true);
    setError('');
    try {
      const result = action === 'bookmark'
        ? {...state, bookmark: await setLineupBookmark(id, !state.bookmark.active, state.bookmark.version, owner, request.signal)}
        : {...state, helpful: await markLineupHelpful(id, owner, request.signal)};
      if (!request.signal.aborted) setState(result);
    } catch (failure) {
      if (!request.signal.aborted) setError(lineupInteractionError(failure));
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <section className="published-lineup-section" aria-label="阵容互动">
    {state && <div className="button-row">
      {owner && <button type="button" className="button secondary" aria-pressed={state.bookmark.active} disabled={busy || !!error}
        onClick={() => void change('bookmark')}><Bookmark size={17}/>{state.bookmark.active ? '取消收藏' : '收藏阵容'}</button>}
      {owner ? <button type="button" className="button secondary" aria-pressed={state.helpful.marked}
        disabled={busy || !!error || !state.helpful.canMark} onClick={() => void change('helpful')}>
        <ThumbsUp size={17}/>{state.helpful.marked ? '已标记有帮助' : '有帮助'} <span>{state.helpful.count}</span>
      </button> : <span className="fine-print">{state.helpful.count} 人觉得有帮助</span>}
      {!owner && <Link className="text-link" to={loginUrlFromLocation(location)}>登录后互动</Link>}
    </div>}
    {busy && !state && <p role="status">正在读取互动状态…</p>}
    {error && <p role="alert">{error} <button className="text-button" onClick={() => setAttempt(value => value + 1)}>刷新互动状态</button></p>}
  </section>;
}

export function LineupInteractions({id}: {id: string}) {
  const {user, loading, generation} = useAccount();
  return !loading && <Actions key={`${id}:${user?.id ?? ''}:${generation}`} id={id} owner={user?.id}/>;
}
