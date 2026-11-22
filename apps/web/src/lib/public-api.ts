import {decodeObjectId,decodePublicQuestionDto,decodePublicQuestionPage} from '@lumi/contracts';
export class PublicReadingError extends Error{constructor(){super('公开阅读服务暂时不可用');}}
export function publicApiOrigin(raw:string|undefined=process.env.LUMI_PUBLIC_API_ORIGIN){
 try{const url=new URL(raw??'http://127.0.0.1:4002');
  if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error();
  return url.origin;
 }catch{throw new PublicReadingError();}
}
export async function fetchPublic(path:string){
 try{return await fetch(publicApiOrigin()+'/api/v1/posts'+path,{cache:'no-store',credentials:'omit',redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(5000)});}
 catch{throw new PublicReadingError();}
}
export async function fetchPublicQuestion(rawId:string){
 let id:string;try{id=decodeObjectId(rawId);}catch{return null;}
 const response=await fetchPublic('/'+id);if(response.status===404)return null;
 if(!response.ok)throw new PublicReadingError();
 try{const post=decodePublicQuestionDto((await response.json()).data);if(post.id!==id)throw Error();return post;}catch{throw new PublicReadingError();}
}
export async function fetchPublicQuestions(cursor?:string){
 const response=await fetchPublic(cursor?'?cursor='+encodeURIComponent(cursor):'');if(!response.ok)throw new PublicReadingError();
 try{return decodePublicQuestionPage((await response.json()).data);}catch{throw new PublicReadingError();}
}

export function communityOrigin(){const raw=process.env.LUMI_COMMUNITY_ORIGIN??'http://127.0.0.1:5173';return publicApiOrigin(raw);}
