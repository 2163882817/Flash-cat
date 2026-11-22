import {describe,expect,it} from 'vitest';
import {decodeAdminCatalogCorrection,decodeAdminCatalogCorrectionPage,decodeCatalogCorrectionDecisionInput} from '../src/admin-catalog-corrections.ts';

const entryId='123e4567-e89b-42d3-a456-426614174000',publicationId='123e4567-e89b-42d3-a456-426614174001',id='123e4567-e89b-42d3-a456-426614174002',eventId='123e4567-e89b-42d3-a456-426614174003',other='123e4567-e89b-42d3-a456-426614174004',time='2026-11-14T12:09:01.421Z';
const fields={name:'小火喵',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const receipt={entryId,publicationId,field:'defense',proposedValue:'0',reason:'核对来源',evidenceUrl:'https://wiki.biligame.com/lumi/fire',id,targetName:'小火喵',publishedVersion:1,state:'SUBMITTED',result:null,version:1,createdAt:time,updatedAt:time};
const item={receipt,supplement:null,targetFields:fields,currentPublication:null,canDecide:true,decisions:[]};
const needs={expectedVersion:1,state:'NEEDS_INFO',result:'请补充来源',publicationId:null,duplicateId:null};
const event={...needs,id:eventId,decidedBy:'editor-one',createdAt:time};
const pending={...item,receipt:{...receipt,state:'NEEDS_INFO',result:needs.result,version:2},decisions:[event]};

describe('catalog correction administrator contracts',()=>{
 it('accepts only meaningful state-specific decisions and bounded public descriptions',()=>{
  expect(decodeCatalogCorrectionDecisionInput(needs)).toEqual(needs);
  expect(decodeCatalogCorrectionDecisionInput({...needs,state:'ACCEPTED',publicationId:other})).toMatchObject({state:'ACCEPTED',publicationId:other});
  expect(decodeCatalogCorrectionDecisionInput({...needs,state:'DUPLICATE',duplicateId:other})).toMatchObject({state:'DUPLICATE',duplicateId:other});
  for(const bad of [{...needs,state:'SUBMITTED'},{...needs,state:'ACCEPTED'},{...needs,state:'DUPLICATE'},{...needs,duplicateId:other},{...needs,publicationId:other},{...needs,expectedVersion:2},{...needs,expectedVersion:4,state:'DECLINED'},{...needs,result:' '},{...needs,result:'😀'.repeat(2001)},{...needs,adminId:id}])expect(()=>decodeCatalogCorrectionDecisionInput(bad)).toThrow();
 });
 it('verifies receipt and ordered immutable history as one coherent result',()=>{
  expect(decodeAdminCatalogCorrection(item)).toEqual(item);
  expect(decodeAdminCatalogCorrection(pending)).toEqual(pending);
  const terminal={...pending,receipt:{...pending.receipt,state:'DECLINED',result:'未采纳',version:3},canDecide:false,decisions:[event,{...event,id:other,expectedVersion:2,state:'DECLINED',result:'未采纳'}]};
  expect(decodeAdminCatalogCorrection(terminal)).toEqual(terminal);
  for(const bad of [{...item,receipt:{...receipt,ownerId:other}},{...item,targetFields:{...fields,name:'其他'}},{...item,decisions:[event]},{...pending,receipt:{...pending.receipt,result:'不同说明'}},{...pending,decisions:[{...event,decidedBy:'invalid name'}]},{...terminal,canDecide:true},{...terminal,decisions:[{...event,state:'DECLINED'},terminal.decisions[1]]},{...pending,decisions:[{...event,duplicateId:id}]}])expect(()=>decodeAdminCatalogCorrection(bad)).toThrow();
 });
 it('enforces bounded ordered pages and cursor linkage',()=>{
  expect(decodeAdminCatalogCorrectionPage({items:[item],hasMore:false,nextCursor:null}).items).toHaveLength(1);
  const cursor=id+'.'+'a'.repeat(64);
  expect(decodeAdminCatalogCorrectionPage({items:[item],hasMore:true,nextCursor:cursor}).nextCursor).toBe(cursor);
  for(const bad of [{items:[],hasMore:true,nextCursor:cursor},{items:[item],hasMore:false,nextCursor:cursor},{items:[item],hasMore:true,nextCursor:other+'.'+'a'.repeat(64)},{items:[item],hasMore:false,nextCursor:null,ownerId:other}])expect(()=>decodeAdminCatalogCorrectionPage(bad)).toThrow();
 });
});
