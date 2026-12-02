import {decodeQuestionRevisionDraft} from '../lib/question-revision-draft';
import type {QuestionRevisionDraft} from '../lib/question-revision-draft';
import {decodeObjectId} from '@lumi/contracts';
import {initialState} from '../data';
import type {CampState} from '../data';
import {decodeState} from '../lib/camp';
import {decodeDemoDraft} from '../lib/demo-draft';
import type {DemoDraft} from '../lib/demo-draft';
import {decodeQuestionDraft,emptyQuestionDraft} from '../lib/question-draft';
import type {QuestionDraft} from '../lib/question-draft';
import {createDemoCampAdapter,DEMO_DRAFT_KEY} from './demo-camp';
import type {DemoCampAdapter,DemoStorage,DemoReadResult,DemoWriteResult} from './demo-camp';

export const accountCacheKey=(id:string)=>'lumi-camp:account-cache:v1:'+decodeObjectId(id);
export const accountDraftKey=(id:string)=>'lumi-camp:account-draft:v1:'+decodeObjectId(id);
export const accountRevisionDraftKey=(id:string,postId:string)=>'lumi-camp:question-revision-draft:v1:'+decodeObjectId(id)+':'+decodeObjectId(postId);
export const accountPostDraftKey=(id:string)=>'lumi-camp:post-draft:v1:'+decodeObjectId(id);
export const accountQuestionDraftKey=(id:string)=>'lumi-camp:question-draft:v1:'+decodeObjectId(id);
export const hasDraftContent=(draft:DemoDraft)=>!!(draft.title.trim()||draft.body.trim()||draft.tags.trim()||draft.images.length);
type Owner={id:string;nickname:string};
const empty=(owner:Owner):CampState=>({...initialState(),nickname:owner.nickname,notifications:[]});
const failedRead=<T>(value:T):DemoReadResult<T>=>({ok:false,code:'DEMO_READ_FAILED',value});

