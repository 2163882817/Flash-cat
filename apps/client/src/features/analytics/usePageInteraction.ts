import {useEffect} from 'react';
import {useLocation} from 'react-router-dom';
import type {ClientInteractionInput} from '@lumi/contracts';
import {useAccount} from '../auth/AccountContext';
import {sendClientInteraction} from './client-interaction-client';
const entries=new Map<string,{eventId:string;done:boolean}>();let activeScope='';
// Memory only; no URL, search text, localStorage or anonymous identifier is retained.
export function usePageInteraction(kind:ClientInteractionInput['kind'],ready:boolean,postId?:string){
 const {user,generation,loading,verificationError}=useAccount(),location=useLocation(),owner=user?.id,scope=(owner??'guest')+':'+generation;
 useEffect(()=>{
  if(activeScope!==scope){entries.clear();activeScope=scope;}
  if(!owner||loading||verificationError||!ready||(kind==='POST_VIEWED'&&!postId))return;
  const key=[scope,location.key,kind,postId??''].join(':');let entry=entries.get(key);
  if(!entry){entry={eventId:crypto.randomUUID(),done:false};entries.set(key,entry);while(entries.size>128)entries.delete(entries.keys().next().value!);}
  if(entry.done)return;const current=entry,abort=new AbortController();
  const input:ClientInteractionInput=kind==='POST_VIEWED'?{eventId:current.eventId,kind,postId:postId!}:{eventId:current.eventId,kind};
  void sendClientInteraction(input,owner,abort.signal).then(()=>{if(!abort.signal.aborted&&activeScope===scope)current.done=true;}).catch(()=>{});
  return()=>abort.abort();
 },[owner,generation,loading,verificationError,scope,location.key,kind,postId,ready]);
}
