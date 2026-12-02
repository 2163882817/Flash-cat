import {decodeQuestionImage,decodeQuestionImageGrant} from '@lumi/contracts';
import {authenticatedWrite,AuthError,getAuthConfiguration,withAuthLock} from '../auth/auth-client';

export class QuestionImageError extends Error{
  constructor(readonly status:number){super(status===412?'登录账号已变化，请返回原账号后继续。':status===401?'登录已失效，请重新登录后重试。':status===413?'图片超过10 MB，请缩小后重新选择。':status===422?'图片真实格式或大小不符合要求，请转换为静态 JPEG、PNG 或 WebP。':status===429?'图片处理繁忙或上传次数过多，请稍后重试。':status===409?'上传授权已过期或图片尚未上传，请重试校验；仍失败时重新选择图片。':status===404?'图片已过期或不可查看，请重新选择。':status===403?'上传验证已过期，请刷新后重新选择图片。':'图片请求未完成，文字已保留，可重试或移除配图。');}
}
const converted=(error:unknown)=>error instanceof QuestionImageError?error:new QuestionImageError(error instanceof AuthError?error.status:0);
export async function grantQuestionImage(file:File,owner:string){
  try{return decodeQuestionImageGrant(await authenticatedWrite('POST','question-images',{purpose:'POST_IMAGE',contentType:file.type,sizeBytes:file.size},undefined,owner));}catch(error){throw converted(error);}
}
export async function uploadQuestionImage(file:File,grant:ReturnType<typeof decodeQuestionImageGrant>,owner:string){
  try{
    const config=await getAuthConfiguration();
    return await withAuthLock(async()=>{
      const response=await fetch('/api/v1/question-images/'+encodeURIComponent(grant.mediaId)+'/bytes',{method:'PUT',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/octet-stream','X-CSRF-Token':config.csrfToken,'X-Expected-Account':owner,'X-Upload-Token':grant.uploadToken},body:file});
      if(!response.ok)throw new QuestionImageError(response.status);return decodeQuestionImage((await response.json()).data);
    });
  }catch(error){throw converted(error);}
}
export async function completeQuestionImage(id:string,owner:string){try{return decodeQuestionImage(await authenticatedWrite('POST','question-images/'+encodeURIComponent(id)+'/complete',{},undefined,owner));}catch(error){throw converted(error);}}
export async function readQuestionImage(id:string,owner:string){
  try{return await withAuthLock(async()=>{const response=await fetch('/api/v1/question-images/'+encodeURIComponent(id),{credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner}});if(!response.ok)throw new QuestionImageError(response.status);return decodeQuestionImage((await response.json()).data);});}catch(error){throw converted(error);}
}
export async function readQuestionImagePreview(id:string,owner:string,signal:AbortSignal){
  return withAuthLock(async()=>{const response=await fetch('/api/v1/question-images/'+encodeURIComponent(id)+'/preview',{credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner},signal});if(!response.ok)throw new QuestionImageError(response.status);if(response.headers.get('content-type')?.split(';')[0]!=='image/webp')throw new QuestionImageError(0);return response.blob();});
}
