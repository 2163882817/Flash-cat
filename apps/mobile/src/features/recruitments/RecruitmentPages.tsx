import {useEffect, useRef, useState} from 'react';
import type {FormEvent} from 'react';
import {Link, useNavigate, useParams, useSearchParams} from 'react-router-dom';
import {RECRUITMENT_TARGETS, decodeRecruitmentInput} from '@lumi/contracts';
import type {ManagedRecruitment, PublicRecruitment, PublicRecruitmentPage, RecruitmentDictionary, RecruitmentScope} from '@lumi/contracts';
import {Empty, PageHeading, Tag} from '../../components';
import {useAccount} from '../auth/AccountContext';
import {authenticatedWrite, AuthError} from '../auth/auth-client';
import {loginUrlForTarget} from '../auth/login-return';
import './recruitments.css';
import {Applications} from './Applications';

async function readRecruitment<T>(suffix: string, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/v1/recruitments' + suffix, {cache: 'no-store', signal});
  if (!response.ok) throw new Error(response.status === 404 ? '找不到这条招募。' : '暂时无法读取招募。');
  const result = await response.json();
  return result.data as T;
}

function useRecruitmentRead<T>(suffix: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    readRecruitment<T>(suffix, request.signal).then(
      value => { if (!request.signal.aborted) setData(value); },
      reason => { if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : '读取失败'); },
    );
    return () => request.abort();
  }, [suffix, attempt]);
  return {data, error, retry: () => {setError(''); setAttempt(value => value + 1);}};
}

const formatDate = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'medium', timeStyle: 'short'});
const scopeText = (item: PublicRecruitment) => item.scope === 'SERVER' ? item.serverName
  : item.scope === 'CROSS_SERVER' ? '已核实可跨服' : '跨服能力未知';

function Retry({error, retry}: {error: string; retry: () => void}) {
  return <div className="recruitment-feedback"><p role="alert">{error}</p><button className="button secondary" onClick={retry}>重试</button></div>;
}

