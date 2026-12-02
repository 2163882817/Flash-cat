import {decodePrivateProfile,decodeProfileReviewStatus,decodePublicProfile} from '@lumi/contracts';
import {authenticatedWrite,AuthError,withAuthLock} from '../auth/auth-client';

export class ProfileReadError extends Error{
  constructor(readonly status:number){super(status===401?'登录已失效，请重新登录。':status===404?'这份资料暂不可用。':'暂时无法读取资料，请稍后重试。');}
}
export class ProfileUpdateError extends Error{
  constructor(readonly status:number){super(status===400?'头像、昵称或简介未通过校验，或与当前公开资料相同。':status===401?'登录已失效，请重新登录。':status===403?'页面验证已过期，请刷新后重试。':'暂时无法提交资料修改，请稍后重试。');}
}
async function read<T>(path:string,privateRead:boolean,decode:(value:unknown)=>T):Promise<T>{
  let response:Response;
  try{response=await fetch('/api/v1/'+path,{credentials:privateRead?'include':'omit',cache:'no-store'});}catch{throw new ProfileReadError(0);}
  if(!response.ok)throw new ProfileReadError(response.status);
  try{const envelope=await response.json();return decode(envelope.data);}catch{throw new ProfileReadError(0);}
}
export const readOwnProfile=()=>withAuthLock(()=>read('me/profile',true,decodePrivateProfile));
export const readOwnReviewStatus=()=>withAuthLock(()=>read('me/profile/review',true,decodeProfileReviewStatus));
export const readPublicProfile=(userId:string)=>read('users/'+encodeURIComponent(userId),false,decodePublicProfile);
export interface ProfileUpdateInput{nickname:string;bio:string;avatarMediaId?:string|null;owner?:string}
export async function updateOwnProfile(input:ProfileUpdateInput){
  try{
    const data=await authenticatedWrite<unknown>('PUT','me/profile',{nickname:input.nickname,bio:input.bio,...(input.avatarMediaId===undefined?{}:{avatarMediaId:input.avatarMediaId})},undefined,input.owner);
    return decodePrivateProfile(data);
  }catch(e){throw new ProfileUpdateError(e instanceof AuthError?e.status:0);}
}
