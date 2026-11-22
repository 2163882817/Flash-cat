import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174099',key='0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10';
const input={title:'我的问题',body:'这是需要帮助的问题正文。',version:'版本未说明'};
const dto={id,authorId:id,status:'PENDING_REVIEW',revision:1,...input,createdAt:'2026-10-31T01:00:00.000Z'};
const config=()=>new Response(JSON.stringify({data:{enabled:true,channel:'smtp',development:true,csrfToken:'token-1',policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'}}}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('提交请求携带CSRF和幂等键；不确定的网络失败不自动重试',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(config()).mockRejectedValueOnce(Error('private network error'));
  vi.stubGlobal('fetch',fetcher);
  const {submitQuestion}=await import('./question-client');
  await expect(submitQuestion(input,key,id)).rejects.toMatchObject({status:0});
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toBe('/api/v1/questions');
  expect(fetcher.mock.calls[1][1]).toMatchObject({method:'POST',credentials:'include',cache:'no-store',headers:{'X-CSRF-Token':'token-1','Idempotency-Key':key,'X-Expected-Account':id}});
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual(input);
});
it('本人详情只读取私有接口，响应经解码丢弃额外字段',async()=>{
  const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{...dto,privateNote:'secret'}})));vi.stubGlobal('fetch',fetcher);
  const {readQuestion}=await import('./question-client');
  expect(await readQuestion(id,id)).not.toHaveProperty('privateNote');
  expect(fetcher.mock.calls[0][0]).toBe('/api/v1/me/questions/'+id);
  expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':id}});
});
it('服务端409不被伪造成提交成功，也不会透传内部内容',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(new Response('private',{status:409}));vi.stubGlobal('fetch',fetcher);
  const {submitQuestion}=await import('./question-client');
  await expect(submitQuestion(input,key,id)).rejects.toMatchObject({status:409});
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('状态读取使用本人条件且剥离额外字段，服务错误不能视作隐藏',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({data:{id,status:'HIDDEN',title:'不得显示'}}))).mockResolvedValueOnce(new Response('{}',{status:503}));
  vi.stubGlobal('fetch',fetcher);const {readQuestionAvailability}=await import('./question-client');
  expect(await readQuestionAvailability(id,id)).toEqual({id,status:'HIDDEN'});
  expect(fetcher.mock.calls[0][0]).toBe('/api/v1/me/questions/'+id+'/status');
  expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':id}});
  await expect(readQuestionAvailability(id,id)).rejects.toMatchObject({status:503});
});

it('提交修订携带 If-Match 与账号条件，冲突不自动重试',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(new Response('{}',{status:409}));vi.stubGlobal('fetch',fetcher);
 const {submitQuestionRevision}=await import('./question-client');await expect(submitQuestionRevision(id,input,key,1,id)).rejects.toMatchObject({status:409});
 expect(fetcher).toHaveBeenCalledTimes(2);expect(fetcher.mock.calls[1][0]).toBe('/api/v1/me/questions/'+id+'/revisions');
 expect(fetcher.mock.calls[1][1]).toMatchObject({method:'POST',headers:{'X-CSRF-Token':'token-1','Idempotency-Key':key,'X-Expected-Account':id,'If-Match':'"1"'}});
});

it('社区创建与修订的分类校验失败保留422，并提示核对分类',async()=>{
 for(const mode of ['create','revision'] as const){
  vi.resetModules();
  const fetcher=vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(new Response('{}',{status:422}));
  vi.stubGlobal('fetch',fetcher);
  const client=await import('./question-client');
  const submit=mode==='create'?client.submitCommunityPost({...input,type:'QUESTION'},key,id):client.submitCommunityPostRevision(id,{...input,type:'QUESTION'},key,1,id);
  await expect(submit).rejects.toMatchObject({status:422,message:expect.stringContaining('分类')});
  expect(fetcher).toHaveBeenCalledTimes(2);
 }
});