// Account-local data is an offline UI store, not an authorization API or cloud sync.
// Handles are revocable so stale timers/image promises cannot write after a switch.
export function createAccountCampStore(getStorage:()=>DemoStorage){
  const guest=createDemoCampAdapter(getStorage);
  let sequence=0,current:DemoCampAdapter|undefined,currentOwner:Owner|null=null;
  let callbacks=new Set<()=>void>(),callbackFailure=false;
  const failedDrafts=new Map<string,DemoDraft>(),pendingCleanup=new Set<string>();
  const failedRevisions=new Map<string,QuestionRevisionDraft>();
  const failedPosts=new Map<string,QuestionDraft>();
  const failedQuestions=new Map<string,QuestionDraft>();
  function clean(){for(const key of pendingCleanup){try{getStorage().removeItem(key);pendingCleanup.delete(key);}catch{/* Keep for retry and expose the warning. */}}}
  function leave(){
    for(const save of callbacks){try{save();}catch{callbackFailure=true;}}
    callbacks=new Set();
    if(currentOwner)pendingCleanup.add(accountCacheKey(currentOwner.id));
    current=undefined;currentOwner=null;sequence++;clean();
  }
  function activate(owner:Owner|null):DemoCampAdapter{
    if(owner)decodeObjectId(owner.id);
    if(current&&owner?.id===currentOwner?.id){currentOwner=owner;return current;}
    leave();currentOwner=owner;
    if(!owner){current=guest;return guest;}
    const cache=accountCacheKey(owner.id),draftKey=accountDraftKey(owner.id),listeners=callbacks;
    let adapter:DemoCampAdapter;
    const active=()=>current===adapter;
    const identity=()=>currentOwner??owner;
    const write=(key:string,value:unknown):DemoWriteResult=>{
      if(!active())return {ok:false,code:'DEMO_WRITE_FAILED'};
      try{getStorage().setItem(key,JSON.stringify(value));return {ok:true};}catch{return {ok:false,code:'DEMO_WRITE_FAILED'};}
    };
    adapter={mode:'account-local',scopeKey:owner.id+':'+sequence,isActive:active,
      loadRevisionDraft(postId){
        if(!active())return failedRead(null);
        try{const key=accountRevisionDraftKey(owner.id,postId);if(failedRevisions.has(key))return failedRead(failedRevisions.get(key)!);const value=decodeQuestionRevisionDraft(getStorage().getItem(key));if(value&&value.postId!==postId)return failedRead(null);return {ok:true,value};}catch{return failedRead(null);}
      },
      saveRevisionDraft(value){if(!active())return {ok:false,code:'DEMO_WRITE_FAILED'};try{const key=accountRevisionDraftKey(owner.id,value.postId),result=write(key,value);if(result.ok)failedRevisions.delete(key);else failedRevisions.set(key,value);return result;}catch{return {ok:false,code:'DEMO_WRITE_FAILED'};}},
      clearRevisionDraft(postId){if(!active())return {ok:false,code:'DEMO_REMOVE_FAILED'};try{const key=accountRevisionDraftKey(owner.id,postId);getStorage().removeItem(key);failedRevisions.delete(key);return {ok:true};}catch{return {ok:false,code:'DEMO_REMOVE_FAILED'};}},
      loadPostDraft(){if(!active())return failedRead(emptyQuestionDraft());if(failedPosts.has(owner.id))return failedRead(failedPosts.get(owner.id)!);try{return {ok:true,value:decodeQuestionDraft(getStorage().getItem(accountPostDraftKey(owner.id)))};}catch{return failedRead(emptyQuestionDraft());}},
      savePostDraft(value){const result=write(accountPostDraftKey(owner.id),value);if(active()){if(result.ok)failedPosts.delete(owner.id);else failedPosts.set(owner.id,value);}return result;},
      clearPostDraft(){if(!active())return {ok:false,code:'DEMO_REMOVE_FAILED'};try{getStorage().removeItem(accountPostDraftKey(owner.id));failedPosts.delete(owner.id);return {ok:true};}catch{return {ok:false,code:'DEMO_REMOVE_FAILED'};}},
      loadQuestionDraft(){
        if(!active())return failedRead(emptyQuestionDraft());
        if(failedQuestions.has(owner.id))return failedRead(failedQuestions.get(owner.id)!);
        try{return {ok:true,value:decodeQuestionDraft(getStorage().getItem(accountQuestionDraftKey(owner.id)))};}catch{return failedRead(emptyQuestionDraft());}
      },
      saveQuestionDraft(value){const result=write(accountQuestionDraftKey(owner.id),value);if(active()){if(result.ok)failedQuestions.delete(owner.id);else failedQuestions.set(owner.id,value);}return result;},
      clearQuestionDraft(){if(!active())return {ok:false,code:'DEMO_REMOVE_FAILED'};try{getStorage().removeItem(accountQuestionDraftKey(owner.id));failedQuestions.delete(owner.id);return {ok:true};}catch{return {ok:false,code:'DEMO_REMOVE_FAILED'};}},
      onDeactivate(save){listeners.add(save);return()=>{listeners.delete(save);};},
      loadState(){
        const fallback=empty(identity());if(!active())return failedRead(fallback);
        try{
          const raw=getStorage().getItem(cache);if(!raw)return {ok:true,value:fallback};
          const value=JSON.parse(raw);if(!value||value.version!==1)return failedRead(fallback);
          return {ok:true,value:{...decodeState(JSON.stringify({...value,notifications:value.notifications??[]})),nickname:identity().nickname}};
        }catch{return failedRead(fallback);}
      },
      saveState(value){return write(cache,{...value,nickname:identity().nickname});},
      loadDraft(options={}){
        if(!active())return failedRead(decodeDemoDraft(null,options));
        if(failedDrafts.has(owner.id))return failedRead(decodeDemoDraft(JSON.stringify(failedDrafts.get(owner.id)),options));
        try{return {ok:true,value:decodeDemoDraft(getStorage().getItem(draftKey),options)};}catch{return failedRead(decodeDemoDraft(null,options));}
      },
      saveDraft(value){const result=write(draftKey,value);if(active()){if(result.ok)failedDrafts.delete(owner.id);else failedDrafts.set(owner.id,value);}return result;},
      clearDraft(){if(!active())return {ok:false,code:'DEMO_REMOVE_FAILED'};try{getStorage().removeItem(draftKey);failedDrafts.delete(owner.id);return {ok:true};}catch{return {ok:false,code:'DEMO_REMOVE_FAILED'};}},
      hasGuestDraft(){if(!active())return false;try{return hasDraftContent(decodeDemoDraft(getStorage().getItem(DEMO_DRAFT_KEY)));}catch{return false;}},
      importGuestDraft(){
        const fallback=decodeDemoDraft(null);if(!active())return failedRead(fallback);
        try{
          // Never overwrite a saved account draft or an unsaved recovery copy.
          if(failedDrafts.has(owner.id)||hasDraftContent(decodeDemoDraft(getStorage().getItem(draftKey))))return failedRead(fallback);
          const value=decodeDemoDraft(getStorage().getItem(DEMO_DRAFT_KEY));if(!hasDraftContent(value))return failedRead(fallback);
          const result=write(draftKey,value);return result.ok?{ok:true,value}:failedRead(fallback);
        }catch{return failedRead(fallback);}
      },
    };
    current=adapter;return adapter;
  }
  return {guest,activate,
    // Hide and revoke the current store while an external identity change is checked.
    suspend:leave,
    get warning(){return callbackFailure||pendingCleanup.size>0||failedDrafts.size>0||failedQuestions.size>0||failedRevisions.size>0||failedPosts.size>0;},
  };
}
export type AccountCampStore=ReturnType<typeof createAccountCampStore>;
