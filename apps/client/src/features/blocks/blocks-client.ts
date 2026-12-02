import {decodeBlockPage,decodeBlockStatus} from '@lumi/contracts';
import {authenticatedWrite,AuthError,withAuthLock} from '../auth/auth-client';
export class BlockError extends Error{
  constructor(readonly status:number){super(status===401?'登录已失效，请重新登录。':status===404?'这位玩家暂不可用，请刷新后重试。':'暂时无法处理拉黑名单，请稍后重试。');}
}
async function read<T>(path:string,decode:(value:unknown)=>T):Promise<T>{
  try{
    const response=await fetch('/api/v1/me/blocks'+path,{credentials:'include',cache:'no-store'});
    if(!response.ok)throw new BlockError(response.status);
    return decode((await response.json()).data);
  }catch(e){if(e instanceof BlockError)throw e;throw new BlockError(0);}
}
export const readBlocks=(cursor?:string)=>withAuthLock(()=>read(cursor?'?cursor='+encodeURIComponent(cursor):'',decodeBlockPage));
export const readOwnBlock=(userId:string)=>withAuthLock(()=>read('/'+encodeURIComponent(userId),decodeBlockStatus));
export async function changeBlock(userId:string,blocked:boolean){
  try{return decodeBlockStatus(await authenticatedWrite(blocked?'PUT':'DELETE','me/blocks/'+encodeURIComponent(userId),{}));}
  catch(e){throw new BlockError(e instanceof AuthError?e.status:0);}
}
