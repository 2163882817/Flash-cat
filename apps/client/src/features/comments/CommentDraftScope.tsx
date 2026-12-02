import {createContext,useContext,useMemo,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {useAccount} from '../auth/AccountContext';
export interface CommentEditorDraft {body:string;mediaIds?:string[];key:string;attemptedAt:number|null;parentId?:string;rootId?:string|null}
export function createCommentDraftMemory(){
 const values=new Map<string,CommentEditorDraft>();
 return {read:(key:string)=>{const value=values.get(key);return value?{...value}:undefined;},save:(key:string,value:CommentEditorDraft)=>{if(!value.body&&!value.mediaIds?.length){values.delete(key);return;}if(value.body.length>4000)return;values.delete(key);values.set(key,{...value});while(values.size>20)values.delete(values.keys().next().value!);},remove:(key:string)=>{values.delete(key);}};
}
type Scope={read:(postId:string)=>CommentEditorDraft|undefined;save:(postId:string,value:CommentEditorDraft)=>void;remove:(postId:string)=>void};
const Context=createContext<Scope>({read:()=>undefined,save:()=>{},remove:()=>{}});
export const useCommentDrafts=()=>useContext(Context);
// Lives outside CampApp's keyed account generation. Only the verified active
// account can access its drafts; revoked handles cannot save late responses.
export function CommentDraftScope({children}:{children:ReactNode}){
 const {user,loading,generation}=useAccount(),[memory]=useState(createCommentDraftMemory),token=(loading?'':user?.id??'')+':'+generation,current=useRef(token);current.current=token;
 const scope=useMemo<Scope>(()=>{const owner=!loading?user?.id:undefined,active=()=>!!owner&&current.current===token,key=(postId:string)=>owner+':'+postId;return {read:postId=>active()?memory.read(key(postId)):undefined,save:(postId,value)=>{if(active())memory.save(key(postId),value);},remove:postId=>{if(active())memory.remove(key(postId));}};},[token,memory,user?.id,loading]);
 return <Context.Provider value={scope}>{children}</Context.Provider>;
}
