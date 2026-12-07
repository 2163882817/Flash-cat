import {decodeAdminCommentReportPage,decodeAdminCommentReportCase,decodeAdminLineupReportPage,decodeAdminLineupReportCase,decodeAdminProfileReportPage,decodeAdminProfileReportCase,decodeAdminUserPage,decodeAdminUserSummary} from '@lumi/contracts';
import {decodeAdminAuditPage,decodeAdminIdentity,decodeProfileReviewPage,decodePostReviewItem,decodePostReviewPage,decodeAdminReportPage,decodeAdminReportCase} from '@lumi/contracts';
import type {AdminIdentity,PostReviewAction,PostReviewState} from '@lumi/contracts';
import type {LineupReviewItem, LineupSubmission} from '@lumi/contracts';
import type {AdminCommunityEvent,CommunityEventInput} from '@lumi/contracts';
import {decodeAdminWorkbench,decodeAdminHealthMetrics} from '@lumi/contracts';
export class AdminError extends Error{constructor(readonly status:number){super(status===400?'请检查管理员账号及12至128字符密码。':status===401?'管理员账号或密码未通过验证。':status===403?'后台验证已过期或超出权限，请重试。':status===409?'该条待审已被处理或撤回，请刷新队列。':status===429?'尝试次数过多，请稍后再试。':'暂时无法连接后台服务，请重试。');}}
const root='/api/admin/v1/auth/',api='/api/admin/v1/';
let queue:Promise<unknown>=Promise.resolve();
function locked<T>(run:()=>Promise<T>){const execute=async():Promise<T>=>typeof navigator!=='undefined'&&navigator.locks?.request?await navigator.locks.request('lumi-admin-session-v1',run):await run();const next=queue.then(execute,execute);queue=next.catch(()=>{});return next;}
async function request(path:string,init?:RequestInit,base:string=root):Promise<unknown>{
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
  try{const response=await fetch(base+path,{...init,credentials:'include',cache:'no-store',signal:init?.signal?AbortSignal.any([controller.signal,init.signal]):controller.signal});if(!response.ok)throw new AdminError(response.status);const envelope=await response.json();if(!envelope||typeof envelope!=='object'||!('data' in envelope))throw new AdminError(0);return envelope.data;}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(0);}finally{clearTimeout(timeout);}
}
export const readAdminWorkbench=(login:string,signal:AbortSignal)=>locked(async()=>{
 signal.throwIfAborted();
 return decodeAdminWorkbench(await request('workbench',{headers:{'X-Expected-Admin':login},signal},api));
});
let csrf:string|undefined;
async function config(){const data=await request('config') as {enabled?:unknown;csrfToken?:unknown};if(!data||typeof data!=='object'||typeof data.enabled!=='boolean')throw new AdminError(0);if(data.enabled!==true){csrf=undefined;return false;}if(typeof data.csrfToken!=='string'||data.csrfToken.length>160)throw new AdminError(0);csrf=data.csrfToken;return true;}
export const readAdminConfig=()=>locked(config);
function session(value:unknown):AdminIdentity|null{try{if(!value||typeof value!=='object'||typeof (value as {authenticated?:unknown}).authenticated!=='boolean')throw Error();const data=value as {authenticated:boolean;identity:unknown};return data.authenticated?decodeAdminIdentity(data.identity):null;}catch{throw new AdminError(0);}}
export const readAdminSession=()=>locked(async()=>session(await request('session')));
async function write(path:string,body:unknown){for(let attempt=0;;attempt++){if(!csrf&&!await config())throw new AdminError(503);try{return await request(path,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf!},body:JSON.stringify(body)});}catch(e){if(e instanceof AdminError&&e.status===403){csrf=undefined;if(attempt===0)continue;}throw e;}}}
export const loginAdmin=(loginName:string,password:string)=>locked(async()=>session(await write('login',{loginName,password})));
export const reauthenticateAdmin=(password:string)=>locked(async()=>session(await write('reauthenticate',{password})));
export const logoutAdmin=()=>locked(async()=>{session(await write('logout',{}));});

