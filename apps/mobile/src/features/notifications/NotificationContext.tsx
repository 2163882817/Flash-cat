import {createContext,useContext,useEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {useAccount} from '../auth/AccountContext';
import {readNotificationSummary} from './notification-client';

const empty={count:null,revision:0,refresh:()=>{}};
const Context=createContext<{count:number|null;revision:number;refresh:()=>void}>(empty);
export const useNotifications=()=>useContext(Context);

export function NotificationProvider({children}:{children:ReactNode}){
 const {user,loading,generation,verificationError}=useAccount();
 return !user||loading||verificationError?<Context.Provider value={empty}>{children}</Context.Provider>
  :<Scope key={user.id+':'+generation} owner={user.id}>{children}</Scope>;
}

function Scope({owner,children}:{owner:string;children:ReactNode}){
 const [count,setCount]=useState<number|null>(null);
 const [revision,setRevision]=useState(0);
 const refresh=useRef<()=>void>(()=>{});

 useEffect(()=>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  let request:AbortController|undefined;
  let pageSuspended=false;
  function pause(){
   clearTimeout(timer);
   request?.abort();
   request=undefined;
  }
  async function poll(){
   if(request || pageSuspended || document.visibilityState!=='visible')return;
   clearTimeout(timer);
   const controller=new AbortController();
   request=controller;
   try{
    const result=await readNotificationSummary(owner,controller.signal);
    if(!controller.signal.aborted)setCount(result.unreadCount);
   }catch{
    if(!controller.signal.aborted)setCount(null);
   }finally{
    if(request===controller){
     request=undefined;
     if(document.visibilityState==='visible'){
      setRevision(value=>value+1);
      timer=setTimeout(()=>void poll(),30_000);
     }
    }
   }
  }
  const onVisibility=()=>{if(document.visibilityState==='visible')void poll();else pause();};
  const resume=()=>void poll();
  const onPageHide=()=>{pageSuspended=true;pause();};
  const onPageShow=()=>{pageSuspended=false;resume();};
  refresh.current=resume;
  document.addEventListener('visibilitychange',onVisibility);
  window.addEventListener('focus',resume);
  window.addEventListener('pageshow',onPageShow);
  window.addEventListener('pagehide',onPageHide);
  resume();
  return()=>{
   pause();
   document.removeEventListener('visibilitychange',onVisibility);
   window.removeEventListener('focus',resume);
   window.removeEventListener('pageshow',onPageShow);
   window.removeEventListener('pagehide',onPageHide);
  };
 },[owner]);

 return <Context.Provider value={{count,revision,refresh:()=>refresh.current()}}>{children}</Context.Provider>;
}
