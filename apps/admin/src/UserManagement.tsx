import {useEffect, useRef, useState} from 'react';
import {
  ADMIN_USER_STATUS_LABELS,
  ADMIN_USER_STATUSES,
  decodeApplyUserSanctionInput,
  decodeLiftUserSanctionInput,
  USER_SANCTION_KINDS,
  USER_SANCTION_LABELS,
} from '@lumi/contracts';
import type {AdminUserSanction, AdminUserStatus, AdminUserSummary, UserSanctionKind} from '@lumi/contracts';
import {AdminError, applyUserSanction, liftUserSanction, readAdminUsers} from './admin-client';

const formatTime = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short'}).format(new Date(value));

export function UserManagement({login, expired}: {login: string; expired: () => void}) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | AdminUserStatus>('');
  const [items, setItems] = useState<AdminUserSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [applyingFor, setApplyingFor] = useState<AdminUserSummary | null>(null);
  const [kind, setKind] = useState<UserSanctionKind>('MUTE');
  const [permanent, setPermanent] = useState(false);
  const [durationHours, setDurationHours] = useState('24');
  const [applyReason, setApplyReason] = useState('');

  const [lifting, setLifting] = useState<{user: AdminUserSummary; sanction: AdminUserSanction} | null>(null);
  const [liftReason, setLiftReason] = useState('');

  const mounted = useRef(false);
  const generation = useRef(0);
  const working = useRef(false);

  async function load(next?: string, filterQ = q, filterStatus = status) {
    const ticket = ++generation.current;
    setBusy(true);
    setError('');
    if (!next) {
      setItems([]);
      setCursor(null);
      setApplyingFor(null);
      setLifting(null);
    }
    try {
      const page = await readAdminUsers(login, {
        q: filterQ.trim() || undefined,
        status: filterStatus || undefined,
        cursor: next,
      });
      if (mounted.current && ticket === generation.current) {
        setItems(previous => next ? [...previous, ...page.items] : page.items);
        setCursor(page.nextCursor);
      }
    } catch (cause) {
      if (mounted.current && ticket === generation.current) {
        if (cause instanceof AdminError && cause.status === 401) expired();
        else if (cause instanceof AdminError && cause.status === 403) setError('当前角色无权查看或管理用户账号。');
        else setError('暂时无法读取用户列表，请重试。');
      }
    } finally {
      if (mounted.current && ticket === generation.current) setBusy(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, [login]);

  async function submitApply() {
    if (!applyingFor || working.current) return;
    let input: ReturnType<typeof decodeApplyUserSanctionInput>;
    try {
      input = decodeApplyUserSanctionInput({
        kind,
        permanent,
        ...(permanent ? {} : {durationHours: Number(durationHours)}),
        reason: applyReason,
      });
    } catch {
      setError('请填写有效的处置时长（1—8760小时）和1—500字处置理由。');
      return;
    }
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await applyUserSanction(applyingFor.id, input, login);
      if (mounted.current) {
        setItems(previous => previous.map(item => item.id === updated.id ? updated : item));
        setApplyingFor(null);
        setApplyReason('');
        setNotice(`已对 ${updated.nickname} 施加${USER_SANCTION_LABELS[input.kind]}处置并记录审计。`);
      }
    } catch (cause) {
      if (mounted.current) {
        if (cause instanceof AdminError && cause.status === 401) expired();
        else if (cause instanceof AdminError && cause.status === 403) setError('无权执行该处置（不能处置本人或其他管理员账号）。');
        else if (cause instanceof AdminError && cause.status === 409) setError('该用户已有同类生效中的处置或账号已注销，请刷新核对。');
        else setError('施加处置暂未完成，请重试。');
      }
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function submitLift() {
    if (!lifting || working.current) return;
    let input: ReturnType<typeof decodeLiftUserSanctionInput>;
    try {
      input = decodeLiftUserSanctionInput({reason: liftReason});
    } catch {
      setError('请填写1—500字的解除理由。');
      return;
    }
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await liftUserSanction(lifting.user.id, lifting.sanction.id, input, login);
      if (mounted.current) {
        setItems(previous => previous.map(item => item.id === updated.id ? updated : item));
        setLifting(null);
        setLiftReason('');
        setNotice(`已解除 ${updated.nickname} 的${USER_SANCTION_LABELS[lifting.sanction.kind]}处置并记录审计。`);
      }
    } catch (cause) {
      if (mounted.current) {
        if (cause instanceof AdminError && cause.status === 401) expired();
        else if (cause instanceof AdminError && cause.status === 403) {
          setError(
            lifting.sanction.permanent
              ? '解除永久处置需要5分钟内的近期密码复验，请先点击页面上方的「重新认证」。'
              : '当前角色无权解除该处置。',
          );
        } else if (cause instanceof AdminError && cause.status === 409) {
          setError('该处置已解除，请刷新核对。');
        } else {
          setError('解除处置暂未完成，请重试。');
        }
      }
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <section className="admin-panel audit-panel user-management">
    <div className="section-heading">
      <div>
        <h2>用户管理</h2>
        <p className="intro">
          在授权范围内执行禁言、限制互动、账号限制与解除处置；邮箱地址默认掩码展示，解除永久处置需近期重新验证管理员密码。
        </p>
      </div>
      <button className="button secondary" disabled={busy} onClick={() => void load()}>刷新用户列表</button>
    </div>
    <form className="form-actions" onSubmit={event => { event.preventDefault(); setNotice(''); void load(undefined, q, status); }}>
      <label>
        昵称筛选
        <input value={q} maxLength={40} disabled={busy} placeholder="输入昵称关键字" onChange={event => setQ(event.target.value)}/>
      </label>
      <label>
        账号状态
        <select value={status} disabled={busy} onChange={event => {
          const nextStatus = event.target.value as '' | AdminUserStatus;
          setStatus(nextStatus);
          setNotice('');
          void load(undefined, q, nextStatus);
        }}>
          <option value="">全部状态</option>
          {ADMIN_USER_STATUSES.map(value => (
            <option key={value} value={value}>{ADMIN_USER_STATUS_LABELS[value]}</option>
          ))}
        </select>
      </label>
      <button type="submit" className="button secondary" disabled={busy}>查询</button>
    </form>
    {error && <p className="admin-feedback" role="alert">{error}</p>}
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {busy && !items.length
      ? <p role="status">正在读取用户列表…</p>
      : !items.length && !error
        ? <p className="intro">当前筛选条件下暂无用户。</p>
        : <ol className="audit-list">
            {items.map(item => {
              const activeSanctions = item.sanctions.filter(sanction => sanction.active);
              return <li key={item.id}>
                <div className="audit-heading">
                  <strong>{item.nickname}</strong>
                  <span>{ADMIN_USER_STATUS_LABELS[item.status]}</span>
                </div>
                <p className="review-line">
                  玩家 ID：{item.id} · 邮箱（掩码）：{item.maskedEmail ?? '未绑定邮箱'}
                </p>
                {activeSanctions.length > 0 && <div className="review-line">
                  <strong>生效中处置：</strong>
                  <ul>
                    {activeSanctions.map(sanction => <li key={sanction.id}>
                      {USER_SANCTION_LABELS[sanction.kind]}
                      （{sanction.permanent ? '永久' : `至 ${formatTime(sanction.expiresAt!)}`}）· {sanction.reason}{' '}
                      <button type="button" className="button secondary" disabled={busy} onClick={() => {
                        setApplyingFor(null);
                        setLifting({user: item, sanction});
                        setLiftReason('');
                      }}>解除处置…</button>
                    </li>)}
                  </ul>
                </div>}
                {item.sanctions.length > 0 && <details>
                  <summary>查看处置历史（{item.sanctions.length}条）</summary>
                  <ol className="post-review-history">
                    {item.sanctions.map(sanction => <li key={sanction.id}>
                      <strong>{USER_SANCTION_LABELS[sanction.kind]}</strong>
                      <span> · {sanction.permanent ? '永久' : `至 ${formatTime(sanction.expiresAt!)}`}</span>
                      <span> · {sanction.liftedAt ? '已解除' : sanction.active ? '生效中' : '已到期'}</span>
                      <p>理由：{sanction.reason}</p>
                      {sanction.liftReason && <p>解除说明：{sanction.liftReason}</p>}
                    </li>)}
                  </ol>
                </details>}
                {item.status !== 'DELETED' && <div className="form-actions">
                  <button type="button" className="button secondary" disabled={busy} onClick={() => {
                    setLifting(null);
                    setApplyingFor(item);
                    setKind('MUTE');
                    setPermanent(false);
                    setDurationHours('24');
                    setApplyReason('');
                  }}>施加处置…</button>
                </div>}
                {applyingFor?.id === item.id && <div className="review-confirm" role="group" aria-label="施加用户处置确认">
                  <label>
                    处置类型
                    <select value={kind} disabled={busy} onChange={event => setKind(event.target.value as UserSanctionKind)}>
                      {USER_SANCTION_KINDS.map(value => (
                        <option key={value} value={value}>{USER_SANCTION_LABELS[value]}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input type="checkbox" checked={permanent} disabled={busy} onChange={event => setPermanent(event.target.checked)}/>
                    永久处置（解除时需重新验证管理员密码）
                  </label>
                  {!permanent && <label>
                    处置时长（小时，1—8760）
                    <input type="number" min={1} max={8760} value={durationHours} disabled={busy}
                      onChange={event => setDurationHours(event.target.value)}/>
                  </label>}
                  <label className="review-reason-label">
                    处置理由（必填，1—500字）
                    <textarea value={applyReason} maxLength={500} rows={3} disabled={busy}
                      onChange={event => setApplyReason(event.target.value)}/>
                  </label>
                  <div className="form-actions">
                    <button type="button" className="button secondary" disabled={busy} onClick={() => setApplyingFor(null)}>取消</button>
                    <button type="button" className="button primary" disabled={busy || !applyReason.trim()} onClick={() => void submitApply()}>确认施加处置</button>
                  </div>
                </div>}
                {lifting?.user.id === item.id && <div className="review-confirm" role="group" aria-label="解除用户处置确认">
                  <p>
                    准备解除 <strong>{USER_SANCTION_LABELS[lifting.sanction.kind]}</strong>
                    {lifting.sanction.permanent ? '（永久处置，需5分钟内完成管理员密码复验）' : ''}。
                  </p>
                  <label className="review-reason-label">
                    解除理由（必填，1—500字）
                    <textarea value={liftReason} maxLength={500} rows={3} disabled={busy}
                      onChange={event => setLiftReason(event.target.value)}/>
                  </label>
                  <div className="form-actions">
                    <button type="button" className="button secondary" disabled={busy} onClick={() => setLifting(null)}>取消</button>
                    <button type="button" className="button primary" disabled={busy || !liftReason.trim()} onClick={() => void submitLift()}>确认解除处置</button>
                  </div>
                </div>}
              </li>;
            })}
          </ol>}
    {cursor && <button className="button secondary" disabled={busy} onClick={() => void load(cursor)}>加载更多用户</button>}
  </section>;
}