// Cancellation covers the shared authentication queue as well as the fetch.
// A timed-out queued operation must not send a delayed decision after unlocking.
async function correctionRequest<T>(signal:AbortSignal|undefined,run:(signal:AbortSignal)=>Promise<T>):Promise<T>{
 const controller=new AbortController();let rejectAbort!:(error:AdminError)=>void;
 const cancelled=new Promise<never>((_,reject)=>{rejectAbort=reject;});
 const abort=()=>{controller.abort();rejectAbort(new AdminError(0));};
 signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
 const timer=setTimeout(abort,10000);
 try{return await Promise.race([locked(()=>{if(controller.signal.aborted)throw new AdminError(0);return run(controller.signal);}),cancelled]);}
 catch(e){throw e instanceof AdminError?e:new AdminError(0);}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
import {decodeAdminCatalogCorrection,decodeAdminCatalogCorrectionPage,decodeCatalogCorrectionDecisionInput} from '@lumi/contracts';
import type {CatalogCorrectionDecisionInput,CatalogCorrectionReceipt} from '@lumi/contracts';
export const readAdminCatalogCorrections=(login:string,state:CatalogCorrectionReceipt['state'],cursor?:string,signal?:AbortSignal)=>correctionRequest(signal,async s=>decodeAdminCatalogCorrectionPage(await request('catalog-corrections?'+new URLSearchParams({state,...cursor?{cursor}:{}}),{headers:{'X-Expected-Admin':login},signal:s},api)));
export const readAdminCatalogCorrection=(login:string,id:string,signal?:AbortSignal)=>correctionRequest(signal,async s=>{
 const item=decodeAdminCatalogCorrection(await request('catalog-corrections/'+encodeURIComponent(id),{headers:{'X-Expected-Admin':login},signal:s},api));
 if(item.receipt.id!==id)throw new AdminError(0);return item;
});
export const decideAdminCatalogCorrection=(login:string,id:string,body:CatalogCorrectionDecisionInput,signal?:AbortSignal)=>correctionRequest(signal,async s=>{
 let input:CatalogCorrectionDecisionInput;try{input=decodeCatalogCorrectionDecisionInput(body);}catch{throw new AdminError(400);}
 const item=decodeAdminCatalogCorrection(await writeApi('catalog-corrections/'+encodeURIComponent(id)+'/decide',input,login,undefined,s));
 const event=item.decisions.find(event=>event.expectedVersion===input.expectedVersion);
 if(item.receipt.id!==id||!event||event.decidedBy!==login||(Object.keys(input) as (keyof CatalogCorrectionDecisionInput)[]).some(key=>input[key]!==event[key]))throw new AdminError(0);
 return item;
});
export const readAdminAudit=(cursor?:string)=>locked(async()=>{try{return decodeAdminAuditPage(await request('audit'+(cursor?'?cursor='+encodeURIComponent(cursor):'')));}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(0);}});

type LineupReviewPage = {items: (LineupSubmission & {title: string; authorId: string})[]; nextCursor: string | null};
export const readLineupReviews = (login: string, cursor: string | null, signal: AbortSignal) =>
  correctionRequest(signal, async s => await request('lineup-reviews' + (cursor ? '?after=' + encodeURIComponent(cursor) : ''),
    {headers: {'X-Expected-Admin': login}, signal: s}, api) as LineupReviewPage);
export const readLineupReview = (login: string, id: string, signal: AbortSignal) =>
  correctionRequest(signal, async s => await request('lineup-reviews/' + encodeURIComponent(id),
    {headers: {'X-Expected-Admin': login}, signal: s}, api) as LineupReviewItem);
