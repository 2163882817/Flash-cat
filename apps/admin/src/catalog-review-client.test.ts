import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174000',other='123e4567-e89b-42d3-a456-426614174001',entry='123e4567-e89b-42d3-a456-426614174002',reviewId='123e4567-e89b-42d3-a456-426614174003',time='2026-11-12T12:09:01.421Z';
const fields={name:'Candidate',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const submission={id,entryId:entry,version:1,currentVersion:1,baseRevisionNo:1,baseIsCurrent:true,state:'PENDING_REVIEW',review:null,fields,reason:'Correction',evidenceUrl:'https://wiki.biligame.com/lumi/fire',submittedBy:'editor-one',createdAt:time};
const item={submission,baseline:{...fields,name:'Original'},sourceUrl:'https://wiki.biligame.com/lumi/fire',eligibility:'ELIGIBLE'};
const input={expectedVersion:1,baseRevisionNo:1,action:'approve',reason:'Reviewed independently'} as const;
const decided={...item,submission:{...submission,state:'APPROVED',review:{id:reviewId,action:'approve',reason:input.reason,reviewedBy:'editor-two',createdAt:time}},eligibility:'DECIDED'};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('binds queue and detail requests to the expected administrator and rejects a different object',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({items:[item],hasMore:false,nextCursor:null})).mockResolvedValueOnce(response({...item,submission:{...submission,id:other}}));vi.stubGlobal('fetch',fetcher);
 const {readCatalogReviews,readCatalogReview}=await import('./admin-client');expect((await readCatalogReviews('editor-two','PENDING_REVIEW')).items).toHaveLength(1);await expect(readCatalogReview('editor-two',id)).rejects.toMatchObject({status:0});
 expect(fetcher.mock.calls[0][0]).toContain('/api/admin/v1/catalog-edit-reviews?');expect(fetcher.mock.calls[0][1].headers['X-Expected-Admin']).toBe('editor-two');expect(fetcher.mock.calls[1][1].headers['X-Expected-Admin']).toBe('editor-two');
});
it('retries the identical decision after a transient failure and validates the reviewer receipt',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'csrf'})).mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(response(decided));vi.stubGlobal('fetch',fetcher);
 const {decideCatalogReview}=await import('./admin-client');await expect(decideCatalogReview('editor-two',id,input)).rejects.toMatchObject({status:503});expect((await decideCatalogReview('editor-two',id,input)).submission.review?.action).toBe('approve');
 const calls=fetcher.mock.calls.filter(call=>call[1]?.method==='POST');expect(calls).toHaveLength(2);for(const [url,options] of calls){expect(url).toBe(`/api/admin/v1/catalog-edit-reviews/${id}/decide`);expect(JSON.parse(options.body)).toEqual(input);expect(options.headers).toMatchObject({'X-Expected-Admin':'editor-two','X-CSRF-Token':'csrf'});}
});
it('refuses mismatched decisions, reviewer identities, unsafe sources and fake publication',async()=>{
 const cases=[{...decided,submission:{...decided.submission,id:other}},{...decided,submission:{...decided.submission,review:{...decided.submission.review,reason:'changed'}}},{...decided,submission:{...decided.submission,review:{...decided.submission.review,reviewedBy:'editor-three'}}},{...decided,sourceUrl:'javascript:alert(1)'},{...decided,submission:{...decided.submission,state:'PUBLISHED'}}];
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'csrf'}));for(const value of cases)fetcher.mockResolvedValueOnce(response(value));vi.stubGlobal('fetch',fetcher);
 const {decideCatalogReview}=await import('./admin-client');for(let i=0;i<cases.length;i++)await expect(decideCatalogReview('editor-two',id,input)).rejects.toMatchObject({status:0});
});