function Filters({dictionary, params, change}: {dictionary?: RecruitmentDictionary; params: URLSearchParams; change: (value: URLSearchParams) => void}) {
  const [target, setTarget] = useState(params.get('target') ?? '');
  const [platform, setPlatform] = useState(params.get('platformId') ?? '');
  const [server, setServer] = useState(params.get('serverId') ?? '');
  const [start, setStart] = useState(params.get('start') ?? '');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const key of ['target', 'platformId', 'serverId', 'start']) {
      const value = form.get(key);
      if (typeof value === 'string' && value) next.set(key, value);
    }
    change(next);
  }
  return <form className="surface recruitment-filter-form recruitment-fields" onSubmit={submit}>
    <label>目标<select name="target" value={target} onChange={event => setTarget(event.target.value)}>
      <option value="">全部目标</option>
      {Object.entries(RECRUITMENT_TARGETS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
    </select></label>
    <label>平台<select name="platformId" value={platform} disabled={!dictionary?.platforms.length}
      onChange={event => {setPlatform(event.target.value); setServer('');}}>
      <option value="">全部平台</option>
      {dictionary?.platforms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label>区服<select name="serverId" disabled={!platform || !dictionary?.servers.some(item => item.platformId === platform)} value={server} onChange={event => setServer(event.target.value)}>
      <option value="">全部区服</option>
      {dictionary?.servers.filter(item => item.platformId === platform).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label>最晚开始时间<input name="start" type="datetime-local" value={start} onChange={event => setStart(event.target.value)}/></label>
    <div className="recruitment-actions">
      <button className="button primary" type="submit">筛选</button>
      <button className="button secondary" type="button" onClick={() => {
        setTarget(''); setPlatform(''); setServer(''); setStart(''); change(new URLSearchParams());
      }}>清除筛选</button>
    </div>
  </form>;
}

function Results({query}: {query: string}) {
  const resource = useRecruitmentRead<PublicRecruitmentPage>('?' + query);
  const [extra, setExtra] = useState<PublicRecruitmentPage>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  if (resource.error) return <Retry error={resource.error} retry={resource.retry}/>;
  if (!resource.data) return <p role="status">正在加载招募…</p>;
  const items = [...resource.data.items, ...extra?.items ?? []];
  const next = extra ? extra.nextCursor : resource.data.nextCursor;
  async function more() {
    if (!next || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const params = new URLSearchParams(query);
    params.set('after', next);
    setBusy(true);
    setError('');
    try {
      const page = await readRecruitment<PublicRecruitmentPage>('?' + params, controller.signal);
      if (!controller.signal.aborted) setExtra(previous => ({...page, items: [...previous?.items ?? [], ...page.items]}));
    } catch {
      if (!controller.signal.aborted) setError('暂时无法加载更多招募。');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  if (!items.length) return <Empty title="暂时没有符合条件的招募" description="可以调整筛选条件，或发起一条招募。"/>;
  return <div className="recruitment-list">
    {items.map(item => <article className="surface recruitment-card live-recruitment-card" key={item.id}>
      <div className="recruitment-copy">
        <Tag>{RECRUITMENT_TARGETS[item.target]}</Tag>
        <Link to={'/recruitments/' + item.id}><h2>{item.title}</h2></Link>
        <p>{item.requirements}</p>
        <div className="recruitment-meta">
          <span>{item.platformName} · {scopeText(item)}</span>
          <span>共 {item.totalSlots} 人</span>
          <span>截止 {formatDate.format(new Date(item.deadlineAt))}</span>
        </div>
      </div>
      <Link className="button secondary" to={'/recruitments/' + item.id}>查看详情</Link>
    </article>)}
    {error && <p role="alert">{error}</p>}
    {next && <div><button className="button secondary" disabled={busy} onClick={() => void more()}>{busy ? '正在加载…' : '加载更多'}</button></div>}
  </div>;
}

export function PublicRecruitmentList() {
  const [params, setParams] = useSearchParams();
  const dictionary = useRecruitmentRead<RecruitmentDictionary>('/dictionary');
  const query = new URLSearchParams();
  for (const key of ['target', 'platformId', 'serverId']) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const start = new Date(params.get('start') ?? '');
  if (Number.isFinite(start.getTime())) query.set('startsBefore', start.toISOString());
  return <>
    <PageHeading title="搭子招募" description="找伙伴一起玩，或为你的活动发起招募。"
      action={<Link className="button primary" to="/recruitments/new">发起招募</Link>}/>
    {dictionary.error && <Retry error={dictionary.error} retry={dictionary.retry}/>}
    <Filters key={'filters:' + params} dictionary={dictionary.data} params={params} change={next => setParams(next)}/>
    <Results key={'results:' + query} query={query.toString()}/>
  </>;
}

function Detail({id}: {id: string}) {
  const {data, error, retry} = useRecruitmentRead<PublicRecruitment>('/' + encodeURIComponent(id));
  const {user} = useAccount();
  const [revision, setRevision] = useState(0);
  const refresh = () => {retry(); setRevision(value => value + 1);};
  return <section className="surface recruitment-sheet">
    <Link className="text-link" to="/recruitments">返回招募列表</Link>
    {error ? <Retry error={error} retry={retry}/> : data ? <>
      <div className="tags"><Tag>{RECRUITMENT_TARGETS[data.target]}</Tag><span>{data.closed ? '已关闭' : !data.open ? '已截止' : data.full ? '已满员' : '招募中'}</span></div>
      <h1>{data.title}</h1>
      <div className="detail-facts">
        <div><span>发起人</span><strong>{data.nickname ?? '营地玩家'}</strong></div>
        <div><span>平台与区服</span><strong>{data.platformName} · {scopeText(data)}</strong></div>
        <div><span>总人数（含发起人）</span><strong>{data.totalSlots} 人</strong></div>
        <div><span>截止时间</span><strong>{formatDate.format(new Date(data.deadlineAt))}</strong></div>
        {data.startsAt && <div><span>开始时间</span><strong>{formatDate.format(new Date(data.startsAt))}</strong></div>}
      </div>
      <h2>要求说明</h2>
      <p className="recruitment-description">{data.requirements}</p>
      {user && <OwnerControls key={'manage:' + user.id + ':' + revision} id={id} owner={user.id} refresh={refresh}/>}
      {user ? <Applications key={'apply:' + user.id + ':' + revision} id={id} owner={user.id} open={data.open} closed={data.closed} refreshDetail={retry}/>
        : data.open && <Link className="button primary" to={loginUrlForTarget('/recruitments/' + id)}>登录后报名</Link>}
    </> : <p role="status">正在加载招募…</p>}
  </section>;
}

export function PublicRecruitmentDetail() {
  const {id = ''} = useParams();
  return <Detail key={id} id={id}/>;
}

function localDate(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

type FormOptions = {source?: ManagedRecruitment; update?: () => void};

function CreateForm({owner, dictionary, source, update}: FormOptions & {owner: string; dictionary: RecruitmentDictionary}) {
  const navigate = useNavigate();
  const [target, setTarget] = useState(source?.target ?? '');
  const [platform, setPlatform] = useState(dictionary.platforms.some(item => item.id === source?.platformId) ? source!.platformId : '');
  const [scope, setScope] = useState<RecruitmentScope>(() => {
    if (source?.scope === 'SERVER' && dictionary.servers.some(item => item.id === source.serverId && item.platformId === platform)) return 'SERVER';
    if (source?.scope === 'CROSS_SERVER' && dictionary.crossplay.some(item => item.target === target && item.platformId === platform)) return 'CROSS_SERVER';
    return 'UNKNOWN';
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const operations = useRef(new Map<string, string>());
  useEffect(() => () => pending.current?.abort(), []);
  const servers = dictionary.servers.filter(item => item.platformId === platform);
  const crossplay = dictionary.crossplay.some(item => item.target === target && item.platformId === platform);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    let input: ReturnType<typeof decodeRecruitmentInput>;
    try {
      const timestamp = (key: string) => {
        const value = form.get(key);
        const original = key === 'deadlineAt' ? source?.deadlineAt : source?.startsAt;
        if (update && original && value === localDate(original)) return original;
        return value ? new Date(String(value)).toISOString() : null;
      };
      input = decodeRecruitmentInput({title: form.get('title'), target, platformId: platform, scope,
        serverId: scope === 'SERVER' ? form.get('serverId') : null, totalSlots: Number(form.get('totalSlots')),
        deadlineAt: timestamp('deadlineAt'), startsAt: timestamp('startsAt'), requirements: form.get('requirements')});
    } catch {
      setError('请检查必填项、标题长度、人数及起止时间。截止时间不得晚于开始时间。');
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const options = {signal: controller.signal};
      if (update && source) {
        await authenticatedWrite('POST', 'recruitments/' + source.id + '/edit', {version: source.version, input}, undefined, owner, undefined, options);
        if (!controller.signal.aborted) update();
      } else {
        const operation = JSON.stringify(input);
        const key = operations.current.get(operation) ?? crypto.randomUUID();
        operations.current.set(operation, key);
        const created = await authenticatedWrite<PublicRecruitment>('POST', 'recruitments', input, key, owner, undefined, options);
        if (!controller.signal.aborted) navigate('/recruitments/' + encodeURIComponent(created.id), {replace: !source});
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        const status = reason instanceof AuthError ? reason.status : 0;
        if (status === 401 || status === 412) setError('登录状态已变化，请重新登录。');
        else if (status === 409 && update) setError('招募已更新或结束。请重新读取当前状态后再操作。');
        else if (status === 422) setError('请核对平台、区服和截止时间。招募从创建起最多开放 7 天。');
        else setError(update ? '暂未收到保存确认，表单已保留。' : '暂未收到发布确认。你可以直接重试，表单已保留。');
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <form onSubmit={submit}>
    <fieldset className="recruitment-fields recruitment-create-fields" disabled={busy}>
      <label className="recruitment-wide">标题<input name="title" required defaultValue={source?.title} placeholder="用 2–60 个字说明想做什么"/></label>
      <label>招募目标<select required value={target} onChange={event => {setTarget(event.target.value); setScope('UNKNOWN');}}>
        <option value="">选择目标</option>
        {dictionary.targets.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
      </select></label>
      <label>游戏平台<select required value={platform} onChange={event => {setPlatform(event.target.value); setScope('UNKNOWN');}}>
        <option value="">选择平台</option>
        {dictionary.platforms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>区服范围<select value={scope} onChange={event => setScope(event.target.value as RecruitmentScope)}>
        <option value="UNKNOWN">跨服能力未知</option>
        {servers.length > 0 && <option value="SERVER">指定区服</option>}
        {crossplay && <option value="CROSS_SERVER">已核实可跨服</option>}
      </select></label>
      {scope === 'SERVER' && <label>区服<select name="serverId" required defaultValue={platform === source?.platformId ? source?.serverId ?? '' : ''}>
        <option value="">选择区服</option>
        {servers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      <label>总人数（含发起人）<input name="totalSlots" required type="number" defaultValue={source?.totalSlots ?? 2} min={2} max={100}/></label>
      <label>截止时间（本地时间）<input name="deadlineAt" required type="datetime-local" defaultValue={update ? localDate(source?.deadlineAt) : ''}/></label>
      <label>开始时间（选填）<input name="startsAt" type="datetime-local" defaultValue={update ? localDate(source?.startsAt) : ''}/></label>
      <label className="recruitment-wide">要求说明<textarea name="requirements" required rows={5} defaultValue={source?.requirements}/></label>
      <div className="recruitment-actions recruitment-wide"><button className="button primary" type="submit">{busy ? '正在提交…' : update ? '保存修改' : '发布招募'}</button></div>
    </fieldset>
    {error && <p className="recruitment-feedback" role="alert">{error}</p>}
  </form>;
}

function CreateWithDictionary({owner, source, update}: FormOptions & {owner: string}) {
  const {data, error, retry} = useRecruitmentRead<RecruitmentDictionary>('/dictionary');
  if (error) return <Retry error={error} retry={retry}/>;
  if (!data) return <p role="status">正在加载平台和区服…</p>;
  if (!data.platforms.length) return <p>暂无可选游戏平台。运营核实并录入后即可创建招募。</p>;
  return <CreateForm key={owner} owner={owner} dictionary={data} source={source} update={update}/>;
}

function CloseForm({item, owner, refresh}: {item: ManagedRecruitment; owner: string; refresh: () => void}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function close(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (!reason || [...reason].length > 300) {setError('请填写 1–300 字的结束或取消说明。'); return;}
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      await authenticatedWrite('POST', 'recruitments/' + item.id + '/close', {version: item.version, reason}, undefined, owner, undefined, {signal: controller.signal});
      if (!controller.signal.aborted) refresh();
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof AuthError && cause.status === 409
        ? '招募已更新或结束。请重新读取当前状态。' : '暂未确认关闭。说明已保留，可重试。');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <form className="recruitment-fields" onSubmit={close}>
    <label className="recruitment-wide">结束或取消说明<textarea name="reason" required rows={3}/></label>
    <div className="recruitment-wide"><button className="button primary" disabled={busy}>确认关闭</button></div>
    {error && <p className="recruitment-wide" role="alert">{error}</p>}
  </form>;
}

function OwnerControls({id, owner, refresh}: {id: string; owner: string; refresh: () => void}) {
  const [item, setItem] = useState<ManagedRecruitment>();
  const [mode, setMode] = useState<'edit' | 'close' | 'copy'>();
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/v1/recruitments/' + encodeURIComponent(id) + '/manage',
          {cache: 'no-store', headers: {'X-Expected-Account': owner}, signal: controller.signal});
        if (!response.ok) return;
        const result = await response.json();
        if (!controller.signal.aborted) setItem(result.data);
      } catch {
        // Public details remain readable when owner controls cannot be loaded.
      }
    })();
    return () => controller.abort();
  }, [id, owner]);
  if (!item) return null;
  return <section className="recruitment-management" aria-label="招募管理">
    {item.closeReason && <p className="recruitment-description">关闭说明：{item.closeReason}</p>}
    <div className="recruitment-actions">
      {item.open && <>
        <button className="button secondary" onClick={() => setMode('edit')}>编辑招募</button>
        <button className="button secondary" onClick={() => setMode('close')}>关闭招募</button>
      </>}
      <button className="button secondary" onClick={() => setMode('copy')}>复制为新招募</button>
      {mode && <button className="button secondary" onClick={refresh}>重新读取</button>}
    </div>
    {mode === 'edit' && <CreateWithDictionary key="edit" owner={owner} source={item} update={refresh}/>}
    {mode === 'copy' && <CreateWithDictionary key="copy" owner={owner} source={item}/>}
    {mode === 'close' && <CloseForm item={item} owner={owner} refresh={refresh}/>}
  </section>;
}

export function RecruitmentCreate() {
  const {user} = useAccount();
  return <section className="surface recruitment-sheet">
    <Link className="text-link" to="/recruitments">返回招募列表</Link>
    <h1>发起招募</h1>
    {user ? <CreateWithDictionary owner={user.id}/> :
      <Link className="button primary" to={loginUrlForTarget('/recruitments/new')}>登录后发起招募</Link>}
  </section>;
}