export const decideLineupReview = (login: string, id: string, input: {action: 'approve' | 'reject'; reason: string}, signal: AbortSignal) =>
  correctionRequest(signal, async s => await writeApi('lineup-reviews/' + encodeURIComponent(id) + '/decision',
    input, login, undefined, s) as LineupReviewItem);
// 资料审核（F08）：待审队列与批准/驳回；决定与审计同事务提交，409 表示已被处理或撤回。
async function writeApi(path:string,body:unknown,expectedAdmin?:string,idempotencyKey?:string,signal?:AbortSignal){for(let attempt=0;;attempt++){if(signal?.aborted)throw new AdminError(0);if(!csrf&&!await config())throw new AdminError(503);if(signal?.aborted)throw new AdminError(0);try{return await request(path,{signal,method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':String(csrf),...(expectedAdmin?{'X-Expected-Admin':expectedAdmin}:{}),...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})},body:JSON.stringify(body)},api);}catch(e){if(e instanceof AdminError&&e.status===403){csrf=undefined;if(attempt===0)continue;}throw e;}}}
export const readProfileReviews=(cursor?:string)=>locked(async()=>{try{return decodeProfileReviewPage(await request('profile-reviews'+(cursor?'?cursor='+encodeURIComponent(cursor):''),undefined,api));}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(0);}});
export const approveProfileReview=(id:string)=>locked(async()=>{try{await writeApi('profile-reviews/'+encodeURIComponent(id)+'/approve',{});return true;}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(0);}});
export const rejectProfileReview=(id:string,reason:string)=>locked(async()=>{try{await writeApi('profile-reviews/'+encodeURIComponent(id)+'/reject',{reason});return true;}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(0);}});

export function watchAdminIdentity(changed:()=>void){
  const storage=(event:StorageEvent)=>{if(event.key==='lumi-admin:identity-change'||event.key===null)changed();};window.addEventListener('storage',storage);
  let channel:BroadcastChannel|undefined;try{if(typeof BroadcastChannel!=='undefined'){channel=new BroadcastChannel('lumi-admin-identity-v1');channel.onmessage=event=>{if(event.data==='changed')changed();};}}catch{}
  return {announce(){try{channel?.postMessage('changed');}catch{}try{window.localStorage.setItem('lumi-admin:identity-change',crypto.randomUUID());}catch{}},close(){window.removeEventListener('storage',storage);channel?.close();}};
}

// S2-3: the expected login is a condition, never an authorisation source.
export const readPostReviews=(state:PostReviewState,login:string,cursor?:string)=>locked(async()=>{
 try{return decodePostReviewPage(await request('post-reviews?state='+encodeURIComponent(state)+(cursor?'&cursor='+encodeURIComponent(cursor):''),{headers:{'X-Expected-Admin':login}},api));}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(0);}
});
export const decidePostReview=(id:string,action:PostReviewAction,expectedVersion:number,reason:string,login:string)=>locked(async()=>{
 try{return decodePostReviewItem(await writeApi('post-reviews/'+encodeURIComponent(id)+'/'+action,{expectedVersion,reason},login));}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(0);}
});
export const readPostReviewImage=(id:string,login:string,signal:AbortSignal,position?:number)=>locked(async()=>{
 const response=await fetch(api+'post-reviews/'+encodeURIComponent(id)+(position===undefined?'/image':'/images/'+position),{credentials:'include',cache:'no-store',headers:{'X-Expected-Admin':login},signal});
 if(!response.ok)throw new AdminError(response.status);if(response.headers.get('content-type')?.split(';')[0]!=='image/webp')throw new AdminError(0);return response.blob();
});

