import {describe,expect,it} from 'vitest';
import {decodeCatalogCorrectionInput,decodeCatalogCorrectionReceipt,decodeCatalogCorrectionPage} from '../src/catalog-corrections.ts';
const entryId='123e4567-e89b-42d3-a456-426614174000',publicationId='123e4567-e89b-42d3-a456-426614174001',id='123e4567-e89b-42d3-a456-426614174002',time='2026-11-14T12:09:01.421Z';
const input={entryId,publicationId,field:'defense',proposedValue:'0',reason:'核对来源',evidenceUrl:'https://wiki.biligame.com/lumi/fire'};
const receipt={...input,id,targetName:'小火喵',publishedVersion:1,state:'SUBMITTED',result:null,version:1,createdAt:time,updatedAt:time};
describe('catalog correction contracts',()=>{
 it('strictly validates target, field, text and HTTPS evidence using Unicode codepoints',()=>{
  expect(decodeCatalogCorrectionInput(input)).toEqual(input);
  const boundary={...input,field:'acquisition',proposedValue:'😀'.repeat(4000),reason:'😀'.repeat(1000)};expect(decodeCatalogCorrectionInput(boundary)).toEqual(boundary);
  for(const bad of [{...input,field:'constructor'},{...input,ownerId:id},{...input,state:'ACCEPTED'},{...input,entryId:'invalid'},{...input,reason:' '},{...input,proposedValue:'😀'.repeat(1001)},{...boundary,proposedValue:'😀'.repeat(4001)},{...boundary,reason:'😀'.repeat(1001)},{...input,evidenceUrl:'http://example.org'},{...input,evidenceUrl:'https://user:pass@example.org'},{...input,evidenceUrl:'javascript:alert(1)'},{...input,evidenceUrl:'https://example.org/a b'}])expect(()=>decodeCatalogCorrectionInput(bad)).toThrow();
 });
 it('preserves only the owner receipt and treats pending and public decision text distinctly',()=>{
  expect(decodeCatalogCorrectionReceipt(receipt)).toEqual(receipt);
  expect(decodeCatalogCorrectionReceipt({...receipt,state:'NEEDS_INFO',result:'请补充来源',version:2}).result).toBe('请补充来源');
  for(const bad of [{...receipt,ownerId:id},{...receipt,internalNote:'private'},{...receipt,state:'ACCEPTED',result:null},{...receipt,state:'SUBMITTED',result:'unexpected'},{...receipt,state:'UNKNOWN'},{...receipt,version:0}])expect(()=>decodeCatalogCorrectionReceipt(bad)).toThrow();
 });
 it('checks bounded ordered owner pages and continuation cursor',()=>{
  expect(decodeCatalogCorrectionPage({items:[receipt],hasMore:false,nextCursor:null}).items).toHaveLength(1);
  const valid=id+'.'+'a'.repeat(64);expect(decodeCatalogCorrectionPage({items:[receipt],hasMore:true,nextCursor:valid}).nextCursor).toBe(valid);
  for(const bad of [{items:[],hasMore:true,nextCursor:valid},{items:[receipt],hasMore:false,nextCursor:valid},{items:[receipt],hasMore:true,nextCursor:entryId+'.'+'a'.repeat(64)},{items:[receipt],hasMore:false,nextCursor:null,ownerId:id}])expect(()=>decodeCatalogCorrectionPage(bad)).toThrow();
 });
});
