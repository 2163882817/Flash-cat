import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const owner='123e4567-e89b-42d3-a456-426614174000',id='123e4567-e89b-42d3-a456-426614174001',other='123e4567-e89b-42d3-a456-426614174002',key='123e4567-e89b-42d3-a456-426614174003';
const state={entryId:id,saved:true,version:1,available:true};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});

it('retries with the same expected account, body and key, showing the current state returned by a replay',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({csrfToken:'csrf'})).mockResolvedValueOnce(new Response('{}',{status:503})).mockResolvedValueOnce(response({...state,saved:false,version:2}));vi.stubGlobal('fetch',fetcher);
 const {changeCatalogBookmark}=await import('./catalog-bookmark-client');const body={saved:true,expectedVersion:0};
 await expect(changeCatalogBookmark(owner,id,body,key)).rejects.toMatchObject({status:503});expect(await changeCatalogBookmark(owner,id,body,key)).toEqual({...state,saved:false,version:2});
 const writes=fetcher.mock.calls.filter(call=>call[1]?.method==='POST');expect(writes).toHaveLength(2);
 for(const [url,options] of writes){expect(url).toBe('/api/v1/me/catalog/'+id+'/bookmark');expect(JSON.parse(options.body)).toEqual(body);expect(options).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner,'X-CSRF-Token':'csrf','Idempotency-Key':key}});}
});
it('limits reads to the expected owner and rejects another entry or unrecognised private fields',async()=>{
 const forged=[{...state,entryId:other},{...state,ownerId:other},{...state,version:-1}];
 const fetcher=vi.fn().mockResolvedValueOnce(response(state)).mockResolvedValueOnce(response({items:[],hasMore:false,nextCursor:null}));for(const value of forged)fetcher.mockResolvedValueOnce(response(value));vi.stubGlobal('fetch',fetcher);
 const {readCatalogBookmark,readCatalogBookmarks}=await import('./catalog-bookmark-client');expect(await readCatalogBookmark(owner,id)).toEqual(state);expect((await readCatalogBookmarks(owner)).items).toEqual([]);
 for(const _ of forged)await expect(readCatalogBookmark(owner,id)).rejects.toMatchObject({status:0});
 for(const [url,options] of fetcher.mock.calls){expect(url).toContain('/api/v1/me/catalog');expect(options).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner}});}
});
it('rejects an invalid key before any request and preserves 401, 412, 409 and 429 responses',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('{}',{status:401})).mockResolvedValueOnce(new Response('{}',{status:412})).mockResolvedValueOnce(response({csrfToken:'csrf'})).mockResolvedValueOnce(new Response('{}',{status:409})).mockResolvedValueOnce(new Response('{}',{status:429}));vi.stubGlobal('fetch',fetcher);
 const {readCatalogBookmark,changeCatalogBookmark}=await import('./catalog-bookmark-client');
 await expect(changeCatalogBookmark(owner,id,{saved:true,expectedVersion:0},'!')).rejects.toMatchObject({status:400});expect(fetcher).not.toHaveBeenCalled();
 await expect(readCatalogBookmark(owner,id)).rejects.toMatchObject({status:401});await expect(readCatalogBookmark(owner,id)).rejects.toMatchObject({status:412});
 await expect(changeCatalogBookmark(owner,id,{saved:true,expectedVersion:0},key)).rejects.toMatchObject({status:409});await expect(changeCatalogBookmark(owner,id,{saved:true,expectedVersion:0},key)).rejects.toMatchObject({status:429});
});
it('rejects stale or unrelated write receipts while allowing a current unavailable saved state',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({csrfToken:'csrf'})).mockResolvedValueOnce(response({...state,entryId:other})).mockResolvedValueOnce(response({...state,version:0})).mockResolvedValueOnce(response({...state,version:2,available:false}));vi.stubGlobal('fetch',fetcher);
 const {changeCatalogBookmark}=await import('./catalog-bookmark-client');const body={saved:false,expectedVersion:1};
 await expect(changeCatalogBookmark(owner,id,body,key)).rejects.toMatchObject({status:0});await expect(changeCatalogBookmark(owner,id,body,key)).rejects.toMatchObject({status:0});
 expect(await changeCatalogBookmark(owner,id,body,key)).toEqual({...state,version:2,available:false});
});
it('ends on queue timeout without releasing another operation or sending a delayed write',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);const {withAuthLock}=await import('../auth/auth-client');const {changeCatalogBookmark}=await import('./catalog-bookmark-client');
 let release!:()=>void,held=true;const gate=new Promise<void>(resolve=>{release=resolve;});const holder=withAuthLock(async()=>{await gate;held=false;});await Promise.resolve();
 const pending=changeCatalogBookmark(owner,id,{saved:true,expectedVersion:0},key),assertion=expect(pending).rejects.toMatchObject({status:0});await vi.advanceTimersByTimeAsync(10000);await assertion;
 expect(held).toBe(true);expect(fetcher).not.toHaveBeenCalled();release();await holder;await vi.runAllTimersAsync();expect(fetcher).not.toHaveBeenCalled();
});
it('does not write after caller cancellation during configuration',async()=>{
 const controller=new AbortController();let release!:(value:Response)=>void;const waiting=new Promise<Response>(resolve=>{release=resolve;});const fetcher=vi.fn().mockReturnValueOnce(waiting);vi.stubGlobal('fetch',fetcher);
 const {changeCatalogBookmark}=await import('./catalog-bookmark-client');const pending=changeCatalogBookmark(owner,id,{saved:true,expectedVersion:0},key,controller.signal),assertion=expect(pending).rejects.toMatchObject({status:0});
 await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1));controller.abort();await assertion;release(response({csrfToken:'csrf'}));await new Promise(resolve=>setTimeout(resolve,0));
 expect(fetcher.mock.calls.filter(call=>call[1]?.method==='POST')).toHaveLength(0);
});
it('cancels a queued list read without exposing data or releasing another account operation',async()=>{
 const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);const {withAuthLock}=await import('../auth/auth-client');const {readCatalogBookmarks}=await import('./catalog-bookmark-client');
 let release!:()=>void,held=true;const gate=new Promise<void>(resolve=>{release=resolve;});const holder=withAuthLock(async()=>{await gate;held=false;});await Promise.resolve();
 const controller=new AbortController(),pending=readCatalogBookmarks(owner,undefined,controller.signal),assertion=expect(pending).rejects.toMatchObject({status:0});controller.abort();await assertion;
 expect(held).toBe(true);expect(fetcher).not.toHaveBeenCalled();release();await holder;await new Promise(resolve=>setTimeout(resolve,0));expect(fetcher).not.toHaveBeenCalled();
});
