import {useEffect, useRef, useState} from 'react';
import {Link, useLocation} from 'react-router-dom';
import type {UserDataExportSummary} from '@lumi/contracts';
import {useAccount} from './AccountContext';
import {loginUrlFromLocation} from './login-return';
import {downloadDataExport, readDataExports, requestDataExport} from './data-export-client';
import './auth.css';
import './account-deletion.css';

const formatTime = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short'}).format(new Date(value));

export function DataExportPage() {
  const {user, loading} = useAccount();
  const location = useLocation();
  return <section className="email-auth deletion-page" aria-labelledby="export-title">
    <Link className="auth-back" to="/me">返回我的资料</Link>
    <h1 id="export-title">个人数据副本导出</h1>
    <p className="auth-intro">
      导出文件仅包含本账号的资料、帖子、评论、阵容、活动订阅与本人举报回执，不含其他用户隐私；生成后仅本人可在 24 小时内下载。
    </p>
    {loading
      ? <p role="status">正在确认登录状态…</p>
      : !user
        ? <div className="deletion-feedback">
            <p>登录后可以申请并下载自己的个人数据副本。</p>
            <Link className="button primary" to={loginUrlFromLocation(location)}>前往邮箱登录</Link>
          </div>
        : <ExportManager key={user.id} owner={user.id}/>}
  </section>;
}

function ExportManager({owner}: {owner: string}) {
  const [items, setItems] = useState<UserDataExportSummary[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const mounted = useRef(false);

  async function load() {
    setBusy(true);
    setError('');
    try {
      const data = await readDataExports(owner);
      if (mounted.current) setItems(data.items);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : '暂时无法读取导出记录。');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, [owner]);

  async function createExport() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const created = await requestDataExport(owner);
      if (mounted.current) {
        setItems(previous => [created, ...previous]);
        setNotice('个人数据副本已生成，请在 24 小时内下载保存。');
      }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : '生成失败，请稍后重试。');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function download(item: UserDataExportSummary) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const content = await downloadDataExport(owner, item.id);
      const blob = new Blob([content], {type: 'application/json;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `lumi-data-export-${item.id}.json`;
      link.click();
      URL.revokeObjectURL(url);
      if (mounted.current) {
        setNotice('数据副本已开始下载。');
        void load();
      }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : '下载失败，请稍后重试。');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return <>
    <div className="deletion-actions">
      <button type="button" className="button primary" disabled={busy} onClick={() => void createExport()}>
        {busy ? '正在处理…' : '生成个人数据副本'}
      </button>
      <button type="button" className="button secondary" disabled={busy} onClick={() => void load()}>刷新记录</button>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="deletion-notice" role="status">{notice}</p>}
    {busy && !items.length
      ? <p role="status">正在读取导出记录…</p>
      : !items.length && !error
        ? <p className="auth-help">暂未申请过个人数据副本。</p>
        : <ul className="question-list">
            {items.map(item => <li key={item.id}>
              <strong>{item.status === 'READY' ? '可下载' : '已过期'}</strong>
              <p>生成时间：{formatTime(item.createdAt)} · 有效期至：{formatTime(item.expiresAt)}</p>
              {item.downloadedAt && <p className="auth-help">最近下载：{formatTime(item.downloadedAt)}</p>}
              {item.status === 'READY' && (
                <button type="button" className="button secondary" disabled={busy} onClick={() => void download(item)}>
                  下载 JSON 副本
                </button>
              )}
            </li>)}
          </ul>}
    <p className="auth-help"><Link to="/settings/deletion">前往账号注销设置</Link></p>
  </>;
}
