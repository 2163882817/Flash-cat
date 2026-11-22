import {ContractValidationError,decodeObjectId,decodeUtcTimestamp} from './core.ts';

// These are engineering limits, never defaults for a game's team or progression system.
export interface RulesetCharacter {entryId:string;formId:string|null}
export type RulesetBuildField = {key:string;label:string;required:boolean} & (
 {type:'integer';min:number;max:number}|{type:'enum';values:string[]});
export interface GameplayRulesetDefinition {
 schemaVersion:1;gameplayId:string;gameVersion:string|null;
 slots:{key:string;label:string;required:boolean;allowedCharacters:RulesetCharacter[]}[];
 maxCopiesPerEntry:number;buildFields:RulesetBuildField[];
}
export interface RulesetEvidence {sourceUrl:string;checkedAt:string;verifiedBy:string;reviewedBy:string;reason:string}
export interface GameplayRuleset {id:string;version:number;definition:GameplayRulesetDefinition;evidence:RulesetEvidence;publishedAt:string}
export interface RulesetSlotSelection extends RulesetCharacter {slotKey:string;build:Record<string,string|number>}
const bad=():never=>{throw new ContractValidationError('gameplay-ruleset');};
function object(v:unknown,keys:string[]){if(!v||typeof v!=='object'||Array.isArray(v))return bad();const x=v as Record<string,unknown>;if(Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k)))bad();return x;}
function text(v:unknown,max=200){if(typeof v!=='string'||!v.trim()||v!==v.trim()||[...v].length>max||/[\x00-\x1f\x7f]/.test(v))return bad();return v;}
function key(v:unknown){const s=text(v,64);if(!/^[a-z][a-z0-9_-]*$/.test(s))bad();return s;}
function integer(v:unknown,min:number,max:number){if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)return bad();return v;}
function boolean(v:unknown){if(typeof v!=='boolean')return bad();return v;}
function list(v:unknown,min:number,max:number):unknown[]{if(!Array.isArray(v)||v.length<min||v.length>max)return bad();return v;}
function unique(values:string[]){if(new Set(values).size!==values.length)bad();}
function character(v:unknown):RulesetCharacter{const x=object(v,['entryId','formId']);return {entryId:decodeObjectId(x.entryId),formId:x.formId===null?null:decodeObjectId(x.formId)};}
export function decodeGameplayRulesetDefinition(v:unknown):GameplayRulesetDefinition {
 const x=object(v,['schemaVersion','gameplayId','gameVersion','slots','maxCopiesPerEntry','buildFields']);if(x.schemaVersion!==1)bad();
 const slots=list(x.slots,1,64).map(value=>{const s=object(value,['key','label','required','allowedCharacters']);const allowedCharacters=list(s.allowedCharacters,1,5000).map(character);unique(allowedCharacters.map(c=>`${c.entryId}:${c.formId}`));return {key:key(s.key),label:text(s.label),required:boolean(s.required),allowedCharacters};});unique(slots.map(s=>s.key));
 const buildFields=list(x.buildFields,0,32).map((value):RulesetBuildField=>{
  if(!value||typeof value!=='object'||Array.isArray(value))return bad();const type=(value as Record<string,unknown>).type;
  const f=object(value,type==='integer'?['key','label','required','type','min','max']:['key','label','required','type','values']);
  const base={key:key(f.key),label:text(f.label),required:boolean(f.required)};
  if(type==='integer'){const min=integer(f.min,-1000000000,1000000000),max=integer(f.max,min,1000000000);return {...base,type,min,max};}
  if(type!=='enum')return bad();const values=list(f.values,1,100).map(v=>text(v));unique(values);return {...base,type,values};
 });unique(buildFields.map(f=>f.key));
 return {schemaVersion:1,gameplayId:key(x.gameplayId),gameVersion:x.gameVersion===null?null:text(x.gameVersion),slots,maxCopiesPerEntry:integer(x.maxCopiesPerEntry,1,slots.length),buildFields};
}
export function decodeRulesetEvidence(v:unknown):RulesetEvidence {
 const x=object(v,['sourceUrl','checkedAt','verifiedBy','reviewedBy','reason']);const sourceUrl=text(x.sourceUrl,2048);let url:URL;try{url=new URL(sourceUrl);}catch{return bad();}if(url.protocol!=='https:'||url.username||url.password||url.port||/\s/.test(sourceUrl))bad();
 const actor=(v:unknown)=>{const s=text(v,48);if(!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(s))bad();return s;};
 const verifiedBy=actor(x.verifiedBy),reviewedBy=actor(x.reviewedBy);if(verifiedBy===reviewedBy)bad();
 return {sourceUrl,checkedAt:decodeUtcTimestamp(x.checkedAt),verifiedBy,reviewedBy,reason:text(x.reason,2000)};
}
export function decodeGameplayRuleset(v:unknown):GameplayRuleset {
 const x=object(v,['id','version','definition','evidence','publishedAt']);const evidence=decodeRulesetEvidence(x.evidence),publishedAt=decodeUtcTimestamp(x.publishedAt);if(Date.parse(evidence.checkedAt)>Date.parse(publishedAt))bad();
 return {id:decodeObjectId(x.id),version:integer(x.version,1,2147483646),definition:decodeGameplayRulesetDefinition(x.definition),evidence,publishedAt};
}
// Syntax and schema checks only. The application must also resolve public catalog revisions
// and check that form IDs belong to the selected entry before publishing a lineup.
export function decodeRulesetSlotSelections(definition:GameplayRulesetDefinition,v:unknown):RulesetSlotSelection[]{
 const rules=decodeGameplayRulesetDefinition(definition),counts=new Map<string,number>();
 const selections=list(v,0,rules.slots.length).map(value=>{
  const x=object(value,['slotKey','entryId','formId','build']),slotKey=key(x.slotKey),selected=character({entryId:x.entryId,formId:x.formId}),slot=rules.slots.find(s=>s.key===slotKey);
  if(!slot||!slot.allowedCharacters.some(c=>c.entryId===selected.entryId&&c.formId===selected.formId))bad();
  const copies=(counts.get(selected.entryId)??0)+1;counts.set(selected.entryId,copies);if(copies>rules.maxCopiesPerEntry)bad();
  if(!x.build||typeof x.build!=='object'||Array.isArray(x.build))return bad();const input=x.build as Record<string,unknown>,build:Record<string,string|number>={};
  if(Object.keys(input).some(k=>!rules.buildFields.some(f=>f.key===k)))bad();
  for(const field of rules.buildFields){if(!Object.hasOwn(input,field.key)){if(field.required)bad();continue;}const value=input[field.key];if(field.type==='integer')build[field.key]=integer(value,field.min,field.max);else {const s=text(value);if(!field.values.includes(s))bad();build[field.key]=s;}}
  return {slotKey,...selected,build};
 });unique(selections.map(s=>s.slotKey));if(rules.slots.some(s=>s.required&&!selections.some(v=>v.slotKey===s.key)))bad();return selections;
}
