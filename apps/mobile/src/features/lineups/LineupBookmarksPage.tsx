import {useEffect, useRef, useState} from 'react';
import {Link, useLocation} from 'react-router-dom';
import type {LineupBookmarkPage} from '@lumi/contracts';
import {PageHeading} from '../../components';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {lineupInteractionError, readLineupBookmarks, setLineupBookmark} from './lineup-interaction-client';
import {lineupUrl} from './public-lineup-client';
import './public-lineup.css';

function Bookmarks({owner}: {owner: string}) {
  const [items, setItems] = useState<LineupBookmarkPage['items']>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setError('');
    try { await operation(request.signal); }
    catch (failure) {
      if (!request.signal.aborted) setError(lineupInteractionError(failure));
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  const load = (after?: string) => run(async signal => {
    const page = await readLineupBookmarks(owner, signal, after);
    if (signal.aborted) return;
    setItems(previous => after ? [...previous, ...page.items] : page.items);
    setCursor(page.nextCursor);
  });

  useEffect(() => {
    void load();
    return () => active.current?.abort();
  }, [owner]);

  const remove = (item: LineupBookmarkPage['items'][number]) => run(async signal => {
    await setLineupBookmark(item.id, false, item.version, owner, signal);
    if (signal.aborted) return;
    setItems(previous => previous.filter(saved => saved.id !== item.id));
    setNotice('已取消收藏。');
  });

  return <section className="surface article-panel published-lineup">
    {busy && !items.length ? <p role="status">正在读取收藏…</p>
      : !items.length && !error && !cursor && <p>还没有收藏的阵容。<Link className="text-link" to="/lineups">查看公开阵容</Link></p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error} <button className="text-button" onClick={() => void load()}>刷新收藏</button></p>}
    <ul className="published-slot-list">{items.map(item => <li key={item.id}>
      {item.lineup ? <Link className="text-link" to={lineupUrl(item.id)}>{item.lineup.title}</Link>
        : <strong>阵容暂不可用</strong>}
      {item.lineup && <span className="fine-print">{item.lineup.gameplayId} · {item.lineup.gameVersion ?? '游戏版本未知'}</span>}
      <div><button type="button" className="button secondary small" disabled={busy || !!error}
        onClick={() => void remove(item)}>取消收藏</button></div>
    </li>)}</ul>
    {cursor && <button type="button" className="button secondary" disabled={busy || !!error}
      onClick={() => void load(cursor)}>加载更多收藏</button>}
  </section>;
}

export function LineupBookmarksPage() {
  const location = useLocation();
  const {user, loading, generation} = useAccount();
  return <><PageHeading title="我的阵容收藏" description="收藏仅自己可见，打开时查看当前公开版本。"
    action={<Link to="/me" className="button secondary">返回我的营地</Link>}/>
    {loading ? <p role="status">正在核对登录状态…</p>
      : user ? <Bookmarks key={`${user.id}:${generation}`} owner={user.id}/>
      : <Link className="button primary" to={loginUrlFromLocation(location)}>邮箱登录</Link>}
  </>;
}
