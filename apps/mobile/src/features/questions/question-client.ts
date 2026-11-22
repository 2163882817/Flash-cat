import {decodeQuestionAvailability,decodeQuestionDto,decodeQuestionPage,formatIfMatch} from '@lumi/contracts';
import type {QuestionInput} from '@lumi/contracts';
import {authenticatedWrite,AuthError,withAuthLock} from '../auth/auth-client';
export class QuestionError extends Error{
  constructor(readonly status:number){super(status===412?'登录账号已变化，请重新登录原账号后继续；原账号草稿仍保留。':status===401?'登录已失效，请重新登录后继续。':status===400?'请按分享类型检查必填字段、字数、配图和提交信息。':status===403?'页面验证已过期，请刷新后重试。':status===404?'帖子不存在或暂不可查看。':status===409?'这次提交可能已经成功，请先查看“我的创作”核对。':status===422?'分类、关联资料、配图或修订内容未通过校验。请重新核对可选分类，移除停用或未知项，检查关联资料是否已发布及配图是否可用；修订需有实际改动。':status===413?'提交内容过大，请减少文字后重试。':'暂时无法完成创作请求，请稍后重试。');}
}
async function read<T>(path:string,decode:(value:unknown)=>T,expectedOwner?:string):Promise<T>{
  return withAuthLock(async()=>{try{const response=await fetch('/api/v1/me/questions'+path,{credentials:'include',cache:'no-store',...(expectedOwner?{headers:{'X-Expected-Account':expectedOwner}}:{})});if(!response.ok)throw new QuestionError(response.status);return decode((await response.json()).data);}catch(e){throw e instanceof QuestionError?e:new QuestionError(0);}});
}
export const readQuestionAvailability=(id:string,expectedOwner:string)=>read('/'+encodeURIComponent(id)+'/status',decodeQuestionAvailability,expectedOwner);
export const readQuestion=(id:string,expectedOwner?:string)=>read('/'+encodeURIComponent(id),decodeQuestionDto,expectedOwner);
export const readQuestions=(cursor?:string,expectedOwner?:string)=>read(cursor?'?cursor='+encodeURIComponent(cursor):'',decodeQuestionPage,expectedOwner);
export async function submitQuestion(input:QuestionInput,key:string,expectedOwner:string){try{return decodeQuestionDto(await authenticatedWrite('POST','questions',input,key,expectedOwner));}catch(e){throw new QuestionError(e instanceof AuthError?e.status:0);}}

export async function submitQuestionRevision(id:string,input:{title:string;body:string;version:string},key:string,revision:number,owner:string){
 try{return decodeQuestionDto(await authenticatedWrite('POST','me/questions/'+encodeURIComponent(id)+'/revisions',input,key,owner,formatIfMatch(revision)));}
 catch(e){if(e instanceof AuthError&&e.status===422)throw Error('修改内容与当前修订相同，无需再次提交。');throw new QuestionError(e instanceof AuthError?e.status:0);}
}

export async function submitCommunityPost(input:import('@lumi/contracts').CommunityPostInput,key:string,owner:string,draft?:import('@lumi/contracts').DraftCondition){try{return decodeQuestionDto(await authenticatedWrite('POST','posts',input,key,owner,undefined,{draft}));}catch(e){throw new QuestionError(e instanceof AuthError?e.status:0);}}
export async function submitCommunityPostRevision(id:string,input:import('@lumi/contracts').CommunityPostContent,key:string,revision:number,owner:string,draft?:import('@lumi/contracts').DraftCondition){try{return decodeQuestionDto(await authenticatedWrite('POST','me/posts/'+encodeURIComponent(id)+'/revisions',input,key,owner,formatIfMatch(revision),{draft}));}catch(e){throw new QuestionError(e instanceof AuthError?e.status:0);}}
