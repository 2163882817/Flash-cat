import {Link,useLocation} from 'react-router-dom';
import {loginUrlFromLocation} from '../auth/login-return';
import type {EditorDraft} from './draft-values';
import type {useCloudDraft} from './use-cloud-draft';
export function CloudDraftPanel({cloud,value,disabled}:{cloud:Pick<ReturnType<typeof useCloudDraft>,'notice'|'busy'|'remote'|'stale'|'blocked'|'save'|'fork'|'adopt'>;value:EditorDraft|null;disabled:boolean}){
 const location=useLocation();
 return <section className="cloud-draft-panel" aria-label="草稿同步"><div className="question-actions"><strong>草稿同步</strong><Link to="/me/drafts">我的云草稿</Link></div><p className="question-help" role="status">{cloud.notice}</p>
 <p className="question-help">离线仅保存到当前设备；未上传的本机文件需重新选择。云草稿90天未修改将到期，最后7天显示提醒。</p>
 <div className="question-actions"><button type="button" className="button secondary" disabled={disabled||cloud.busy||cloud.blocked} onClick={()=>void cloud.save()}>{cloud.busy?'正在同步…':'现在保存到云端'}</button></div>
 {cloud.notice.includes('登录')&&<Link to={loginUrlFromLocation(location)}>重新登录原账号继续编辑</Link>}
 {cloud.remote&&<div className="cloud-draft-conflict" role="group" aria-label="核对两个草稿版本"><h2>两份内容都已保留</h2><div className="cloud-draft-versions"><details><summary>查看本机版本：{value?.title||'未填写标题'}</summary><div className="cloud-draft-text">{value?.body||'无正文'}</div></details><details><summary>查看云端版本 {cloud.remote.revision}：{cloud.remote.payload.title||'未填写标题'}</summary><div className="cloud-draft-text">{cloud.remote.payload.body||'无正文'}</div></details></div><p className="question-help">另存会保留原云端版本；载入前会先把不同的本机内容另存到云端。两种操作都不会提交帖子。</p><div className="question-actions"><button type="button" className="button secondary" disabled={disabled||cloud.busy} onClick={()=>void cloud.fork()}>把本机版本另存为云草稿</button><button type="button" className="button secondary" disabled={disabled||cloud.busy} onClick={()=>void cloud.adopt()}>保留本机并载入云端版本</button></div></div>}
 {cloud.stale&&!cloud.remote&&<div className="question-actions"><button type="button" className="button secondary" disabled={disabled||cloud.busy} onClick={()=>void cloud.fork()}>将本机内容保存为新云草稿</button></div>}
 </section>;
}
