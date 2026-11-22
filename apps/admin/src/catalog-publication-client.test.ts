import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174000',other='123e4567-e89b-42d3-a456-426614174001',entry='123e4567-e89b-42d3-a456-426614174002',review='123e4567-e89b-42d3-a456-426614174003',publicationId='123e4567-e89b-42d3-a456-426614174004',time='2026-11-12T12:09:01.421Z';
const input={expectedVersion:1,baseRevisionNo:1,expectedPublicationId:null,reason:'核对完成'};
const publication={id:publicationId,entryId:entry,submissionId:id,reviewId:review,version:1,baseRevisionNo:1,previousPublicationId:null,publishedBy:'editor-one',reason:input.reason,createdAt:time};
const state={submissionId:id,currentPublicationId:publicationId,publication,eligibility:'PUBLISHED'};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('binds publication reads to the expected administrator and submission',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({...state,submissionId:other,publication:{...publication,submissionId:other}}));vi.stubGlobal('fetch',fetcher);
 const {readCatalogPublication}=await import('./admin-client');await expect(readCatalogPublication('editor-one',id)).rejects.toMatchObject({status:0});expect(fetcher.mock.calls[0][0]).toBe(`/api/admin/v1/catalog-edit-publications/${id}`);expect(fetcher.mock.calls[0][1].headers['X-Expected-Admin']).toBe('editor-one');
});
it('retries the same publication body after a transient error and checks the receipt',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'csrf'})).mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(response(state));vi.stubGlobal('fetch',fetcher);
 const {publishCatalogEdit}=await import('./admin-client');await expect(publishCatalogEdit('editor-one',id,input)).rejects.toMatchObject({status:503});expect((await publishCatalogEdit('editor-one',id,input)).publication?.id).toBe(publicationId);
 const posts=fetcher.mock.calls.filter(c=>c[1]?.method==='POST');expect(posts).toHaveLength(2);for(const [url,options] of posts){expect(url).toBe(`/api/admin/v1/catalog-edit-publications/${id}/publish`);expect(JSON.parse(options.body)).toEqual(input);expect(options.headers).toMatchObject({'X-Expected-Admin':'editor-one','X-CSRF-Token':'csrf'});}
});
it('rejects receipts for a different object, version, source, publisher, reason or previous publication',async()=>{
 const mutations=[{submissionId:other,publication:{...publication,submissionId:other}},{publication:{...publication,version:2}},{publication:{...publication,baseRevisionNo:2}},{publication:{...publication,publishedBy:'editor-two'}},{publication:{...publication,reason:'altered'}},{publication:{...publication,previousPublicationId:other}}];
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'csrf'}));for(const change of mutations)fetcher.mockResolvedValueOnce(response({...state,...change}));vi.stubGlobal('fetch',fetcher);
 const {publishCatalogEdit}=await import('./admin-client');for(const ignored of mutations){void ignored;await expect(publishCatalogEdit('editor-one',id,input)).rejects.toMatchObject({status:0});}
});
