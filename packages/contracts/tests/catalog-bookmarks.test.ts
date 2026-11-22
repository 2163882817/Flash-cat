import {describe,expect,it} from 'vitest';
import {decodeCatalogBookmarkInput,decodeCatalogBookmarkState,decodeCatalogBookmarkItem,decodeCatalogBookmarkPage} from '../src/catalog-bookmarks.ts';

const entryId='123e4567-e89b-42d3-a456-426614174000',publicationId='123e4567-e89b-42d3-a456-426614174001',other='123e4567-e89b-42d3-a456-426614174002',time='2026-11-14T12:09:01.421Z';
const entry={id:entryId,publicationId,version:2,baseRevisionNo:1,fields:{name:'隔离资料',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null},sourceUrl:'https://wiki.biligame.com/lumi/fire',evidenceUrl:'https://example.test/evidence',sourceCheckedAt:time,publishedAt:time};
const item={entryId,version:1,savedAt:time,entry};

describe('catalog bookmark contracts',()=>{
 it('validates exact expected version and owner-free state',()=>{
  expect(decodeCatalogBookmarkInput({saved:true,expectedVersion:0})).toEqual({saved:true,expectedVersion:0});
  expect(decodeCatalogBookmarkState({entryId,saved:false,version:0,available:true})).toEqual({entryId,saved:false,version:0,available:true});
  expect(decodeCatalogBookmarkState({entryId,saved:true,version:2,available:false}).available).toBe(false);
  for(const bad of [{saved:1,expectedVersion:0},{saved:true,expectedVersion:-1},{saved:true,expectedVersion:2147483646},{saved:true,expectedVersion:0,ownerId:other},{saved:true},{saved:true,expectedVersion:0.1}])expect(()=>decodeCatalogBookmarkInput(bad)).toThrow();
  for(const bad of [{entryId,saved:true,version:0,available:true},{entryId,saved:false,version:0,available:false},{entryId,saved:true,version:1,available:true,ownerId:other},{entryId:'invalid',saved:true,version:1,available:true}])expect(()=>decodeCatalogBookmarkState(bad)).toThrow();
 });
 it('exposes only current public fields and hides all old metadata for an unavailable entry',()=>{
  expect(decodeCatalogBookmarkItem(item)).toEqual(item);
  expect(decodeCatalogBookmarkItem({...item,entry:null})).toEqual({...item,entry:null});
  expect(decodeCatalogBookmarkItem(item).entry?.fields.stats.defense).toBe(0);
  for(const bad of [{...item,ownerId:other},{...item,entry:null,name:'不应泄露'},{...item,entry:{...entry,id:other}},{...item,entry:{...entry,privateNote:'secret'}},{...item,version:0},{...item,savedAt:'not-time'}])expect(()=>decodeCatalogBookmarkItem(bad)).toThrow();
 });
 it('requires bounded distinct pages and structurally valid continuation cursors',()=>{
  const rows=Array.from({length:20},(_,i)=>{const id='123e4567-e89b-42d3-a456-'+i.toString(16).padStart(12,'0');return {...item,entryId:id,entry:{...entry,id}};});
  const cursor='20.'+'a'.repeat(64);expect(decodeCatalogBookmarkPage({items:rows,hasMore:true,nextCursor:cursor}).nextCursor).toBe(cursor);
  for(const bad of [{items:[item,item],hasMore:false,nextCursor:null},{items:[item],hasMore:true,nextCursor:cursor},{items:rows,hasMore:true,nextCursor:'0.'+'a'.repeat(64)},{items:rows,hasMore:true,nextCursor:'9223372036854775808.'+'a'.repeat(64)},{items:rows,hasMore:false,nextCursor:cursor},{items:rows,hasMore:false,nextCursor:null,ownerId:other}])expect(()=>decodeCatalogBookmarkPage(bad)).toThrow();
 });
});
