import {createContext,useContext,useMemo,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import type {REPORT_REASONS} from '@lumi/contracts';
import {useAccount} from '../auth/AccountContext';
export interface CommentReportDraft {reason:keyof typeof REPORT_REASONS;details:string;evidence:string;key:string;attemptedAt:number|null;commentVersion?:number}
export function createCommentReportDraftMemory(){const values=new Map<string,CommentReportDraft>();return {read:(key:string)=>{const value=values.get(key);return value?{...value}:undefined;},save:(key:string,value:CommentReportDraft)=>{if(value.details.length>2000||value.evidence.length>2000)return;values.delete(key);values.set(key,{...value});while(values.size>20)values.delete(values.keys().next().value!);},remove:(key:string)=>{values.delete(key);}};}
type Scope={read:(id:string)=>CommentReportDraft|undefined;save:(id:string,value:CommentReportDraft)=>void;remove:(id:string)=>void};
const Context=createContext<Scope>({read:()=>undefined,save:()=>{},remove:()=>{}});
export const useCommentReportDrafts=()=>useContext(Context);
export function CommentReportDraftScope({children}:{children:ReactNode}){
 const {user,loading,generation}=useAccount(),[memory]=useState(createCommentReportDraftMemory),token=(loading?'':user?.id??'')+':'+generation,current=useRef(token);current.current=token;
 const scope=useMemo<Scope>(()=>{const owner=!loading?user?.id:undefined,active=()=>!!owner&&current.current===token,key=(id:string)=>owner+':'+id;return {read:id=>active()?memory.read(key(id)):undefined,save:(id,value)=>{if(active())memory.save(key(id),value);},remove:id=>{if(active())memory.remove(key(id));}};},[token,memory,user?.id,loading]);
 return <Context.Provider value={scope}>{children}</Context.Provider>;
}
