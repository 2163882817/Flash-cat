import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const owner='123e4567-e89b-42d3-a456-426614174000',entry='123e4567-e89b-42d3-a456-426614174001',publication='123e4567-e89b-42d3-a456-426614174002',id='123e4567-e89b-42d3-a456-426614174003',other='123e4567-e89b-42d3-a456-426614174004',time='2026-11-14T12:09:01.421Z';
const input={entryId:entry,publicationId:publication,field:'defense',proposedValue:'0',reason:'核对来源',evidenceUrl:'https://wiki.biligame.com/lumi/fire'} as const;
const receipt={...input,id,targetName:'小火喵',publishedVersion:1,state:'SUBMITTED',result:null,version:1,createdAt:time,updatedAt:time};
const response=(v:unknown)=>new Response(JSON.stringify({data:v}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
it('preserves owner, CSRF, idempotency key and exact input across transient failure and retry',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({csrfToken:'csrf'})).mockResolvedValueOnce(new Response('{}',{status:503})).mockResolvedValueOnce(response(receipt));vi.stubGlobal('fetch',fetcher);
 const {submitCatalogCorrection}=await import('./catalog-correction-client');await expect(submitCatalogCorrection(owner,input,'same-key')).rejects.toMatchObject({status:503});expect(await submitCatalogCorrection(owner,input,'same-key')).toEqual(receipt);
 const writes=fetcher.mock.calls.filter(call=>call[1]?.method==='POST');expect(writes).toHaveLength(2);for(const [url,options] of writes){expect(url).toBe('/api/v1/catalog-corrections');expect(JSON.parse(options.body)).toEqual(input);expect(options).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner,'X-CSRF-Token':'csrf','Idempotency-Key':'same-key'}});}
});
it('rejects forged receipts, internal fields and another object',async()=>{
 const fakes=[{...receipt,entryId:other},{...receipt,publicationId:other},{...receipt,reason:'伪造'},{...receipt,proposedValue:'1'},{...receipt,ownerId:other}];
 const fetcher=vi.fn().mockResolvedValueOnce(response({csrfToken:'csrf'}));for(const value of fakes)fetcher.mockResolvedValueOnce(response(value));fetcher.mockResolvedValueOnce(response({...receipt,id:other}));vi.stubGlobal('fetch',fetcher);
 const {submitCatalogCorrection,readCatalogCorrection}=await import('./catalog-correction-client');for(const _fake of fakes)await expect(submitCatalogCorrection(owner,input,'same-key')).rejects.toMatchObject({status:0});await expect(readCatalogCorrection(owner,id)).rejects.toMatchObject({status:0});
});
it('scopes list and detail to expected owner and preserves authentication statuses',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({items:[receipt],hasMore:false,nextCursor:null})).mockResolvedValueOnce(new Response('{}',{status:401})).mockResolvedValueOnce(new Response('{}',{status:412}));vi.stubGlobal('fetch',fetcher);
 const {readCatalogCorrections,readCatalogCorrection}=await import('./catalog-correction-client');expect((await readCatalogCorrections(owner)).items).toEqual([receipt]);await expect(readCatalogCorrection(owner,id)).rejects.toMatchObject({status:401});await expect(readCatalogCorrections(owner)).rejects.toMatchObject({status:412});
 for(const [url,options] of fetcher.mock.calls){expect(url).toContain('/api/v1/me/catalog-corrections');expect(options).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner}});}
});
it('aborts active read on timeout and caller cancellation without returning a receipt',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn().mockImplementation((_url:string,options:RequestInit)=>new Promise((_resolve,reject)=>{const signal=options.signal!;if(signal.aborted)reject(Error('aborted'));else signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});}));vi.stubGlobal('fetch',fetcher);
 const {readCatalogCorrections,readCatalogCorrection}=await import('./catalog-correction-client');const pending=readCatalogCorrections(owner),assertion=expect(pending).rejects.toMatchObject({status:0});await vi.advanceTimersByTimeAsync(10000);await assertion;
 const controller=new AbortController(),next=readCatalogCorrection(owner,id,controller.signal),check=expect(next).rejects.toMatchObject({status:0});controller.abort();await check;
});
it('cancels queued reads and writes without releasing the shared lock or sending them later',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
 const {withAuthLock}=await import('../auth/auth-client');const {submitCatalogCorrection,readCatalogCorrections}=await import('./catalog-correction-client');
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let entered=false;const holder=withAuthLock(async()=>{entered=true;await gate;});await Promise.resolve();expect(entered).toBe(true);
 const write=submitCatalogCorrection(owner,input,'queued-key');const writeCheck=expect(write).rejects.toMatchObject({status:0});
 const controller=new AbortController();const read=readCatalogCorrections(owner,undefined,controller.signal);const readCheck=expect(read).rejects.toMatchObject({status:0});
 let nextEntered=false;const next=withAuthLock(async()=>{nextEntered=true;});controller.abort();await readCheck;await vi.advanceTimersByTimeAsync(10000);await writeCheck;
 expect(fetcher).not.toHaveBeenCalled();expect(nextEntered).toBe(false);release();await holder;await next;expect(nextEntered).toBe(true);expect(fetcher).not.toHaveBeenCalled();
});
