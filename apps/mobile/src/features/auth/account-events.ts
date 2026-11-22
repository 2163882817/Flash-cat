export const ACCOUNT_CHANGE_KEY='lumi-camp:identity-change:v1';
// A notification only: never store an account, email, token, or draft here.
export function watchAccountChanges(changed:()=>void){
  const onStorage=(event:StorageEvent)=>{if(event.key===ACCOUNT_CHANGE_KEY||event.key===null)changed();};
  window.addEventListener('storage',onStorage);
  let channel:BroadcastChannel|undefined;
  try{if(typeof BroadcastChannel!=='undefined'){channel=new BroadcastChannel('lumi-account-change-v1');channel.onmessage=event=>{if(event.data==='changed')changed();};}}catch{/* Storage events remain available. */}
  return {
    announce(){try{channel?.postMessage('changed');}catch{}try{window.localStorage.setItem(ACCOUNT_CHANGE_KEY,crypto.randomUUID());}catch{/* Foreground session checks still verify identity. */}},
    close(){window.removeEventListener('storage',onStorage);channel?.close();},
  };
}
