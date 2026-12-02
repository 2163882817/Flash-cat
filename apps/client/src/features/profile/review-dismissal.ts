// A UI acknowledgement only: keep review text and profile fields out of storage.
const prefix='lumi:profile-rejection-dismissed:';
const changed='lumi-profile-rejection-dismissed';
const key=(owner:string,reviewedAt:string)=>prefix+owner+':'+reviewedAt;
export function isReviewDismissed(owner:string,reviewedAt:string):boolean{
 try{return window.localStorage.getItem(key(owner,reviewedAt))==='1';}catch{return false;}
}
export function dismissReview(owner:string,reviewedAt:string):boolean{
 try{window.localStorage.setItem(key(owner,reviewedAt),'1');window.dispatchEvent(new Event(changed));return true;}catch{return false;}
}
export function watchReviewDismissal(owner:string,listener:()=>void){
 const storage=(event:StorageEvent)=>{if(event.key===null||event.key.startsWith(prefix+owner+':'))listener();};
 window.addEventListener('storage',storage);window.addEventListener(changed,listener);
 return()=>{window.removeEventListener('storage',storage);window.removeEventListener(changed,listener);};
}
