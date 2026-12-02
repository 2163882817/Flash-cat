import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const owner='123e4567-e89b-42d3-a456-426614174000',entry='123e4567-e89b-42d3-a456-426614174001',publication='123e4567-e89b-42d3-a456-426614174002',id='123e4567-e89b-42d3-a456-426614174003',supplementId='123e4567-e89b-42d3-a456-426614174004',other='123e4567-e89b-42d3-a456-426614174005',time='2026-11-14T12:09:01.421Z';
const receipt={entryId:entry,publicationId:publication,field:'defense',proposedValue:'0',reason:'核对来源',evidenceUrl:'https://wiki.biligame.com/lumi/fire',id,targetName:'小火喵',publishedVersion:1,state:'NEEDS_INFO',result:'请补充',version:3,createdAt:time,updatedAt:time};
const input={expectedVersion:2,explanation:'补充说明',evidenceUrl:'https://example.test/source'} as const;
const result={receipt,supplement:{...input,id:supplementId,correctionId:id,createdAt:time}};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
it('submits the same owner-bound body after an uncertain response and verifies the returned supplement',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({csrfToken:'csrf'})).mockResolvedValueOnce(new Response('{}',{status:503})).mockResolvedValueOnce(response(result));vi.stubGlobal('fetch',fetcher);
 const {submitCatalogCorrectionSupplement}=await import('./catalog-correction-client');await expect(submitCatalogCorrectionSupplement(owner,id,input)).rejects.toMatchObject({status:503});expect(await submitCatalogCorrectionSupplement(owner,id,input)).toEqual(result);
 const calls=fetcher.mock.calls.filter(call=>call[1]?.method==='POST');expect(calls).toHaveLength(2);for(const [url,options] of calls){expect(url).toBe('/api/v1/me/catalog-corrections/'+id+'/supplement');expect(JSON.parse(options.body)).toEqual(input);expect(options.headers).toMatchObject({'X-Expected-Account':owner,'X-CSRF-Token':'csrf'});}
});
it('reads only the requested receipt and rejects forged supplements or hidden fields',async()=>{
 const forged=[{...result,receipt:{...receipt,id:other}},{...result,supplement:{...result.supplement,correctionId:other}},{...result,supplement:{...result.supplement,explanation:'伪造'}},{...result,supplement:{...result.supplement,ownerId:other}}];
 const fetcher=vi.fn().mockResolvedValueOnce(response(result)).mockResolvedValueOnce(response({csrfToken:'csrf'}));for(const item of forged)fetcher.mockResolvedValueOnce(response(item));vi.stubGlobal('fetch',fetcher);
 const {readCatalogCorrectionFollowup,submitCatalogCorrectionSupplement}=await import('./catalog-correction-client');expect(await readCatalogCorrectionFollowup(owner,id)).toEqual(result);for(const _ of forged)await expect(submitCatalogCorrectionSupplement(owner,id,input)).rejects.toMatchObject({status:0});
 expect(fetcher.mock.calls[0]![1].headers['X-Expected-Account']).toBe(owner);
});
it('cancels while waiting for the shared lock without sending a late supplement',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
 const {withAuthLock}=await import('../auth/auth-client');const {submitCatalogCorrectionSupplement}=await import('./catalog-correction-client');
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});const holder=withAuthLock(async()=>{await gate;});await Promise.resolve();
 const pending=submitCatalogCorrectionSupplement(owner,id,input),assertion=expect(pending).rejects.toMatchObject({status:0});await vi.advanceTimersByTimeAsync(10000);await assertion;expect(fetcher).not.toHaveBeenCalled();release();await holder;await vi.runAllTimersAsync();expect(fetcher).not.toHaveBeenCalled();
});
