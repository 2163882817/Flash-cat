import {describe,expect,it} from 'vitest';
import {decodeGameplayRuleset,decodeGameplayRulesetDefinition,decodeRulesetEvidence,decodeRulesetSlotSelections} from '../src/gameplay-rulesets.ts';
import type {RulesetCharacter} from '../src/gameplay-rulesets.ts';

// Synthetic IDs and choices are test fixtures, not verified game rules.
const entryA='10000000-0000-4000-8000-000000000001',entryB='10000000-0000-4000-8000-000000000002',form='20000000-0000-4000-8000-000000000001';
const a:RulesetCharacter={entryId:entryA,formId:null},aForm:RulesetCharacter={entryId:entryA,formId:form},b:RulesetCharacter={entryId:entryB,formId:null};
const definition=()=>({schemaVersion:1,gameplayId:'synthetic-mode',gameVersion:null,slots:[
 {key:'primary',label:'Synthetic A',required:true,allowedCharacters:[a,aForm,b]},
 {key:'secondary',label:'Synthetic B',required:false,allowedCharacters:[a,aForm,b]},
],maxCopiesPerEntry:1,buildFields:[{key:'rank',label:'Rank',required:true,type:'integer',min:0,max:3},{key:'choice',label:'Choice',required:false,type:'enum',values:['x','y']}]});
const evidence=()=>({sourceUrl:'https://example.test/synthetic',checkedAt:'2020-01-01T00:00:00Z',verifiedBy:'tester_one',reviewedBy:'tester_two',reason:'Synthetic fixture only'});
const selection=(slotKey:string,c:RulesetCharacter=a,build:Record<string,string|number>={rank:1})=>({slotKey,...c,build});

describe('synthetic gameplay ruleset contract',()=>{
 it('accepts an explicit unknown game version and fully specified schema',()=>{
  expect(decodeGameplayRulesetDefinition(definition()).gameVersion).toBeNull();
 });
 it.each([
  ['unknown schema version',(v:ReturnType<typeof definition>)=>{v.schemaVersion=2;}],
  ['missing game version',(v:ReturnType<typeof definition>)=>{delete (v as Partial<typeof v>).gameVersion;}],
  ['unknown top-level property',(v:ReturnType<typeof definition>)=>Object.assign(v,{extra:true})],
  ['no slots',(v:ReturnType<typeof definition>)=>{v.slots=[];}],
  ['duplicate slot key',(v:ReturnType<typeof definition>)=>{v.slots[1].key=v.slots[0].key;}],
  ['duplicate allowed character',(v:ReturnType<typeof definition>)=>{v.slots[0].allowedCharacters=[a,a];}],
  ['empty allowed characters',(v:ReturnType<typeof definition>)=>{v.slots[0].allowedCharacters=[];}],
  ['invalid entry ID',(v:ReturnType<typeof definition>)=>{v.slots[0].allowedCharacters=[{entryId:'abc',formId:null}];}],
  ['duplicate field key',(v:ReturnType<typeof definition>)=>{v.buildFields[1].key='rank';}],
  ['copy limit beyond slots',(v:ReturnType<typeof definition>)=>{v.maxCopiesPerEntry=3;}],
 ] as const)('rejects %s',(_label,change)=>{const v=definition();change(v);expect(()=>decodeGameplayRulesetDefinition(v)).toThrow();});
 it('accepts required slot, permitted form, optional slot and schema-limited build values',()=>{
  const rules=decodeGameplayRulesetDefinition(definition());
  expect(decodeRulesetSlotSelections(rules,[selection('primary',aForm,{rank:0,choice:'y'}),selection('secondary',b,{rank:3})])).toHaveLength(2);
  expect(decodeRulesetSlotSelections(rules,[selection('primary')])).toHaveLength(1);
 });
 it.each([
  ['missing required slot',[]],
  ['unlisted slot',[selection('other')]],
  ['unlisted form',[selection('primary',{entryId:entryB,formId:form})]],
  ['duplicate entry in different forms',[selection('primary',a),selection('secondary',aForm)]],
  ['duplicate slot',[selection('primary',a),selection('primary',b)]],
  ['missing required build field',[selection('primary',a,{})]],
  ['out of range integer',[selection('primary',a,{rank:4})]],
  ['fractional integer',[selection('primary',a,{rank:1.5})]],
  ['unknown enum option',[selection('primary',a,{rank:1,choice:'z'})]],
  ['unknown build field',[selection('primary',a,{rank:1,extra:1})]],
  ['extra selection property',[{...selection('primary'),extra:true}]],
 ] as const)('rejects selection: %s',(_label,selections)=>expect(()=>decodeRulesetSlotSelections(decodeGameplayRulesetDefinition(definition()),selections)).toThrow());
 it('accepts separate synthetic reviewers and rejects self-review, insecure URLs and invalid date',()=>{
  expect(decodeRulesetEvidence(evidence())).toEqual(evidence());
  for(const patch of [{reviewedBy:'tester_one'},{sourceUrl:'http://example.test'},{checkedAt:'2020-02-30T00:00:00Z'},{reason:'  '}])expect(()=>decodeRulesetEvidence({...evidence(),...patch})).toThrow();
 });
 it('rejects future evidence relative to publication and accepts a valid snapshot',()=>{
  const snapshot={id:entryA,version:1,definition:definition(),evidence:evidence(),publishedAt:'2020-01-02T00:00:00Z'};
  expect(decodeGameplayRuleset(snapshot).version).toBe(1);
  expect(()=>decodeGameplayRuleset({...snapshot,publishedAt:'2019-01-01T00:00:00Z'})).toThrow();
 });
});
