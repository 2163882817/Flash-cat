import {useEffect, useRef, useState} from 'react';
import type {FormEvent} from 'react';
import {Link, useLocation, useSearchParams} from 'react-router-dom';
import type {LineupDraftSummary, LineupDraftWrite, LineupEditorRule, SavedLineupDraft} from '@lumi/contracts';
import {PageHeading} from '../../components';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {lineupDraft, lineupDrafts, lineupEditorError, lineupPostId, lineupRules, saveLineupDraft} from './lineup-client';
import {LineupSubmissionPanel} from './LineupSubmissionPanel';
import {LineupOrigin} from './LineupOrigin';
import './lineup-editor.css';

type Selection = LineupDraftWrite['slots'][number];
type Edit = {id: string; version: number; payload: Partial<LineupDraftWrite>; attribution?: SavedLineupDraft['attribution']; forkOf?: string};
type DraftFields = {key: keyof Pick<LineupDraftWrite, 'season' | 'stage' | 'investmentNotes' | 'sequence' | 'limitations' | 'testingNotes'>; label: string; max: number; multiline?: boolean};

const detailFields: DraftFields[] = [
  {key: 'season', label: '赛季', max: 100}, {key: 'stage', label: '适用阶段', max: 100},
  {key: 'investmentNotes', label: '投入条件', max: 1000, multiline: true},
  {key: 'sequence', label: '操作顺序', max: 2000, multiline: true},
  {key: 'limitations', label: '局限', max: 2000, multiline: true},
  {key: 'testingNotes', label: '实测说明', max: 2000, multiline: true},
];

const available = (rule: LineupEditorRule) => rule.slots.every(slot => !slot.required || slot.characters.length > 0);
const versionLabel = (rule: LineupEditorRule) => rule.gameVersion ?? '游戏版本未知';

