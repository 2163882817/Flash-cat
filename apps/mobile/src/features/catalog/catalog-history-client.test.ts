import {afterEach,expect,it,vi} from 'vitest';
import {readCatalogHistory,readCatalogRevision} from './public-catalog-client';
const id='123e4567-e89b-42d3-a456-426614174000',head='123e4567-e89b-42d3-a456-426614174001',old='123e4567-e89b-42d3-a456-426614174002',other='123e4567-e89b-42d3-a456-426614174003',stamp='2026-11-14T12:09:01.421Z';
const fields={name:'已发布伙伴',attributes:['火'],stage:1,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const item={id,publicationId:head,version:3,baseRevisionNo:1,fields,sourceUrl:'https://wiki.biligame.com/lumi/fire',evidenceUrl:'https://example.org/proof',sourceCheckedAt:stamp,publishedAt:stamp},earlier={...item,publicationId:old,version:1};
const cursor=head+'.3.'+'a'.repeat(64),first={entryId:id,currentPublicationId:head,items:[item],hasMore:true,nextCursor:cursor},second={entryId:id,currentPublicationId:head,items:[earlier],hasMore:false,nextCursor:null};
const response=(value:unknown)=>new Response(JSON.stringify({data:value}));
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
it('reads public history and an older revision without credentials and binds the cursor and object',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response(first)).mockResolvedValueOnce(response(second)).mockResolvedValueOnce(response({entry:earlier,currentPublicationId:head}));vi.stubGlobal('fetch',fetcher);
 expect((await readCatalogHistory(id)).items).toEqual([item]);expect((await readCatalogHistory('fire',cursor)).items).toEqual([earlier]);expect((await readCatalogRevision(id,old)).entry).toEqual(earlier);
 expect(fetcher.mock.calls[0][0]).toBe(`/api/v1/catalog/${id}/revisions`);expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'omit',cache:'no-store',headers:{Accept:'application/json'}});
 expect(fetcher.mock.calls[1][0]).toBe(`/api/v1/catalog/fire/revisions?cursor=${encodeURIComponent(cursor)}`);expect(fetcher.mock.calls[2][0]).toBe(`/api/v1/catalog/${id}/revisions/${old}`);
});
it('rejects mismatched entry, head, cursor versions, revision IDs and private fields',async()=>{
 const cases=[{...first,entryId:other,items:[{...item,id:other}]},{...first,currentPublicationId:other,items:[{...item,publicationId:other}],nextCursor:other+'.3.'+'a'.repeat(64)},{...second,items:[{...earlier,version:3}]},{entry:{...earlier,publicationId:other},currentPublicationId:head},{entry:{...earlier,id:other},currentPublicationId:head},{entry:{...earlier,adminId:other},currentPublicationId:head}];
 const fetcher=vi.fn();for(const value of cases)fetcher.mockResolvedValueOnce(response(value));vi.stubGlobal('fetch',fetcher);
 await expect(readCatalogHistory(id)).rejects.toMatchObject({status:0});await expect(readCatalogHistory(id,cursor)).rejects.toMatchObject({status:0});await expect(readCatalogHistory(id,cursor)).rejects.toMatchObject({status:0});
 for(let i=0;i<3;i++)await expect(readCatalogRevision(id,old)).rejects.toMatchObject({status:0});
 await expect(readCatalogHistory('../bad')).rejects.toMatchObject({status:404});await expect(readCatalogHistory(id,'invalid')).rejects.toMatchObject({status:400});await expect(readCatalogRevision(id,'invalid')).rejects.toMatchObject({status:404});expect(fetcher).toHaveBeenCalledTimes(6);
});
it('preserves 400/404/503 and aborts timed-out or cancelled reads',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('{}',{status:400})).mockResolvedValueOnce(new Response('{}',{status:404})).mockResolvedValueOnce(new Response('{}',{status:503}));vi.stubGlobal('fetch',fetcher);
 await expect(readCatalogHistory(id,cursor)).rejects.toMatchObject({status:400});await expect(readCatalogRevision(id,old)).rejects.toMatchObject({status:404});await expect(readCatalogHistory('fire')).rejects.toMatchObject({status:503});
 vi.useFakeTimers();fetcher.mockImplementation((_url:string,options:RequestInit)=>new Promise((_resolve,reject)=>{const signal=options.signal!;if(signal.aborted)reject(Error('aborted'));else signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});}));
 const pending=readCatalogHistory(id),timeout=expect(pending).rejects.toMatchObject({status:0});await vi.advanceTimersByTimeAsync(10000);await timeout;
 const controller=new AbortController(),cancelled=readCatalogRevision(id,old,controller.signal),assertion=expect(cancelled).rejects.toMatchObject({status:0});controller.abort();await assertion;
});
