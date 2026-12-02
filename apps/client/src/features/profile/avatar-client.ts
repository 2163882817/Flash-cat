import {decodeAvatarImage,decodeAvatarImageGrant} from '@lumi/contracts';
import {authenticatedWrite,AuthError,getAuthConfiguration,withAuthLock} from '../auth/auth-client';

export class AvatarImageError extends Error{
  constructor(readonly status:number){super(status===412?'登录账号已变化，请返回原账号后继续。':status===401?'登录已失效，请重新登录后重试。':status===413?'图片超过10 MB，请缩小后重新选择。':status===422?'图片真实格式或大小不符合要求，请转换为静态 JPEG、PNG 或 WebP。':status===429?'图片处理繁忙或上传次数过多，请稍后重试。':status===409?'上传授权已过期或图片尚未上传，请重试校验；仍失败时重新选择图片。':status===404?'图片已过期或不可查看，请重新选择。':status===403?'上传验证已过期，请刷新后重新选择图片。':'图片请求未完成，请选择重试或重新选择头像。');}
}
const converted=(error:unknown)=>error instanceof AvatarImageError?error:new AvatarImageError(error instanceof AuthError?error.status:0);
export async function grantAvatarImage(file:File,owner:string){
  try{return decodeAvatarImageGrant(await authenticatedWrite('POST','avatar-images',{purpose:'PROFILE_AVATAR',contentType:file.type,sizeBytes:file.size},undefined,owner));}catch(error){throw converted(error);}
}
export async function uploadAvatarImage(file:File,grant:ReturnType<typeof decodeAvatarImageGrant>,owner:string){
  try{
    const config=await getAuthConfiguration();
    return await withAuthLock(async()=>{
      const response=await fetch('/api/v1/avatar-images/'+encodeURIComponent(grant.mediaId)+'/bytes',{method:'PUT',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/octet-stream','X-CSRF-Token':config.csrfToken,'X-Expected-Account':owner,'X-Upload-Token':grant.uploadToken},body:file});
      if(!response.ok)throw new AvatarImageError(response.status);return decodeAvatarImage((await response.json()).data);
    });
  }catch(error){throw converted(error);}
}
export async function completeAvatarImage(id:string,owner:string){try{return decodeAvatarImage(await authenticatedWrite('POST','avatar-images/'+encodeURIComponent(id)+'/complete',{},undefined,owner));}catch(error){throw converted(error);}}
export async function readAvatarImage(id:string,owner:string){
  try{return await withAuthLock(async()=>{const response=await fetch('/api/v1/avatar-images/'+encodeURIComponent(id),{credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner}});if(!response.ok)throw new AvatarImageError(response.status);return decodeAvatarImage((await response.json()).data);});}catch(error){throw converted(error);}
}
export async function readAvatarImagePreview(id:string,owner:string,signal:AbortSignal){
  return withAuthLock(async()=>{const response=await fetch('/api/v1/avatar-images/'+encodeURIComponent(id)+'/preview',{credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner},signal});if(!response.ok)throw new AvatarImageError(response.status);if(response.headers.get('content-type')?.split(';')[0]!=='image/webp')throw new AvatarImageError(0);return response.blob();});
}
