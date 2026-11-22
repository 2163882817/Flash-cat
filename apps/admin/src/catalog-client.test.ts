import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174000',other='123e4567-e89b-42d3-a456-426614174001',revisionId='123e4567-e89b-42d3-a456-426614174002',time='2026-11-12T12:09:01.421Z';
const summary={id,name:'小火喵',revisionNo:1,sourceRevision:1265,checkedAt:time,sourceUrl:'https://wiki.biligame.com/lumi/fire',retired:false};
const detail={entry:summary,revisionId,currentRevisionNo:1,sourcePageId:652,sourceUpdatedAt:null,lastSeenAt:time,aliases:['fire','wiki-652'],status:'IMPORTED',fields:{attributes:['火'],stage:null,category:null,acquisition:null,stats:null,jobs:null,matchups:null,skills:null,evolutions:null},media:[]};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('列表读取绑定管理员、搜索词和游标，拒绝多余字段',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({items:[summary],hasMore:false,nextCursor:null})).mockResolvedValueOnce(response({items:[{...summary,secret:'private'}],hasMore:false,nextCursor:null}));vi.stubGlobal('fetch',fetcher);
 const {readCatalogCandidates}=await import('./admin-client');const page=await readCatalogCandidates('editor-one','火','signed+cursor');expect(page.items[0].id).toBe(id);
 const call=fetcher.mock.calls[0],url=new URL(call[0],'https://local.invalid');expect(url.pathname).toBe('/api/admin/v1/catalog');expect(url.searchParams.get('q')).toBe('火');expect(url.searchParams.get('cursor')).toBe('signed+cursor');expect(call[1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Admin':'editor-one'}});
 await expect(readCatalogCandidates('editor-one','')).rejects.toMatchObject({status:0});
});
it('详情和历史拒绝错对象、错版本及不可信来源',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response(detail)).mockResolvedValueOnce(response({...detail,entry:{...summary,id:other}})).mockResolvedValueOnce(response({...detail,entry:{...summary,revisionNo:2},currentRevisionNo:2})).mockResolvedValueOnce(response({items:[{...summary,id:other}],hasMore:false,nextCursor:null})).mockResolvedValueOnce(response({...detail,entry:{...summary,sourceUrl:'https://evil.example/lumi/fire'}}));vi.stubGlobal('fetch',fetcher);
 const {readCatalogCandidate,readCatalogHistory}=await import('./admin-client');expect((await readCatalogCandidate('editor-one',id,1)).entry.id).toBe(id);
 await expect(readCatalogCandidate('editor-one',id,1)).rejects.toMatchObject({status:0});await expect(readCatalogCandidate('editor-one',id,1)).rejects.toMatchObject({status:0});
 await expect(readCatalogHistory('editor-one',id)).rejects.toMatchObject({status:0});await expect(readCatalogCandidate('editor-one',id)).rejects.toMatchObject({status:0});
 const call=fetcher.mock.calls[0],url=new URL(call[0],'https://local.invalid');expect(url.pathname).toBe('/api/admin/v1/catalog/'+id);expect(url.searchParams.get('revision')).toBe('1');expect(call[1].headers['X-Expected-Admin']).toBe('editor-one');
});
