import {afterEach,describe,expect,it,vi} from 'vitest';
import {listPublicEvents,readPublicEvent} from './public-event-client';

const id='123e4567-e89b-42d3-a456-426614174004';
const event={id,version:1,state:'ONGOING',title:'活动',sourceUrl:'https://example.com/event',sourceKind:'OFFICIAL',
 gameVersion:'1.0',platform:null,server:null,sourceTimeZone:'Asia/Shanghai',startsAt:'2026-01-01T00:00:00.000Z',
 endsAt:null,checkedAt:'2026-01-01T00:00:00.000Z',participation:'活动内容'};
const reply=(data:unknown)=>new Response(JSON.stringify({data}),{status:200});
afterEach(()=>vi.unstubAllGlobals());

describe('公开活动客户端',()=>{
 it('请求状态和游标，保持取消信号且不发送凭证',async()=>{
  const fetcher=vi.fn().mockResolvedValue(reply({items:[event],nextCursor:null}));
  vi.stubGlobal('fetch',fetcher);
  const controller=new AbortController();
  expect(await listPublicEvents('ONGOING',controller.signal,id)).toMatchObject({items:[{id,endsAt:null}]});
  const [path,options]=fetcher.mock.calls[0];
  expect(new URL(path,'https://example.test').searchParams.get('state')).toBe('ONGOING');
  expect(new URL(path,'https://example.test').searchParams.get('after')).toBe(id);
  expect(options).toMatchObject({credentials:'omit',cache:'no-store',signal:controller.signal});
 });
 it('拒绝不可信来源、错状态、重复游标及错对象详情',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const signal=new AbortController().signal;
  fetcher.mockResolvedValueOnce(reply({items:[{...event,sourceUrl:'javascript:alert(1)'}],nextCursor:null}));
  await expect(listPublicEvents('ONGOING',signal)).rejects.toThrow();
  fetcher.mockResolvedValueOnce(reply({items:[{...event,state:'ENDED'}],nextCursor:null}));
  await expect(listPublicEvents('ONGOING',signal)).rejects.toThrow();
  fetcher.mockResolvedValueOnce(reply({items:[],nextCursor:id}));
  await expect(listPublicEvents('ONGOING',signal,id)).rejects.toThrow();
  fetcher.mockResolvedValueOnce(reply({...event,id:'123e4567-e89b-42d3-a456-426614174005'}));
  await expect(readPublicEvent(id,signal)).rejects.toThrow();
 });
});
