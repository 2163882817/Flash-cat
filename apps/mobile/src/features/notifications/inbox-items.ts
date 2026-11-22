import type {decodeNotification} from '@lumi/contracts';

type Item=ReturnType<typeof decodeNotification>;

export function mergeInboxItems(previous:Item[],received:Item[],refreshedIds:string[]=[]):Item[] {
 const refreshed=new Set([...refreshedIds,...received.map(row=>row.id)]);
 const merged=new Map<string,Item>();
 for(const item of [...previous.filter(row=>!refreshed.has(row.id)),...received]){
  const key=item.syncKey??item.id;
  const current=merged.get(key);
  if(!current?.syncPosition || !item.syncPosition || BigInt(item.syncPosition)>=BigInt(current.syncPosition)){
   merged.set(key,item);
  }
 }
 return [...merged.values()].sort((a,b)=>{
  if(!a.syncPosition || !b.syncPosition)return b.createdAt.localeCompare(a.createdAt);
  const left=BigInt(a.syncPosition),right=BigInt(b.syncPosition);
  return left===right?0:left>right?-1:1;
 });
}
