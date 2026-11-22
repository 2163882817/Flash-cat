import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174099',owner='123e4567-e89b-42d3-a456-426614174098',operation='123e4567-e89b-42d3-a456-426614174097';
const payload={kind:'CREATE' as const,type:'QUESTION' as const,title:'',body:'未完成',version:'',submissionKey:id};
const cloud={id,revision:1,payload,updatedAt:'2026-11-07T00:00:00.000Z',expiresAt:'2027-02-05T00:00:00.000Z',expiresSoon:false};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
const config=()=>response({enabled:true,channel:'smtp',development:true,csrfToken:'token-1',policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'}});
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('创建、更新草稿分别携带条件、原账号及操作标识',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(response(cloud)).mockResolvedValueOnce(response({...cloud,revision:2}));vi.stubGlobal('fetch',fetcher);
 const {saveCloudDraft}=await import('./draft-client');await saveCloudDraft(id,0,payload,operation,owner);await saveCloudDraft(id,1,payload,operation,owner);
 expect(fetcher.mock.calls[1][1]).toMatchObject({method:'PUT',credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner,'X-CSRF-Token':'token-1','If-None-Match':'*'}});
 expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({operationId:operation,payload});
 expect(fetcher.mock.calls[2][1]).toMatchObject({method:'PUT',headers:{'X-Expected-Account':owner,'If-Match':'"1"'}});
});
it('409与断网明确失败且不会自动重放写入',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(new Response('{}',{status:409})).mockRejectedValueOnce(Error('offline'));vi.stubGlobal('fetch',fetcher);
 const {saveCloudDraft}=await import('./draft-client');await expect(saveCloudDraft(id,1,payload,operation,owner)).rejects.toMatchObject({status:409});await expect(saveCloudDraft(id,1,payload,operation,owner)).rejects.toMatchObject({status:0});expect(fetcher).toHaveBeenCalledTimes(3);
});
it('读取草稿使用账号条件与禁缓存，解析结果丢弃多余字段',async()=>{
 const fetcher=vi.fn().mockResolvedValue(response({...cloud,privateOther:'hidden'}));vi.stubGlobal('fetch',fetcher);const {readCloudDraft}=await import('./draft-client');
 expect(await readCloudDraft(id,owner)).toEqual(cloud);expect(fetcher.mock.calls[0][1]).toMatchObject({cache:'no-store',credentials:'include',headers:{'X-Expected-Account':owner}});
});
