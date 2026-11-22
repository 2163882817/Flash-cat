import {describe,expect,it} from 'vitest';
import {decodeFeedQuery,decodeRecommendationConfig,decodeRecommendationSettings,decodeRecommendationWrite} from '@lumi/contracts';

const id='123e4567-e89b-42d3-a456-426614174004';
const weights={completeness:20,featured:120,decayPerDay:5};
const write={expectedRevision:1,weights,featured:[{id,revision:1}],reason:'运营核对后调整'};
const config={revision:1,weights,featured:[{id,revision:1}],reason:'初始规则',updatedAt:'2026-11-08T10:00:00.123456Z',editor:null};

describe('推荐规则契约',()=>{
 it('推荐分流和可审计配置可以解码',()=>{
  expect(decodeFeedQuery({sort:'recommended',type:'QUESTION'})).toMatchObject({sort:'recommended',type:'QUESTION'});
  expect(decodeRecommendationWrite(write)).toEqual(write);
  expect(decodeRecommendationConfig(config)).toEqual(config);
  expect(decodeRecommendationSettings({current:config,history:[config]})).toEqual({current:config,history:[config]});
 });
 it('拒绝非法权重、版本、重复精选和意外字段',()=>{
  for(const input of [
   {...write,expectedRevision:0},{...write,expectedRevision:1.5},{...write,reason:''},{...write,reason:' '.repeat(5)},
   {...write,reason:'a'.repeat(201)},{...write,weights:{...weights,completeness:-1}},{...write,weights:{...weights,completeness:101}},
   {...write,weights:{...weights,featured:1001}},{...write,weights:{...weights,decayPerDay:0}},{...write,weights:{...weights,decayPerDay:101}},
   {...write,weights:{...weights,featured:1.5}},{...write,weights:{...weights,other:1}},
   {...write,featured:[{id,revision:1},{id,revision:2}]},{...write,featured:[{id,revision:0}]},{...write,featured:[{id:'bad',revision:1}]},
   {...write,featured:Array.from({length:31},(_,i)=>({id:`123e4567-e89b-42d3-a456-${String(i+10).padStart(12,'0')}`,revision:1}))},
   {...write,unexpected:true},
  ])expect(()=>decodeRecommendationWrite(input)).toThrow();
 });
 it('限制设置历史数量和公开快照格式',()=>{
  expect(()=>decodeRecommendationSettings({current:config,history:Array(11).fill(config)})).toThrow();
  expect(()=>decodeRecommendationConfig({...config,revision:0})).toThrow();
  expect(()=>decodeRecommendationConfig({...config,updatedAt:'not a date'})).toThrow();
 });
});
