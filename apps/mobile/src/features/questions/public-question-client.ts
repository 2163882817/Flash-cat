import {decodePublicQuestionDto,decodePublicQuestionPage,decodeFeedQuery} from '@lumi/contracts';
import type {FeedQuery} from '@lumi/contracts';
export class PublicQuestionError extends Error{constructor(readonly status:number){super(status===404?'这篇内容暂时无法查看，可能尚未公开、已失效，或链接有误。':status===400?'筛选、分页或推荐规则已更新，请从第一页重新浏览。':'暂时无法读取公开分享，请稍后重试。');}}
async function read<T>(path:string,decode:(input:unknown)=>T,signal?:AbortSignal):Promise<T>{
 try{const response=await fetch('/api/v1/posts'+path,{cache:'no-store',credentials:'omit',signal});
  if(!response.ok)throw new PublicQuestionError(response.status);return decode((await response.json()).data);
 }catch(error){throw error instanceof PublicQuestionError?error:new PublicQuestionError(0);}
}
export const readPublicQuestions=(cursor?:string,signal?:AbortSignal)=>read(cursor?'?cursor='+encodeURIComponent(cursor):'',decodePublicQuestionPage,signal);
export function readPublicFeed(query:FeedQuery,signal?:AbortSignal){
 const input=decodeFeedQuery(query),params=new URLSearchParams();
 for(const [key,value] of Object.entries(input))params.set(key,value);
 return read('?'+params.toString(),decodePublicQuestionPage,signal);
}
export async function readPublicQuestion(id:string,signal?:AbortSignal){
 const post=await read('/'+encodeURIComponent(id),decodePublicQuestionDto,signal);if(post.id!==id)throw new PublicQuestionError(0);return post;
}
