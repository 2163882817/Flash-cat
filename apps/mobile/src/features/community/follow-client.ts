import {decodeFollowStatus,decodePublicQuestionPage,decodeFeedQuery} from '@lumi/contracts';
import type {FeedQuery} from '@lumi/contracts';
import {authenticatedWrite,AuthError,withAuthLock} from '../auth/auth-client';
export class FollowError extends Error {
 constructor(readonly status:number){super(status===401?'登录已失效，请重新登录。':status===412?'登录账号已变化，请重新确认登录后继续。':status===403?'当前无法关注这位玩家，请刷新核对后重试。':status===404?'这位玩家暂不可用，请刷新后重试。':status===400?'关注筛选或分页已失效，请从第一页重新浏览。':'关注请求暂未完成，请稍后重试。');}
}
async function read<T>(path:string,owner:string,decode:(value:unknown)=>T,signal?:AbortSignal){
 return withAuthLock(async()=>{
  try{const response=await fetch('/api/v1/me/'+path,{credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner},signal});
   if(!response.ok)throw new FollowError(response.status);return decode((await response.json()).data);
  }catch(e){throw e instanceof FollowError?e:new FollowError(0);}
 });
}
export const readFollowStatus=(target:string,owner:string,signal?:AbortSignal)=>read('follows/'+encodeURIComponent(target),owner,decodeFollowStatus,signal);
export async function changeFollow(target:string,following:boolean,owner:string){
 try{return decodeFollowStatus(await authenticatedWrite(following?'PUT':'DELETE','me/follows/'+encodeURIComponent(target),{},undefined,owner));}
 catch(e){throw new FollowError(e instanceof AuthError?e.status:0);}
}
export function readFollowingFeed(query:FeedQuery,owner:string,signal?:AbortSignal){
 return readPersonalFeed({...query,sort:'following'},owner,signal);
}
export function readPersonalFeed(query:FeedQuery,owner:string,signal?:AbortSignal){
 const input=decodeFeedQuery(query),params=new URLSearchParams();for(const [key,value] of Object.entries(input))params.set(key,value);
 return read('feed?'+params.toString(),owner,decodePublicQuestionPage,signal);
}
