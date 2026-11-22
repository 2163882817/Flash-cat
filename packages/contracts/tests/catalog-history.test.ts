import {describe,expect,it} from 'vitest';
import {decodeCatalogHistoryCursor,decodePublicCatalogHistory,decodePublicCatalogRevision} from '../src/catalog-history.ts';

const entryId='123e4567-e89b-42d3-a456-426614174000',head='123e4567-e89b-42d3-a456-426614174001',old='123e4567-e89b-42d3-a456-426614174002',other='123e4567-e89b-42d3-a456-426614174003';
const stamp='2026-11-14T12:09:01.421Z',fields={name:'小火喵',attributes:['火'],stage:1,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const item={id:entryId,publicationId:head,version:2,baseRevisionNo:1,fields,sourceUrl:'https://wiki.biligame.com/lumi/fire',evidenceUrl:'https://example.org/proof',sourceCheckedAt:stamp,publishedAt:stamp};
const earlier={...item,publicationId:old,version:1},cursor=head+'.2.'+'a'.repeat(64);
describe('public catalog history contracts',()=>{
 it('accepts bounded signed cursors and rejects malformed versions or identifiers',()=>{
  expect(decodeCatalogHistoryCursor(cursor)).toEqual({head,before:2,signature:'a'.repeat(64)});
  for(const value of ['',head+'.0.'+'a'.repeat(64),head+'.02.'+'a'.repeat(64),head+'.2147483647.'+'a'.repeat(64),head+'.2.'+'g'.repeat(64),'bad.2.'+'a'.repeat(64),cursor+'.extra',[],null])expect(()=>decodeCatalogHistoryCursor(value)).toThrow();
 });
 it('validates entry binding, descending versions, unique publications and cursor consistency',()=>{
  const page={entryId,currentPublicationId:head,items:[item,earlier],hasMore:false,nextCursor:null};expect(decodePublicCatalogHistory(page).items[1]?.fields.stats.defense).toBe(0);
  expect(decodePublicCatalogHistory({...page,items:[item],hasMore:true,nextCursor:cursor}).nextCursor).toBe(cursor);
  for(const value of [{...page,privateName:'secret'},{...page,items:[item,{...earlier,id:other}]},{...page,items:[earlier,item]},{...page,items:[item,{...earlier,publicationId:head}]},{...page,items:[{...item,reviewedBy:'private'}]},{...page,items:[],hasMore:true,nextCursor:cursor},{...page,items:[item],hasMore:true,nextCursor:old+'.2.'+'a'.repeat(64)},{...page,items:[item],hasMore:true,nextCursor:head+'.1.'+'a'.repeat(64)}])expect(()=>decodePublicCatalogHistory(value)).toThrow();
 });
 it('accepts only public revision fields and current publication identity',()=>{
  expect(decodePublicCatalogRevision({entry:earlier,currentPublicationId:head}).entry.fields.stats).toEqual({attack:null,defense:0,health:2,work:null});
  for(const value of [{entry:{...earlier,adminId:other},currentPublicationId:head},{entry:earlier,currentPublicationId:'bad'},{entry:earlier,currentPublicationId:head,reason:'private'}])expect(()=>decodePublicCatalogRevision(value)).toThrow();
 });
});
