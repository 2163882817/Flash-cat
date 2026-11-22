import {describe,expect,it} from 'vitest';
import {decodeFeedQuery,decodePublicQuestionSummary} from '@lumi/contracts';

describe('公开内容流查询',()=>{
 it('默认最新，规范化筛选并保留有效游标',()=>{
  expect(decodeFeedQuery({})).toEqual({sort:'latest'});
  expect(decodeFeedQuery({sort:'following'})).toEqual({sort:'following'});
  expect(decodeFeedQuery({sort:'latest',type:'QUESTION',version:'  v1.0  ',gameplay:'  竞技场  ',cursor:'abc.def'})).toEqual({sort:'latest',type:'QUESTION',version:'v1.0',gameplay:'竞技场',cursor:'abc.def'});
  expect(decodeFeedQuery({version:'界'.repeat(60)}).version).toBe('界'.repeat(60));
 });
 it('拒绝未知字段、重复参数、空值、非法类型及长度',()=>{
  for(const input of [
   {unknown:'x'},{sort:'popular'},{sort:['latest','latest']},{type:['QUESTION','GUIDE']},{type:''},{type:'UNKNOWN'},
   {version:''},{version:'  '},{gameplay:'\n'},{version:'a'.repeat(61)},{gameplay:'界'.repeat(61)},
   {version:'a\u0000b'},{gameplay:'a\nb'},{version:'\ud800'},{cursor:''},{cursor:['x','y']},
  ])expect(()=>decodeFeedQuery(input)).toThrow();
 });
 it('标题查询去除两端空格，保留字面特殊字符并限制长度',()=>{
  expect(decodeFeedQuery({q:'  100%_\\噜咪  '})).toEqual({sort:'latest',q:'100%_\\噜咪'});
  expect(decodeFeedQuery({q:'界'.repeat(80)}).q).toBe('界'.repeat(80));
  for(const q of ['', '  ', '界'.repeat(81), 'a\u0000b', 'a\nb', ['a','b']])expect(()=>decodeFeedQuery({q})).toThrow();
 });
 it('公开摘要只保留允许的作者与摘要字段',()=>{
  const summary={id:'123e4567-e89b-42d3-a456-426614174004',type:'QUESTION',title:'公开标题',version:'v1',publishedAt:'2026-11-05T10:00:00.000Z',hasImage:false};
  expect(decodePublicQuestionSummary({...summary,excerpt:'公开摘要',author:{userId:summary.id,nickname:'营地玩家',email:'private@example.com'},token:'secret'})).toEqual({...summary,excerpt:'公开摘要',author:{userId:summary.id,nickname:'营地玩家'}});
  expect(decodePublicQuestionSummary({...summary,author:{userId:summary.id,nickname:null}})).toEqual({...summary,author:{userId:summary.id,nickname:null}});
  expect(()=>decodePublicQuestionSummary({...summary,author:{userId:'invalid',nickname:'玩家'}})).toThrow();
  expect(()=>decodePublicQuestionSummary({...summary,excerpt:'界'.repeat(161)})).toThrow();
 });
});
