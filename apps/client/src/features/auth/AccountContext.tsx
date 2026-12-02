import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {authPost,readAccount} from './auth-client';
import {watchSessionRefresh} from './session-refresh';
import {watchAccountChanges} from './account-events';
import type {Account} from './auth-client';
import type {AccountCampStore} from '../../adapters/account-camp';
import type {DemoCampAdapter} from '../../adapters/demo-camp';
interface AccountView{user:Account|null;loading:boolean;generation:number;persistence?:DemoCampAdapter;verificationError:boolean}
const AccountContext=createContext<AccountView&{setAccount:(user:Account|null)=>void;logout:()=>Promise<void>;retry:()=>void;storageWarning:boolean}>({user:null,loading:true,generation:0,verificationError:false,setAccount:()=>{},logout:async()=>{},retry:()=>{},storageWarning:false});
export const useAccount=()=>useContext(AccountContext);
export function AccountProvider({children,store}:{children:ReactNode;store:AccountCampStore}){
  const [view,setView]=useState<AccountView>({user:null,loading:true,generation:0,verificationError:false});
  const revision=useRef(0),mounted=useRef(false),owner=useRef<Account|null>(null),events=useRef<ReturnType<typeof watchAccountChanges>|null>(null);
  const identityEpoch=useRef(0);
  const apply=useCallback((user:Account|null,broadcast:boolean)=>{
    if(!mounted.current)return;
    const changed=owner.current?.id!==user?.id;const persistence=store.activate(user);if(changed)identityEpoch.current++;
    revision.current++;owner.current=user;
    setView(previous=>({user,loading:false,verificationError:false,persistence,generation:previous.generation+(changed?1:0)}));
    if(changed&&broadcast)events.current?.announce();
  },[store]);
  const setAccount=useCallback((user:Account|null)=>apply(user,true),[apply]);
  const verify=useCallback(async(hide:boolean)=>{
    if(!mounted.current)return;
    const ticket=++revision.current;
    if(hide){identityEpoch.current++;store.suspend();owner.current=null;setView(previous=>({...previous,user:null,loading:true,persistence:undefined,generation:previous.generation+1}));}
    try{const result=await readAccount();if(mounted.current&&revision.current===ticket)apply(result.user,false);}
    catch{if(mounted.current&&revision.current===ticket){identityEpoch.current++;store.suspend();owner.current=null;setView(previous=>({user:null,loading:false,verificationError:true,persistence:store.activate(null),generation:previous.generation+1}));}}
  },[store,apply]);
  useEffect(()=>{
    mounted.current=true;events.current=watchAccountChanges(()=>void verify(true));
    const focus=()=>{if(document.visibilityState==='visible')void verify(false);};
    const restored=(event:PageTransitionEvent)=>{if(event.persisted)void verify(true);};
    window.addEventListener('pageshow',restored);
    window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);void verify(true);
    return()=>{mounted.current=false;revision.current++;identityEpoch.current++;events.current?.close();events.current=null;window.removeEventListener('pageshow',restored);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus);store.suspend();};
  },[verify,store]);
  // Initial/synchronised identity was just read from the server. Rotating again on
  // every mount can lose a fresh cookie if navigation cancels that response.
  useEffect(()=>{if(!view.user?.id||view.loading)return;const epoch=identityEpoch.current;return watchSessionRefresh(user=>{if(identityEpoch.current===epoch)apply(user,false);},()=>{if(identityEpoch.current===epoch)setAccount(null);},{immediate:false});},[view.user?.id,view.loading,apply,setAccount]);
  return <AccountContext.Provider value={{...view,setAccount,retry:()=>void verify(true),storageWarning:store.warning,logout:async()=>{await authPost('logout',{});setAccount(null);}}}>{children}</AccountContext.Provider>;
}
