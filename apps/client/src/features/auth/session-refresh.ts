import {AuthError,canRefreshAutomatically,refreshAccount} from './auth-client';
import type {Account} from './auth-client';

// Browsers without cross-tab locking keep the existing fixed-lifetime session;
// automatic racing refreshes must not revoke a legitimate shared cookie family.
export function watchSessionRefresh(updated:(user:Account)=>void,expired:()=>void,options:{immediate?:boolean}={}){
  if(!canRefreshAutomatically())return ()=>{};
  let stopped=false,running=false;
  const refresh=async()=>{
    if(stopped||running||document.visibilityState!=='visible')return;
    running=true;
    try{const result=await refreshAccount();if(!stopped)updated(result.user);}
    catch(error){if(!stopped&&error instanceof AuthError&&error.status===401){stop();expired();}}
    finally{running=false;}
  };
  const timer=setInterval(()=>void refresh(),15*60*1000);
  function stop(){stopped=true;clearInterval(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('focus',refresh);}
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('focus',refresh);
  if(options.immediate!==false)void refresh();
  return stop;
}
