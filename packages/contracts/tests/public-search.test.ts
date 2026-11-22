import {describe,expect,it} from 'vitest';
import {decodePublicSearchItem,decodePublicSearchPage,decodePublicSearchQuery} from '@lumi/contracts';

const id='123e4567-e89b-42d3-a456-426614174004';
const item={id,title:'隔离公开标题',version:'v1',publishedAt:'2026-11-16T00:00:00.000Z',excerpt:'公开摘要'};
const page={q:'小火喵',type:'posts',mode:'indexed',notice:null,items:[item],hasMore:false,nextCursor:null};

describe('公开统一搜索契约',()=>{
 it('规范化并回显分类允许的精确筛选，兼容旧无筛选页面',()=>{
  expect(decodePublicSearchQuery({q:' 词 ',type:'posts',version:' v1 ',gameplay:' 探索 '})).toEqual({q:'词',type:'posts',version:'v1',gameplay:'探索'});
  expect(decodePublicSearchQuery({q:'词',type:'catalog',version:'界'.repeat(100)}).version).toHaveLength(100);
  expect(decodePublicSearchPage({...page,version:'v1',gameplay:'探索'})).toMatchObject({version:'v1',gameplay:'探索'});
  expect(decodePublicSearchPage(page)).toEqual(page);
  for(const input of [{q:'x',version:''},{q:'x',version:'  '},{q:'x',gameplay:'\t'}, {q:'x',version:'a'.repeat(61)}, {q:'x',gameplay:'a'.repeat(61)}, {q:'x',type:'catalog',version:'a'.repeat(101)}, {q:'x',type:'catalog',gameplay:'探索'}, {q:'x',version:['v1','v2']}])expect(()=>decodePublicSearchQuery(input)).toThrow();
 });
 it('规范化搜索词，默认帖子并保留分类和游标',()=>{
  expect(decodePublicSearchQuery({q:'  小火喵  '})).toEqual({q:'小火喵',type:'posts'});
  expect(decodePublicSearchQuery({q:'100%_\\伙伴',type:'catalog',cursor:'abc.def'})).toEqual({q:'100%_\\伙伴',type:'catalog',cursor:'abc.def'});
  expect(decodePublicSearchQuery({q:'界'.repeat(80)}).q).toHaveLength(80);
 });
 it('拒绝空、超长、控制字符、未知条件、数组和无效游标',()=>{
  for(const input of [{},{q:undefined},{q:''},{q:' '},{q:'界'.repeat(81)},{q:'a\nb'},{q:['a','b']},{q:'x',type:'unknown'},{q:'x',type:['catalog']},{q:'x',cursor:['x','y']},{q:'x',unknown:'x'}])expect(()=>decodePublicSearchQuery(input)).toThrow();
 });
 it('接收有效索引与降级页，并拒绝不一致的模式或游标',()=>{
  expect(decodePublicSearchPage(page)).toEqual(page);
  expect(decodePublicSearchPage({...page,mode:'basic',notice:'FULLTEXT_UNAVAILABLE'}).mode).toBe('basic');
  expect(decodePublicSearchPage({...page,notice:'INDEX_REFRESHING',items:[],hasMore:true,nextCursor:'abc.def'})).toMatchObject({items:[],hasMore:true});
  for(const invalid of [
   {...page,mode:'basic',notice:null},{...page,notice:'FULLTEXT_UNAVAILABLE'},{...page,mode:['indexed']},{...page,type:['posts']},
   {...page,hasMore:true,nextCursor:null},{...page,hasMore:false,nextCursor:'abc.def'},
   {...page,items:[item,item]},{...page,items:Array.from({length:21},()=>item)},
   {...page,items:[{...item,secret:'private'}]},{...page,secret:'private'},
  ])expect(()=>decodePublicSearchPage(invalid)).toThrow();
 });
 it('延迟状态独立于索引提示，并拒绝损坏或基础模式上的延迟状态',()=>{
  for(const notice of [null,'INDEX_REFRESHING','WINDOW_LIMIT'])expect(decodePublicSearchPage({...page,notice,indexDelayed:true})).toMatchObject({notice,indexDelayed:true});
  expect(decodePublicSearchPage({...page,indexDelayed:false})).toMatchObject({indexDelayed:false});
  for(const indexDelayed of [null,'true',1,[],{}])expect(()=>decodePublicSearchPage({...page,indexDelayed})).toThrow();
  for(const indexDelayed of [true,false])expect(()=>decodePublicSearchPage({...page,mode:'basic',notice:'FULLTEXT_UNAVAILABLE',indexDelayed})).toThrow();
 });
 it('只允许白名单摘要且拒绝损坏条目',()=>{
  expect(decodePublicSearchItem(item)).toEqual(item);
  for(const invalid of [{...item,id:'invalid'},{...item,title:''},{...item,excerpt:'界'.repeat(161)},{...item,publishedAt:'invalid'},{...item,hidden:'secret'}])expect(()=>decodePublicSearchItem(invalid)).toThrow();
 });
});
