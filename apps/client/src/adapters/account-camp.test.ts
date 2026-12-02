import {expect,it} from 'vitest';
import {initialState} from '../data';
import {decodeDemoDraft} from '../lib/demo-draft';
import {DEMO_DRAFT_KEY,DEMO_STATE_KEY} from './demo-camp';
import type {DemoStorage} from './demo-camp';
import {accountCacheKey,accountDraftKey,accountQuestionDraftKey,accountRevisionDraftKey,createAccountCampStore} from './account-camp';
const a={id:'123e4567-e89b-42d3-a456-426614174001',nickname:'账号甲'},b={id:'123e4567-e89b-42d3-a456-426614174002',nickname:'账号乙'};
const draft={...decodeDemoDraft(null),title:'账号甲草稿',body:'这段正文仅属于账号甲。',images:['data:image/png;base64,AAAA']};
const questionDraft={title:'甲的问题',body:'请问如何搭配这个队伍呢？',version:'版本未说明',submissionKey:'0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10',attemptedAt:'2026-11-04T07:00:00.000Z'};
it('云草稿待确认操作随本机草稿持久化，切换账号后原句柄不能读取或写入',()=>{
 const f=fixture(),own=f.store.activate(a),postPayload={kind:'CREATE' as const,type:'QUESTION' as const,title:'',body:'尚未完成 **[',version:'',richText:true,submissionKey:questionDraft.submissionKey};
 const cloudDraft={id:'123e4567-e89b-42d3-a456-426614174099',revision:2,saved:postPayload,pending:{operationId:'123e4567-e89b-42d3-a456-426614174098',revision:2,payload:postPayload}};
 const value={...questionDraft,cloudDraft};expect(own.saveQuestionDraft?.(value).ok).toBe(true);const second=f.store.activate(b);expect(second.loadQuestionDraft?.().value.cloudDraft).toBeUndefined();expect(own.saveQuestionDraft?.(value).ok).toBe(false);expect(own.loadQuestionDraft?.().ok).toBe(false);expect(f.store.activate(a).loadQuestionDraft?.().value).toEqual(value);
});
function fixture(){const values=new Map<string,string>();let rejectWrite=false,rejectRemove=false;
  const storage:DemoStorage={getItem:key=>values.get(key)??null,setItem:(key,value)=>{if(rejectWrite)throw Error('private quota error');values.set(key,value);},removeItem:key=>{if(rejectRemove)throw Error('private remove error');values.delete(key);}};
  return {values,storage,store:createAccountCampStore(()=>storage),denyWrite(value:boolean){rejectWrite=value;},denyRemove(value:boolean){rejectRemove=value;}};
}
it('提问草稿和提交键按账号保存，登出与重新创建存储后由原账号恢复',()=>{
  const {store,storage,values}=fixture(),own=store.activate(a);
  expect(own.saveQuestionDraft?.(questionDraft).ok).toBe(true);
  expect(values.get(accountQuestionDraftKey(a.id))).toBe(JSON.stringify(questionDraft));
  const other=store.activate(b);
  expect(other.loadQuestionDraft?.().value.title).toBe('');
  expect(own.saveQuestionDraft?.({...questionDraft,title:'旧句柄篡改'}).ok).toBe(false);
  expect(own.clearQuestionDraft?.().ok).toBe(false);
  store.activate(null);
  expect(createAccountCampStore(()=>storage).activate(a).loadQuestionDraft?.().value).toEqual(questionDraft);
});
it('提问草稿与旧演示草稿独立，损坏的提交键不会被当作有效重试数据',()=>{
  const {store,values}=fixture(),own=store.activate(a);
  own.saveDraft(draft);own.saveQuestionDraft?.(questionDraft);
  expect(own.loadDraft().value).toEqual(draft);
  values.set(accountQuestionDraftKey(a.id),JSON.stringify({...questionDraft,submissionKey:'bad'}));
  expect(own.loadQuestionDraft?.().ok).toBe(false);
  expect(own.loadDraft().value).toEqual(draft);
});
it('登录不继承游客帖子、虚构互动、报名、消息或草稿',()=>{
  const {values,store}=fixture(),legacy={...initialState(),nickname:'游客昵称',favorites:['secret'],notifications:initialState().notifications};values.set(DEMO_STATE_KEY,JSON.stringify(legacy));values.set(DEMO_DRAFT_KEY,JSON.stringify(draft));const before=[...values];
  const own=store.activate(a);expect(own.loadState().value).toEqual({...initialState(),nickname:a.nickname,notifications:[]});expect(own.loadDraft().value).toEqual(decodeDemoDraft(null));expect([...values]).toEqual(before);expect(store.guest.loadState().value.nickname).toBe('游客昵称');
});
it('两个账号的草稿和私人缓存各自独立，切换删除上一账号缓存',()=>{
  const {store,values}=fixture(),first=store.activate(a);first.saveDraft(draft);first.saveState({...initialState(),favorites:['private-favorite'],notifications:[{id:'a',title:'私有消息',body:'甲内容',href:'/',createdAt:'2026-10-29T00:00:00Z',read:false}]});const second=store.activate(b);
  expect(values.has(accountCacheKey(a.id))).toBe(false);expect(second.loadDraft().value.title).toBe('');expect(second.loadState().value.favorites).toEqual([]);expect(second.loadState().value.notifications).toEqual([]);second.saveDraft({...draft,title:'乙草稿'});expect(store.activate(a).loadDraft().value.title).toBe(draft.title);
});
it('退出保留原账号草稿，游客和另一账号不会自动读到，重新创建应用仍可恢复',()=>{
  const {store,storage,values}=fixture(),own=store.activate(a);own.saveDraft(draft);own.saveState({...initialState(),favorites:['x']});store.activate(null);expect(values.has(accountCacheKey(a.id))).toBe(false);expect(store.guest.loadDraft().value.title).toBe('');expect(store.activate(b).loadDraft().value.title).toBe('');expect(createAccountCampStore(()=>storage).activate(a).loadDraft().value).toEqual(draft);
});
it('同账号正常会话刷新不撤销句柄或清空缓存',()=>{const {store}=fixture(),own=store.activate(a);own.saveState({...initialState(),favorites:['x']});expect(store.activate({...a,nickname:'新名字'})).toBe(own);expect(own.loadState().value).toMatchObject({nickname:'新名字',favorites:['x']});});
it('切换前立即刷入尚未自动保存的文字，切换后旧定时器/回调写入均失败',()=>{
  const {store,values}=fixture(),own=store.activate(a);own.onDeactivate?.(()=>{own.saveDraft(draft);});const next=store.activate(b);expect(values.get(accountDraftKey(a.id))).toBe(JSON.stringify(draft));expect(own.saveDraft({...draft,title:'晚到覆盖'}).ok).toBe(false);expect(own.saveState(initialState()).ok).toBe(false);expect(own.clearDraft().ok).toBe(false);expect(own.loadDraft().ok).toBe(false);expect(next.loadDraft().value.title).toBe('');expect(values.get(accountDraftKey(a.id))).toBe(JSON.stringify(draft));
});
it('重新验证期间立即撤销私人句柄，不能借旧句柄读取或保存',()=>{const {store}=fixture(),own=store.activate(a);own.saveDraft(draft);store.suspend();expect(own.isActive?.()).toBe(false);expect(own.loadDraft().ok).toBe(false);expect(own.loadState().value.favorites).toEqual([]);expect(store.activate(a).loadDraft().value.title).toBe(draft.title);});
it('游客草稿仅明确调用导入时复制，原游客草稿与其他记录保持不变',()=>{
  const {store,values}=fixture();values.set(DEMO_DRAFT_KEY,JSON.stringify(draft));values.set(DEMO_STATE_KEY,JSON.stringify({...initialState(),favorites:['guest-only']}));const original=[...values],own=store.activate(a);expect(own.hasGuestDraft?.()).toBe(true);expect(values.has(accountDraftKey(a.id))).toBe(false);expect(own.importGuestDraft?.()).toEqual({ok:true,value:draft});expect(own.loadDraft().value).toEqual(draft);for(const [key,value]of original)expect(values.get(key)).toBe(value);expect(own.loadState().value.favorites).toEqual([]);
});
it('导入不覆盖已有账号草稿，过期句柄不能导入',()=>{
  const {store,values}=fixture();values.set(DEMO_DRAFT_KEY,JSON.stringify(draft));const own=store.activate(a);own.saveDraft({...draft,title:'已有账号内容'});expect(own.importGuestDraft?.().ok).toBe(false);expect(own.loadDraft().value.title).toBe('已有账号内容');store.activate(b);expect(own.importGuestDraft?.().ok).toBe(false);
});
it('导入写入失败不伪造成功、不改游客源、不污染其他账号',()=>{const f=fixture();f.values.set(DEMO_DRAFT_KEY,JSON.stringify(draft));const own=f.store.activate(a);f.denyWrite(true);expect(own.importGuestDraft?.().ok).toBe(false);expect(f.values.has(accountDraftKey(a.id))).toBe(false);expect(f.values.get(DEMO_DRAFT_KEY)).toBe(JSON.stringify(draft));expect(f.store.activate(b).loadDraft().value.title).toBe('');});
it('缓存清理失败显式警告、撤销内存访问，并在下一次切换重试删除',()=>{const f=fixture(),own=f.store.activate(a);own.saveState({...initialState(),favorites:['x']});f.denyRemove(true);f.store.activate(b);expect(f.store.warning).toBe(true);expect(f.values.has(accountCacheKey(a.id))).toBe(true);expect(own.loadState().ok).toBe(false);f.denyRemove(false);f.store.activate(null);expect(f.values.has(accountCacheKey(a.id))).toBe(false);});
it('配额失败保留已落盘草稿，未保存内存副本只可由原账号恢复',()=>{const f=fixture(),own=f.store.activate(a);own.saveDraft(draft);f.denyWrite(true);expect(own.saveDraft({...draft,title:'未落盘内容'}).ok).toBe(false);expect(f.values.get(accountDraftKey(a.id))).toBe(JSON.stringify(draft));expect(f.store.activate(b).loadDraft().value.title).toBe('');const recovered=f.store.activate(a).loadDraft();expect(recovered.ok).toBe(false);expect(recovered.value.title).toBe('未落盘内容');f.denyWrite(false);expect(f.store.activate(a).saveDraft(recovered.value).ok).toBe(true);});
it('存储拒绝读取时返回明确失败且不回退游客内容，账号ID不能注入键路径',()=>{const store=createAccountCampStore(()=>{throw Error('private error');});expect(store.activate(a).loadState()).toMatchObject({ok:false,value:{nickname:a.nickname,favorites:[],notifications:[]}});expect(store.activate(a).loadDraft().ok).toBe(false);expect(()=>accountDraftKey('../other')).toThrow();});

