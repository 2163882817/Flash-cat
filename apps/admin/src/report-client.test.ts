import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174004',at='2026-11-04T12:00:00.000Z';
const item={id,postId:id,version:2,status:'SUBMITTED',result:null,createdAt:at,updatedAt:at,title:'测试标题',body:'公开正文至少十个字符的内容。',reviewCaseId:id,count:1,submissions:[{reason:'SPAM',details:'说明',evidence:'',reporterId:'secret'}]};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('举报队列绑定后台账号且排除举报人身份',async()=>{
 const fetcher=vi.fn().mockResolvedValue(response({items:[item],hasMore:false,nextCursor:null}));vi.stubGlobal('fetch',fetcher);
 const {readReportCases}=await import('./admin-client');const page=await readReportCases('SUBMITTED','operator-test');expect(JSON.stringify(page)).not.toContain('secret');
 expect(fetcher.mock.calls[0][0]).toBe('/api/admin/v1/reports?state=SUBMITTED');expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Admin':'operator-test'}});
});
it('审核冲突返回409且不重试',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'token'})).mockResolvedValueOnce(new Response('',{status:409}));vi.stubGlobal('fetch',fetcher);
 const {decideReportCase}=await import('./admin-client');await expect(decideReportCase(id,{expectedVersion:2,status:'ACTIONED',result:'处理'},'operator-test')).rejects.toMatchObject({status:409});
 expect(fetcher).toHaveBeenCalledTimes(2);expect(fetcher.mock.calls[1][1]).toMatchObject({method:'POST',headers:{'X-Expected-Admin':'operator-test','X-CSRF-Token':'token'}});
});
