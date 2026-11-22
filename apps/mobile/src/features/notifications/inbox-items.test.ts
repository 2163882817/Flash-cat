import {describe,expect,it} from 'vitest';
import {decodeNotification} from '@lumi/contracts';
import {mergeInboxItems} from './inbox-items';

const id=(suffix:string)=>'123e4567-e89b-42d3-a456-'+suffix.padStart(12,'0');
const item=(suffix:string,position:string,key?:string,extra:Record<string,unknown>={})=>decodeNotification({
 id:id(suffix),kind:key?'POST_LIKES':'REPLY',createdAt:'2026-11-22T00:00:00.000Z',
 unread:true,available:true,syncPosition:position,...(key?{syncKey:key,likeCount:1}:{}),...extra});

describe('通知合并',()=>{
 it('同组新通知替换旧代表并保留其他历史',()=>{
  const group='a'.repeat(64),old=item('1','1',group),history=item('2','2'),latest=item('3','3',group,{likeCount:2});
  expect(mergeInboxItems([history,old],[latest])).toEqual([latest,history]);
 });
 it('同编号更新可覆盖，较旧编号不能覆盖新状态',()=>{
  const group='b'.repeat(64),newer=item('2','9',group,{likeCount:2}),older=item('1','8',group);
  expect(mergeInboxItems([newer],[older])).toEqual([newer]);
  const same=item('2','9',group,{likeCount:3});
  expect(mergeInboxItems([newer],[same])).toEqual([same]);
 });
 it('复核后删除过期展示，同时保留其他记录',()=>{
  const stale=item('1','1'),history=item('2','2');
  expect(mergeInboxItems([history,stale],[],[stale.id])).toEqual([history]);
  const read=item('1','1',undefined,{unread:false});
  expect(mergeInboxItems([stale],[read],[stale.id])).toEqual([read]);
 });
});