export const readReportCases=(state:string,login:string,cursor?:string)=>locked(async()=>decodeAdminReportPage(await request('reports?state='+encodeURIComponent(state)+(cursor?'&cursor='+encodeURIComponent(cursor):''),{headers:{'X-Expected-Admin':login}},api)));
export const decideReportCase=(id:string,input:{expectedVersion:number;status:string;result:string},login:string)=>locked(async()=>decodeAdminReportCase(await writeApi('reports/'+encodeURIComponent(id)+'/decide',input,login)));
import {decodeRecommendationSettings,decodePublicQuestionDto} from '@lumi/contracts';
export const readRecommendation=(login:string)=>locked(async()=>decodeRecommendationSettings(await request('recommendation',{headers:{'X-Expected-Admin':login}},api)));
export const saveRecommendation=(body:unknown,login:string)=>locked(async()=>decodeRecommendationSettings(await writeApi('recommendation',body,login)));
export const previewRecommendedPost=(id:string,login:string)=>locked(async()=>decodePublicQuestionDto(await request('recommendation/preview/'+encodeURIComponent(id),{headers:{'X-Expected-Admin':login}},api)));
import {decodeCommentReviewPage,decodeCommentReviewItem} from '@lumi/contracts';
import {decodeAdminCommentAppeal,decodeAdminCommentAppealPage} from '@lumi/contracts';
import type {CommentAppeal,decodeCommentAppealDecision} from '@lumi/contracts';
export const readCommentAppealReviews=(state:CommentAppeal['status'],login:string,cursor?:string)=>locked(async()=>{try{return decodeAdminCommentAppealPage(await request('comment-appeals?'+new URLSearchParams({state,...cursor?{cursor}:{}}),{headers:{'X-Expected-Admin':login}},api));}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
export const decideCommentAppealReview=(id:string,input:ReturnType<typeof decodeCommentAppealDecision>,login:string)=>locked(async()=>{try{const result=decodeAdminCommentAppeal(await writeApi('comment-appeals/'+encodeURIComponent(id)+'/decide',input,login));if(result.appeal.id!==id||result.appeal.status!==(input.action==='uphold'?'UPHELD':'OVERTURNED')||result.review?.reason!==input.reason)throw new AdminError(0);return result;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
import type {CommentState} from '@lumi/contracts';
export const readCommentReviews=(state:CommentState,login:string,cursor?:string)=>locked(async()=>{try{return decodeCommentReviewPage(await request('comment-reviews?'+new URLSearchParams({state,...cursor?{cursor}:{}}),{headers:{'X-Expected-Admin':login}},api));}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(0);}});
export const decideCommentReview=(id:string,action:string,expectedVersion:number,reason:string,login:string)=>locked(async()=>{try{return decodeCommentReviewItem(await writeApi('comment-reviews/'+encodeURIComponent(id)+'/'+encodeURIComponent(action),{expectedVersion,reason},login));}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(0);}});

export const readCommunityEvents=(login:string,after?:string)=>locked(async()=>
  await request('events'+(after?'?after='+encodeURIComponent(after):''),
    {headers:{'X-Expected-Admin':login}},api) as {items:AdminCommunityEvent[];nextCursor:string|null});

export const saveCommunityEvent=(login:string,id:string,expectedVersion:number,draft:CommunityEventInput)=>locked(async()=>
  await writeApi('events/'+encodeURIComponent(id)+'/draft',{expectedVersion,draft},login) as AdminCommunityEvent);

export const publishCommunityEvent=(login:string,id:string,expectedVersion:number)=>locked(async()=>
  await writeApi('events/'+encodeURIComponent(id)+'/publish',{expectedVersion},login) as AdminCommunityEvent);

export const cancelCommunityEvent=(login:string,id:string,expectedVersion:number,reason:string)=>locked(async()=>
  await writeApi('events/'+encodeURIComponent(id)+'/cancel',{expectedVersion,reason},login) as AdminCommunityEvent);
import {decodeCatalogCandidatePage,decodeCatalogCandidateDetail} from '@lumi/contracts';
export const readCatalogCandidates=(login:string,q='',cursor?:string)=>locked(async()=>{try{return decodeCatalogCandidatePage(await request('catalog?'+new URLSearchParams({q,...cursor?{cursor}:{}}),{headers:{'X-Expected-Admin':login}},api));}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
export const readCatalogCandidate=(login:string,id:string,revision?:number)=>locked(async()=>{try{const item=decodeCatalogCandidateDetail(await request('catalog/'+encodeURIComponent(id)+(revision===undefined?'':'?revision='+revision),{headers:{'X-Expected-Admin':login}},api));if(item.entry.id!==id||revision!==undefined&&item.entry.revisionNo!==revision)throw new AdminError(0);return item;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
export const readCatalogHistory=(login:string,id:string,cursor?:string)=>locked(async()=>{try{const page=decodeCatalogCandidatePage(await request('catalog/'+encodeURIComponent(id)+'/revisions'+(cursor?'?'+new URLSearchParams({cursor}):''),{headers:{'X-Expected-Admin':login}},api));if(page.items.some((item,index)=>item.id!==id||index>0&&page.items[index-1]!.revisionNo<=item.revisionNo))throw new AdminError(0);return page;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});

export const readCommentReportCases=(state:string,login:string,cursor?:string)=>locked(async()=>decodeAdminCommentReportPage(await request('comment-report-cases?'+new URLSearchParams({state,...cursor?{cursor}:{}}),{headers:{'X-Expected-Admin':login}},api)));
export const decideCommentReportCase=(id:string,input:unknown,login:string)=>locked(async()=>decodeAdminCommentReportCase(await writeApi('comment-report-cases/'+encodeURIComponent(id)+'/decide',input,login)));
export const readLineupReportCases=(state:string,login:string,cursor?:string)=>locked(async()=>decodeAdminLineupReportPage(await request('lineup-report-cases?'+new URLSearchParams({state,...cursor?{cursor}:{}}),{headers:{'X-Expected-Admin':login}},api)));
export const decideLineupReportCase=(id:string,input:unknown,login:string)=>locked(async()=>decodeAdminLineupReportCase(await writeApi('lineup-report-cases/'+encodeURIComponent(id)+'/decide',input,login)));
export const readProfileReportCases=(state:string,login:string,cursor?:string)=>locked(async()=>decodeAdminProfileReportPage(await request('profile-report-cases?'+new URLSearchParams({state,...cursor?{cursor}:{}}),{headers:{'X-Expected-Admin':login}},api)));
export const decideProfileReportCase=(id:string,input:unknown,login:string)=>locked(async()=>decodeAdminProfileReportCase(await writeApi('profile-report-cases/'+encodeURIComponent(id)+'/decide',input,login)));
export const readAdminUsers=(login:string,options:{q?:string;status?:string;cursor?:string}={})=>locked(async()=>{
  const params=new URLSearchParams();
  if(options.q)params.set('q',options.q);
  if(options.status)params.set('status',options.status);
  if(options.cursor)params.set('cursor',options.cursor);
  const query=params.toString();
  return decodeAdminUserPage(await request('users'+(query?'?'+query:''),{headers:{'X-Expected-Admin':login}},api));
});
export const applyUserSanction=(userId:string,input:unknown,login:string)=>locked(async()=>decodeAdminUserSummary(await writeApi('users/'+encodeURIComponent(userId)+'/sanctions',input,login)));
export const liftUserSanction=(userId:string,sanctionId:string,input:unknown,login:string)=>locked(async()=>decodeAdminUserSummary(await writeApi('users/'+encodeURIComponent(userId)+'/sanctions/'+encodeURIComponent(sanctionId)+'/lift',input,login)));
import {decodeCatalogEditInput,decodeCatalogEditState,decodeCatalogEditSubmission} from '@lumi/contracts';
import type {CatalogEditInput} from '@lumi/contracts';
export const readCatalogEditState=(login:string,id:string)=>locked(async()=>{try{const state=decodeCatalogEditState(await request('catalog/'+encodeURIComponent(id)+'/edits',{headers:{'X-Expected-Admin':login}},api));if(state.latest&&state.latest.entryId!==id)throw new AdminError(0);return state;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
export const readCatalogEditVersion=(login:string,id:string,version:number)=>locked(async()=>{try{const row=decodeCatalogEditSubmission(await request('catalog/'+encodeURIComponent(id)+'/edits/'+version,{headers:{'X-Expected-Admin':login}},api));if(row.entryId!==id||row.version!==version)throw new AdminError(0);return row;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
export const submitCatalogEdit=(login:string,id:string,input:CatalogEditInput,key:string)=>locked(async()=>{try{const body=decodeCatalogEditInput(input),row=decodeCatalogEditSubmission(await writeApi('catalog/'+encodeURIComponent(id)+'/edits',body,login,key));if(row.entryId!==id||row.baseRevisionNo!==body.baseRevisionNo||row.version!==body.expectedVersion+1||JSON.stringify(row.fields)!==JSON.stringify(body.fields)||row.reason!==body.reason||row.evidenceUrl!==body.evidenceUrl)throw new AdminError(0);return row;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
import {decodeCatalogReviewInput,decodeCatalogReviewItem,decodeCatalogReviewPage} from '@lumi/contracts';
import type {CatalogReviewInput} from '@lumi/contracts';
export const readCatalogReviews=(login:string,state:'PENDING_REVIEW'|'DECIDED',cursor?:string)=>locked(async()=>{try{return decodeCatalogReviewPage(await request('catalog-edit-reviews?'+new URLSearchParams({state,...cursor?{cursor}:{}}),{headers:{'X-Expected-Admin':login}},api));}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
export const readCatalogReview=(login:string,id:string)=>locked(async()=>{try{const row=decodeCatalogReviewItem(await request('catalog-edit-reviews/'+encodeURIComponent(id),{headers:{'X-Expected-Admin':login}},api));if(row.submission.id!==id)throw new AdminError(0);return row;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
export const decideCatalogReview=(login:string,id:string,value:CatalogReviewInput)=>locked(async()=>{try{const input=decodeCatalogReviewInput(value),row=decodeCatalogReviewItem(await writeApi('catalog-edit-reviews/'+encodeURIComponent(id)+'/decide',input,login));if(row.submission.id!==id||row.submission.version!==input.expectedVersion||row.submission.baseRevisionNo!==input.baseRevisionNo||row.submission.review?.action!==input.action||row.submission.review?.reason!==input.reason||row.submission.review?.reviewedBy!==login)throw new AdminError(0);return row;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
import {decodeCatalogPublishInput,decodeCatalogPublicationState} from '@lumi/contracts';
import type {CatalogPublishInput} from '@lumi/contracts';
export const readCatalogPublication=(login:string,id:string)=>locked(async()=>{try{const state=decodeCatalogPublicationState(await request('catalog-edit-publications/'+encodeURIComponent(id),{headers:{'X-Expected-Admin':login}},api));if(state.submissionId!==id)throw new AdminError(0);return state;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
export const publishCatalogEdit=(login:string,id:string,value:CatalogPublishInput)=>locked(async()=>{try{const input=decodeCatalogPublishInput(value),state=decodeCatalogPublicationState(await writeApi('catalog-edit-publications/'+encodeURIComponent(id)+'/publish',input,login)),p=state.publication;if(state.submissionId!==id||!p||p.version!==input.expectedVersion||p.baseRevisionNo!==input.baseRevisionNo||p.previousPublicationId!==input.expectedPublicationId||p.reason!==input.reason||p.publishedBy!==login)throw new AdminError(0);return state;}catch(e){throw e instanceof AdminError?e:new AdminError(0);}});
export const readAdminHealthMetrics=(login:string,signal?:AbortSignal)=>locked(async()=>{
  signal?.throwIfAborted();
  return decodeAdminHealthMetrics(await request('metrics/health',{headers:{'X-Expected-Admin':login},signal},api));
});