it('修订草稿按账号和帖子隔离，旧句柄不能写，存储失败保留原数据',()=>{
 const f=fixture(),post='123e4567-e89b-42d3-a456-426614174004',other='123e4567-e89b-42d3-a456-426614174005';
 const value={postId:post,baseRevision:1,title:'隔离修订',body:'隔离修订正文至少十个字符。',version:'版本',submissionKey:'0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10'};
 const own=f.store.activate(a);expect(own.saveRevisionDraft?.(value).ok).toBe(true);expect(own.loadRevisionDraft?.(other).value).toBeNull();
 f.denyWrite(true);expect(own.saveRevisionDraft?.({...value,title:'未保存'}).ok).toBe(false);expect(JSON.parse(f.values.get(accountRevisionDraftKey(a.id,post))!).title).toBe(value.title);
 const second=f.store.activate(b);expect(second.loadRevisionDraft?.(post).value).toBeNull();expect(own.saveRevisionDraft?.(value).ok).toBe(false);expect(own.clearRevisionDraft?.(post).ok).toBe(false);
 f.denyWrite(false);expect(f.store.activate(a).loadRevisionDraft?.(post).value?.title).toBe('未保存');
});

it('无效修订帖子标识返回明确失败，不抛出异常',()=>{
 const own=fixture().store.activate(a);
 expect(own.loadRevisionDraft?.('invalid').ok).toBe(false);expect(own.clearRevisionDraft?.('invalid').ok).toBe(false);
 expect(own.saveRevisionDraft?.({postId:'invalid',baseRevision:1,title:'标题',body:'正文至少十个字符的测试内容。',version:'版本',submissionKey:'0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10'}).ok).toBe(false);
});
