import {describe,expect,it} from 'vitest';
import {decodePublicCatalogPage,decodePublicCatalogQuery} from '../src/catalog-public-read.ts';
const id='123e4567-e89b-42d3-a456-426614174000',id2='123e4567-e89b-42d3-a456-426614174001',stamp='2026-11-14T12:09:01.421Z';
const fields={name:'小火喵',attributes:['火'],stage:1,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const item={id,publicationId:id2,version:1,baseRevisionNo:1,fields,sourceUrl:'https://wiki.biligame.com/lumi/fire',evidenceUrl:'https://example.org/proof',sourceCheckedAt:stamp,publishedAt:stamp};
const facets={attributes:['火'],stages:[1],gameVersions:['1.0']};
const page={items:[item],hasMore:false,nextCursor:null,facets};
describe('public catalog list contracts',()=>{
 it('normalizes bounded filters and rejects unsupported or malformed query',()=>{
  expect(decodePublicCatalogQuery({q:' 火 ',attribute:'火',stage:'1',gameVersion:' 1.0 '})).toEqual({q:'火',attribute:'火',stage:'1',gameVersion:'1.0'});
  for(const bad of [{q:'x'.repeat(81)},{q:'a\nb'},{attribute:['火','水']},{stage:'4'},{stage:1},{gameVersion:'x'.repeat(101)},{cursor:'tampered'},{unknown:'secret'}])expect(()=>decodePublicCatalogQuery(bad)).toThrow();
 });
 it('decodes safe published fields and consistent facet/page structure',()=>{
  expect(decodePublicCatalogPage(page).items[0]?.fields.stats).toEqual({attack:null,defense:0,health:2,work:null});
  for(const bad of [{...page,extra:true},{...page,facets:{...facets,attributes:['火','火']}},{...page,facets:{...facets,stages:[4]}},{...page,facets:{...facets,gameVersions:['']}},{...page,items:[{...item,submittedBy:'secret'}]},{...page,items:[{...item,sourceCheckedAt:'invalid'}]},{...page,items:[item,item]},{...page,hasMore:true,nextCursor:null},{...page,hasMore:true,nextCursor:id2+'.'+'f'.repeat(64)}])expect(()=>decodePublicCatalogPage(bad)).toThrow();
 });
});
