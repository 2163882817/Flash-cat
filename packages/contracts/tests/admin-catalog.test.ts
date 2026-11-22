import {describe,expect,it} from 'vitest';
import {decodeCatalogCandidateDetail,decodeCatalogCandidatePage} from '../src/admin-catalog.ts';
const id='123e4567-e89b-42d3-a456-426614174000',rev='123e4567-e89b-42d3-a456-426614174001',time='2026-11-12T12:09:01.421Z';
const summary={id,name:'小火喵',revisionNo:1,sourceRevision:1265,checkedAt:time,sourceUrl:'https://wiki.biligame.com/lumi/%E5%B0%8F%E7%81%AB%E5%96%B5',retired:false};
const image={label:'立绘',sourceUrl:'https://patchwiki.biligame.com/images/lumi/a/ab/source.png',sha256:'a'.repeat(64),width:120,height:100};
const detail={entry:summary,revisionId:rev,currentRevisionNo:1,sourcePageId:652,sourceUpdatedAt:null,lastSeenAt:time,aliases:['fire','wiki-652'],status:'IMPORTED',fields:{attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},jobs:null,matchups:null,skills:null,evolutions:null},media:[image]};
describe('后台资料候选契约',()=>{
 it('保留未知数值、真实零值与来源，严格区分候选和公开状态',()=>{
  expect(decodeCatalogCandidateDetail(detail)).toEqual(detail);expect(decodeCatalogCandidatePage({items:[summary],hasMore:false,nextCursor:null}).items).toEqual([summary]);
  for(const input of [{...detail,status:'PUBLISHED'},{...detail,privateField:'secret'},{...detail,fields:{...detail.fields,raw:'secret'}},{...detail,currentRevisionNo:0},{...detail,entry:{...summary,id:'bad'}},{...detail,fields:{...detail.fields,stage:0}}])expect(()=>decodeCatalogCandidateDetail(input)).toThrow();
 });
 it('拒绝外部注入来源、附带凭据、无效素材与额外字段',()=>{
  for(const sourceUrl of ['http://wiki.biligame.com/lumi/page','https://evil.example/lumi/page','https://wiki.biligame.com/lumi/page?private=1','https://name@wiki.biligame.com/lumi/page'])expect(()=>decodeCatalogCandidateDetail({...detail,entry:{...summary,sourceUrl}})).toThrow();
  for(const media of [{...image,sourceUrl:'https://evil.example/images/lumi/x.png'},{...image,sourceUrl:'https://patchwiki.biligame.com/elsewhere/a.png'},{...image,sha256:'wrong'},{...image,device:'secret'}])expect(()=>decodeCatalogCandidateDetail({...detail,media:[media]})).toThrow();
  expect(()=>decodeCatalogCandidatePage({items:[summary],hasMore:false,nextCursor:null,raw:'x'})).toThrow();
 });
});