function SlotFields({slot, rule, value, change, required}: {
  slot: LineupEditorRule['slots'][number]; rule: LineupEditorRule; value?: Selection;
  change: (selection: Selection | null) => void; required: boolean;
}) {
  const selected = slot.characters.some(character => character.entryId === value?.entryId && value.formId === null);
  return <>
    <label>噜咪
      <select required={required || !!value} value={selected ? value?.entryId : ''} onChange={event => {
        const entryId = event.target.value;
        change(entryId ? {slotKey: slot.key, entryId, formId: null, build: {}, notes: ''} : null);
      }}>
        <option value="">{value?.entryId && !selected ? '原角色已不可选，请重新选择' : '选择噜咪'}</option>
        {slot.characters.map(character => <option key={character.entryId} value={character.entryId}>{character.name}</option>)}
      </select>
    </label>
    {value && selected && <>
      {rule.buildFields.map(field => {
        const update = (raw: string) => {
          const build = {...value.build};
          if (!raw) delete build[field.key];
          else build[field.key] = field.type === 'integer' ? Number(raw) : raw;
          change({...value, build});
        };
        return <label key={field.key}>{field.label}
          {field.type === 'enum'
            ? <select required={field.required} value={value.build[field.key] ?? ''} onChange={event => update(event.target.value)}>
                <option value="">请选择</option>
                {field.values.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            : <input type="number" required={field.required} min={field.min} max={field.max} step={1}
                value={value.build[field.key] ?? ''} onChange={event => update(event.target.value)}/>}
        </label>;
      })}
      <label>养成补充<input maxLength={500} value={value.notes} onChange={event => change({...value, notes: event.target.value})}/></label>
    </>}
  </>;
}

function snapshot(saved: Edit, rules: LineupEditorRule[]) {
  const draft = saved.payload;
  const names = new Map(rules.flatMap(rule => rule.slots.flatMap(slot => slot.characters.map(character => [character.entryId, character.name] as const))));
  return <div className="lineup-snapshot">
    <h3>{draft.title}</h3>
    <p>原游戏版本：{draft.gameVersion ?? '未知'}</p>
    {draft.strategy && <p>{draft.strategy}</p>}
    {[{label: '原槽位', entries: draft.slots}, {label: '原替代位', entries: draft.alternatives}].map(({label, entries}) =>
      !!entries?.length && <div key={label}><strong>{label}</strong><ul>{entries.map((slot, index) =>
        <li key={index}>{slot.slotKey} · {names.get(slot.entryId) ?? slot.entryId}
          {Object.entries(slot.build).map(([key, value]) => ` · ${key} ${value}`)}{slot.notes && ` · ${slot.notes}`}</li>)}</ul></div>)}
    {detailFields.map(({key, label}) => draft[key] && <p key={key}>{label}：{draft[key]}</p>)}
  </div>;
}

function Editor({owner, requestedDraft}: {owner: string; requestedDraft?: string}) {
  const [rules, setRules] = useState<LineupEditorRule[]>([]);
  const [drafts, setDrafts] = useState<LineupDraftSummary[]>([]);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [post, setPost] = useState('');
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [original, setOriginal] = useState<Edit | null>(null);
  const [conflict, setConflict] = useState(false);
  const [dirty, setDirty] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    const request = new AbortController();
    Promise.all([lineupRules(owner, request.signal), lineupDrafts(owner, request.signal)]).then(([rulePage, draftPage]) => {
      if (request.signal.aborted) return;
      setRules(rulePage.items);
      setDrafts(draftPage.items);
      setLoad('ready');
    }, () => {
      if (!request.signal.aborted) setLoad('error');
    });
    return () => request.abort();
  }, [owner, attempt]);

  const payload = edit?.payload;
  const rule = rules.find(item => item.id === payload?.rulesetId);
  const current = rules.find(item => item.gameplayId === payload?.gameplayId);
  const slots = payload?.slots ?? [];
  const alternatives = payload?.alternatives ?? [];
  const patch = (change: Partial<LineupDraftWrite>) => {
    setDirty(true);
    setEdit(previous => previous ? {...previous, payload: {...previous.payload, ...change}} : null);
  };

  const retry = () => {
    setLoad('loading');
    setAttempt(previous => previous + 1);
  };

  function start(ruleId: string) {
    const selected = rules.find(item => item.id === ruleId);
    if (!selected || !available(selected)) return;
    setEdit({id: crypto.randomUUID(), version: 0, payload: {
      gameplayId: selected.gameplayId, rulesetId: selected.id, gameVersion: selected.gameVersion, slots: [],
    }});
    setOriginal(null);
    setPost('');
    setNotice('');
    setError('');
    setConflict(false);
    setDirty(false);
  }

  function adopt(saved: SavedLineupDraft) {
    setEdit({id: saved.id, version: saved.version, payload: saved.payload, attribution: saved.attribution});
    setPost(saved.payload.relatedPostId ? '/questions/' + saved.payload.relatedPostId : '');
    setOriginal(null);
    setConflict(false);
    setDirty(false);
  }

  async function open(id: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { adopt(await lineupDraft(id, owner)); }
    catch (failure) { setError(lineupEditorError(failure)); }
    finally { pending.current = false; setBusy(false); }
  }

  useEffect(() => { if (requestedDraft) void open(requestedDraft); }, [requestedDraft]);

  function migrate() {
    if (!edit || !current || !available(current)) return;
    setOriginal(edit);
    patch({rulesetId: current.id, gameVersion: current.gameVersion, slots: [], alternatives: []});
    setNotice('已选择当前规则。请重新填写槽位和替代位，再保存迁移后的草稿。');
    setError('');
    setConflict(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit || !rule || !available(rule) || pending.current || conflict) return;
    let relatedPostId: string | null;
    try { relatedPostId = lineupPostId(post); }
    catch { setError('请输入营地帖子链接或帖子 ID。'); return; }
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await saveLineupDraft(edit.id, edit.version, {...edit.payload, relatedPostId}, owner, edit.forkOf);
      adopt(saved);
      setDrafts(previous => [{id: saved.id, version: saved.version, title: saved.payload.title,
        rulesetId: saved.payload.rulesetId, gameplayId: saved.payload.gameplayId, updatedAt: saved.updatedAt},
        ...previous.filter(item => item.id !== saved.id)]);
      setNotice('阵容草稿已保存。');
    } catch (failure) {
      setError(lineupEditorError(failure));
      if (failure && typeof failure === 'object' && 'status' in failure && failure.status === 409) setConflict(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (load === 'loading') return <p role="status">正在读取玩法规则与草稿…</p>;
  if (load === 'error') return <div role="alert"><p>暂时无法读取玩法规则与草稿。</p><button className="button secondary" onClick={retry}>重试</button></div>;

  return <>
    <div className="lineup-workspace">
      <label>新建阵容草稿
        <select value={edit?.version === 0 ? edit.payload.rulesetId : ''} disabled={busy || !rules.some(available)} onChange={event => start(event.target.value)}>
          <option value="">选择已核实的玩法</option>
          {rules.map(item => <option value={item.id} key={item.id} disabled={!available(item)}>
            {item.gameplayId} · {versionLabel(item)}{available(item) ? '' : '（公开角色待补齐）'}
          </option>)}
        </select>
      </label>
      {!rules.some(available) && <p className="fine-print">暂无可编辑的玩法。你可以返回阵容交流，通过帖子分享配队思路。</p>}
      {!!drafts.length && <label>我的草稿
        <select disabled={busy} value={edit?.version ? edit.id : ''} onChange={event => {
          if (event.target.value) void open(event.target.value);
        }}>
          <option value="">选择已保存草稿</option>
          {drafts.map(item => <option key={item.id} value={item.id}>{item.title} · {item.gameplayId}</option>)}
        </select>
      </label>}
    </div>

    {edit?.attribution && <LineupOrigin attribution={edit.attribution}/>}
    {edit && !rule && <section className="lineup-editor-section">
      <h2>旧规则草稿</h2>
      {snapshot(edit, rules)}
      {current && available(current)
        ? <><p>迁移会清空槽位与替代位，保留标题、思路和补充条件。</p><button type="button" className="button secondary" disabled={busy} onClick={migrate}>按当前规则重新配队</button></>
        : <p>该玩法当前可用的规则或公开角色尚未齐备。</p>}
    </section>}
    {edit && rule && <form onSubmit={save} onInvalidCapture={event => {
      const disclosure = (event.target as HTMLElement).closest('details');
      if (disclosure) disclosure.open = true;
    }} className="lineup-editor-form" aria-label="阵容草稿表单">
      <fieldset disabled={busy} className="lineup-form-fields">
        <section className="lineup-editor-section">
          <h2>{edit.version ? '编辑阵容草稿' : '新建阵容草稿'}</h2>
          <p className="fine-print">{rule.gameplayId} · {versionLabel(rule)} · 规则版本 {rule.version}</p>
          <label>标题<input required maxLength={100} value={payload?.title ?? ''} onChange={event => patch({title: event.target.value})}/></label>
          {original && <details><summary>查看迁移前的阵容</summary>{snapshot(original, rules)}</details>}
        </section>
        <section className="lineup-editor-section">
          <h3>阵容槽位</h3>
          {!available(rule) && <p>必填槽位缺少可用的公开角色，当前无法保存。</p>}
          {rule.slots.map(slot => <fieldset className="lineup-slot" key={slot.key}>
            <legend>{slot.label}{slot.required ? '（必填）' : ''}</legend>
            <SlotFields slot={slot} rule={rule} required={slot.required} value={slots.find(item => item.slotKey === slot.key)} change={selected =>
              patch({slots: [...slots.filter(item => item.slotKey !== slot.key), ...(selected ? [selected] : [])],
                alternatives: selected ? alternatives : alternatives.filter(item => item.slotKey !== slot.key)})}/>
          </fieldset>)}
        </section>
        <section className="lineup-editor-section">
          <h3>核心思路</h3>
          <label>配队思路<textarea required maxLength={4000} rows={4} value={payload?.strategy ?? ''} onChange={event => patch({strategy: event.target.value})}/></label>
        </section>
        <details className="lineup-editor-section">
          <summary>替代位与适用条件</summary>
          {alternatives.map((selection, index) => {
            const slot = rule.slots.find(item => item.key === selection.slotKey);
            if (!slot) return null;
            const replace = (value: Selection | null) => patch({alternatives: value ? alternatives.map((item, i) => i === index ? value : item) : alternatives.filter((_, i) => i !== index)});
            return <fieldset key={index} className="lineup-slot">
              <legend>{slot.label}的替代位</legend>
              <SlotFields slot={slot} rule={rule} value={selection} change={replace} required/>
              <button type="button" className="button secondary small" onClick={() => replace(null)}>移除替代位</button>
            </fieldset>;
          })}
          <label>添加替代位
            <select value="" disabled={!slots.length || alternatives.length >= 64} onChange={event => {
              if (event.target.value) patch({alternatives: [...alternatives, {slotKey: event.target.value, entryId: '', formId: null, build: {}, notes: ''}]});
            }}>
              <option value="">{slots.length ? '选择要替换的槽位' : '请先选择主要阵容'}</option>
              {rule.slots.filter(slot => slots.some(item => item.slotKey === slot.key)).map(slot => <option value={slot.key} key={slot.key}>{slot.label}</option>)}
            </select>
          </label>
          <label>投入标签
            <select value={payload?.investment ?? 'UNSPECIFIED'} onChange={event => patch({investment: event.target.value as LineupDraftWrite['investment']})}>
              <option value="UNSPECIFIED">未说明</option><option value="LOW">低投入参考</option>
              <option value="MEDIUM">中等投入参考</option><option value="HIGH">高投入参考</option>
            </select>
          </label>
          {detailFields.map(({key, label, max, multiline}) => <label key={key}>{label}
            {multiline ? <textarea rows={2} maxLength={max} value={payload?.[key] ?? ''} onChange={event => patch({[key]: event.target.value})}/>
              : <input maxLength={max} value={payload?.[key] ?? ''} onChange={event => patch({[key]: event.target.value})}/>}
          </label>)}
          <label>关联帖子<input maxLength={2048} placeholder="粘贴营地帖子链接" value={post} onChange={event => {
            setDirty(true);
            setPost(event.target.value);
          }}/></label>
        </details>
      </fieldset>
      <div className="button-row"><button type="submit" className="button primary"
        disabled={busy || conflict || !available(rule)}>{busy ? '处理中…' : '保存草稿'}</button></div>
    </form>}
    {edit && edit.version > 0 && <LineupSubmissionPanel key={`${edit.id}:${edit.version}`} id={edit.id} version={edit.version}
      owner={owner} disabled={busy || dirty || conflict || !rule || !available(rule)}/>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {conflict && <div className="button-row">
      <button className="button secondary" disabled={busy} onClick={retry}>刷新玩法规则</button>
      {edit && edit.version > 0 && <button className="button secondary" disabled={busy} onClick={() => void open(edit.id)}>重新载入已保存草稿</button>}
      {rule && available(rule) && edit && <button className="button secondary" disabled={busy} onClick={() => {
        setEdit({...edit, id: crypto.randomUUID(), version: 0, forkOf: edit.attribution ? edit.forkOf ?? edit.id : undefined});
        setConflict(false);
        setError('');
        setNotice('当前填写内容可保存为一份新的草稿。');
      }}>另存为新草稿</button>}
    </div>}
  </>;
}

export function LineupEditor() {
  const account = useAccount();
  const location = useLocation();
  const [params] = useSearchParams();
  const requestedDraft = params.get('draft') ?? undefined;
  return <>
    <PageHeading title="阵容草稿" description="已保存的草稿仅自己可见。" action={<Link to="/lineups" className="button secondary">返回阵容交流</Link>}/>
    <section className="surface lineup-editor">
      {account.loading ? <p role="status">正在核对登录状态…</p>
        : account.user ? <Editor key={account.user.id + ':' + account.generation + ':' + (requestedDraft ?? '')}
          owner={account.user.id} requestedDraft={requestedDraft}/>
        : account.verificationError ? <><p role="alert">暂时无法核对登录状态。</p><button className="button secondary" onClick={account.retry}>重试</button></>
        : <><p>登录后可编辑及保存自己的阵容草稿。</p><Link to={loginUrlFromLocation(location)} className="button primary">邮箱登录</Link></>}
    </section>
  </>;
}
