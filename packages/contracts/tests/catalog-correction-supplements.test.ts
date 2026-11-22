import {describe,expect,it} from 'vitest';
import {decodeCatalogCorrectionFollowup,decodeCatalogCorrectionSupplementInput} from '../src/catalog-correction-supplements.ts';
import {decodeAdminCatalogCorrection,decodeCatalogCorrectionDecisionInput} from '../src/admin-catalog-corrections.ts';

const id='123e4567-e89b-42d3-a456-426614174002',other='123e4567-e89b-42d3-a456-426614174003',entryId='123e4567-e89b-42d3-a456-426614174000',publicationId='123e4567-e89b-42d3-a456-426614174001';
const before='2026-11-14T12:09:01.421Z',after='2026-11-14T12:10:01.421Z';
const fields={name:'小火喵',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const receipt={entryId,publicationId,field:'defense',proposedValue:'0',reason:'核对来源',evidenceUrl:'https://wiki.biligame.com/lumi/fire',id,targetName:'小火喵',publishedVersion:1,state:'NEEDS_INFO',result:'请补充来源',version:3,createdAt:before,updatedAt:after};
const input={expectedVersion:2,explanation:'补充游戏内说明',evidenceUrl:'https://example.test/source'};
const supplement={...input,id:other,correctionId:id,createdAt:after};
const event={id:other,expectedVersion:1,state:'NEEDS_INFO',result:'请补充来源',publicationId:null,duplicateId:null,decidedBy:'editor-one',createdAt:before};
const item={receipt,supplement,targetFields:fields,currentPublication:null,canDecide:true,decisions:[event]};

describe('catalog correction supplement contract',()=>{
 it('accepts one version-bound explanation and an HTTPS source',()=>{
  expect(decodeCatalogCorrectionSupplementInput({...input,explanation:' 补充游戏内说明 '})).toEqual(input);
  for(const bad of [{...input,expectedVersion:1},{...input,expectedVersion:3},{...input,explanation:' '},{...input,explanation:'😀'.repeat(2001)},{...input,evidenceUrl:'http://example.test'},{...input,evidenceUrl:'https://user:password@example.test'},{...input,evidenceUrl:'https://example.test:8443/'},{...input,evidenceUrl:'https://example.test/\n'},{...input,ownerId:id}])expect(()=>decodeCatalogCorrectionSupplementInput(bad)).toThrow();
 });
 it('binds supplement to the owner receipt and version without leaking private metadata',()=>{
  expect(decodeCatalogCorrectionFollowup({receipt,supplement})).toEqual({receipt,supplement});
  expect(decodeCatalogCorrectionFollowup({receipt:{...receipt,version:2,updatedAt:before},supplement:null}).supplement).toBeNull();
  expect(decodeCatalogCorrectionFollowup({receipt:{...receipt,state:'DECLINED',result:'无需补充',version:3},supplement:null}).receipt.state).toBe('DECLINED');
  for(const bad of [{receipt,supplement:null},{receipt,supplement:{...supplement,correctionId:other}},{receipt,supplement:{...supplement,ownerId:id}},{receipt:{...receipt,version:2},supplement},{receipt:{...receipt,state:'SUBMITTED',result:null},supplement},{receipt:{...receipt,updatedAt:before},supplement},{receipt,supplement,decidedBy:'editor'}])expect(()=>decodeCatalogCorrectionFollowup(bad)).toThrow();
 });
 it('allows a final admin decision at version three only after a valid supplement',()=>{
  expect(decodeAdminCatalogCorrection(item)).toEqual(item);
  const final={expectedVersion:3,state:'DECLINED',result:'核对后未采纳',publicationId:null,duplicateId:null};
  expect(decodeCatalogCorrectionDecisionInput(final)).toEqual(final);
  const terminal={...item,receipt:{...receipt,state:'DECLINED',result:final.result,version:4},canDecide:false,decisions:[event,{...final,id,decidedBy:'editor-two',createdAt:after}]};
  expect(decodeAdminCatalogCorrection(terminal)).toEqual(terminal);
  for(const bad of [{...terminal,supplement:null},{...terminal,decisions:[event,{...terminal.decisions[1],expectedVersion:2}]},{...item,decisions:[{...event,state:'DECLINED'}]}])expect(()=>decodeAdminCatalogCorrection(bad)).toThrow();
 });
});
