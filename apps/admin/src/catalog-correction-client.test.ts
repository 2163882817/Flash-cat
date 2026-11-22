import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174002',other='123e4567-e89b-42d3-a456-426614174004',entryId='123e4567-e89b-42d3-a456-426614174000',publicationId='123e4567-e89b-42d3-a456-426614174001',eventId='123e4567-e89b-42d3-a456-426614174003',time='2026-11-14T12:09:01.421Z';
const fields={name:'小火喵',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const receipt={entryId,publicationId,field:'defense',proposedValue:'0',reason:'核对来源',evidenceUrl:'https://wiki.biligame.com/lumi/fire',id,targetName:'小火喵',publishedVersion:1,state:'SUBMITTED',result:null,version:1,createdAt:time,updatedAt:time};
const item={receipt,supplement:null,targetFields:fields,currentPublication:null,canDecide:true,decisions:[]};
const input={expectedVersion:1,state:'NEEDS_INFO',result:'请补充来源',publicationId:null,duplicateId:null} as const;
const decided={...item,receipt:{...receipt,state:input.state,result:input.result,version:2},decisions:[{...input,id:eventId,decidedBy:'editor-one',createdAt:time}]};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});

it('binds listing and detail to expected admin and rejects another object',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({items:[item],hasMore:false,nextCursor:null})).mockResolvedValueOnce(response({...item,receipt:{...receipt,id:other}}));vi.stubGlobal('fetch',fetcher);
 const {readAdminCatalogCorrections,readAdminCatalogCorrection}=await import('./admin-client');
 expect((await readAdminCatalogCorrections('editor-one','SUBMITTED')).items).toHaveLength(1);await expect(readAdminCatalogCorrection('editor-one',id)).rejects.toMatchObject({status:0});
 expect(fetcher.mock.calls[0]![0]).toContain('/api/admin/v1/catalog-corrections?state=SUBMITTED');for(const [,options] of fetcher.mock.calls)expect(options.headers['X-Expected-Admin']).toBe('editor-one');
});
it('keeps the same decision after an uncertain failure and verifies the returned event',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'csrf'})).mockResolvedValueOnce(new Response('{}',{status:503})).mockResolvedValueOnce(response(decided));vi.stubGlobal('fetch',fetcher);
 const {decideAdminCatalogCorrection}=await import('./admin-client');await expect(decideAdminCatalogCorrection('editor-one',id,input)).rejects.toMatchObject({status:503});expect(await decideAdminCatalogCorrection('editor-one',id,input)).toEqual(decided);
 const calls=fetcher.mock.calls.filter(call=>call[1]?.method==='POST');expect(calls).toHaveLength(2);for(const [url,options] of calls){expect(url).toBe('/api/admin/v1/catalog-corrections/'+id+'/decide');expect(JSON.parse(options.body)).toEqual(input);expect(options.headers).toMatchObject({'X-Expected-Admin':'editor-one','X-CSRF-Token':'csrf'});}
});
it('rejects forged actor, reason, reference or extra private fields',async()=>{
 const cases=[{...decided,receipt:{...decided.receipt,id:other}},{...decided,decisions:[{...decided.decisions[0],decidedBy:'other-editor'}]},{...decided,receipt:{...decided.receipt,result:'changed'},decisions:[{...decided.decisions[0],result:'changed'}]},{...decided,receipt:{...decided.receipt,ownerId:other}}];
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'csrf'}));for(const value of cases)fetcher.mockResolvedValueOnce(response(value));vi.stubGlobal('fetch',fetcher);
 const {decideAdminCatalogCorrection}=await import('./admin-client');for(const _ of cases)await expect(decideAdminCatalogCorrection('editor-one',id,input)).rejects.toMatchObject({status:0});
});
it('cancels while queued without releasing the prior lock or sending a late write',async()=>{
 vi.useFakeTimers();let release!:()=>void;const holder=new Promise<void>(resolve=>{release=resolve;});let active=0,maxActive=0;
 vi.stubGlobal('navigator',{locks:{request:async(_name:string,run:()=>Promise<unknown>)=>{active++;maxActive=Math.max(maxActive,active);try{return await run();}finally{active--;}}}});
 const fetcher=vi.fn().mockImplementationOnce(()=>holder.then(()=>response({enabled:false})));vi.stubGlobal('fetch',fetcher);
 const {readAdminConfig,decideAdminCatalogCorrection}=await import('./admin-client');const first=readAdminConfig();await vi.advanceTimersByTimeAsync(1);
 const pending=decideAdminCatalogCorrection('editor-one',id,input),assertion=expect(pending).rejects.toMatchObject({status:0});await vi.advanceTimersByTimeAsync(10000);await assertion;
 expect(fetcher).toHaveBeenCalledTimes(1);expect(active).toBe(1);release();await first;await vi.runAllTimersAsync();expect(fetcher).toHaveBeenCalledTimes(1);expect(maxActive).toBe(1);
});
it('does not send a decision after cancellation while configuration is loading',async()=>{
 let release!:(value:Response)=>void;const fetcher=vi.fn().mockImplementationOnce(()=>new Promise<Response>(resolve=>{release=resolve;}));vi.stubGlobal('fetch',fetcher);
 const {decideAdminCatalogCorrection}=await import('./admin-client');const controller=new AbortController();
 const pending=decideAdminCatalogCorrection('editor-one',id,input,controller.signal),assertion=expect(pending).rejects.toMatchObject({status:0});
 await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1));controller.abort();await assertion;release(response({enabled:true,csrfToken:'csrf'}));
 await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1));await new Promise(resolve=>setTimeout(resolve,0));expect(fetcher).toHaveBeenCalledTimes(1);
});
