import {beforeEach,expect,it,vi} from 'vitest';
import {decodeObjectId} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174004',key='0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10',at='2026-11-04T12:00:00.000Z';
const config=()=>new Response(JSON.stringify({data:{enabled:true,channel:'smtp',development:true,csrfToken:'token',policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'}}}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('举报提交绑定本人和幂等键，失败不会自动重试',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(new Response('{}',{status:503}));vi.stubGlobal('fetch',fetcher);
 const {submitPostReport}=await import('./report-client');await expect(submitPostReport({postId:decodeObjectId(id),reason:'SPAM',details:'说明',evidence:''},key,id)).rejects.toMatchObject({status:503});
 expect(fetcher).toHaveBeenCalledTimes(2);expect(fetcher.mock.calls[1][0]).toBe('/api/v1/reports');expect(fetcher.mock.calls[1][1]).toMatchObject({method:'POST',credentials:'include',headers:{'Idempotency-Key':key,'X-Expected-Account':id,'X-CSRF-Token':'token'}});
});
it('私人回执使用当前账号条件并过滤额外身份字段',async()=>{
 const item={id,postId:id,reason:'SPAM',details:'说明',evidence:'',status:'SUBMITTED',result:null,createdAt:at,updatedAt:at,reporterId:'private'};
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{items:[item],hasMore:false,nextCursor:null}})));vi.stubGlobal('fetch',fetcher);
 const {readReportReceipts}=await import('./report-client');const result=await readReportReceipts(id);expect(result.items[0]).not.toHaveProperty('reporterId');expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':id}});
});
