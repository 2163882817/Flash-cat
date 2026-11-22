import {beforeEach,expect,it,vi} from 'vitest';
import {decodeQuestionImageGrant} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174099';
const grant={mediaId:id,uploadToken:'ab'.repeat(32),expiresAt:'2026-11-04T12:00:00.000Z'};
const pending={mediaId:id,status:'PENDING_UPLOAD',technicalChecked:false,width:null,height:null};
const checked={mediaId:id,status:'PROCESSING',technicalChecked:true,width:20,height:30};
const data=(value:unknown)=>new Response(JSON.stringify({data:value}));
const config=()=>data({enabled:true,channel:'smtp',development:true,csrfToken:'csrf-token',policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'}});
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('申请凭证和原始图片上传携带当前账号、CSRF 与上传令牌',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(data(grant)).mockResolvedValueOnce(data(pending));vi.stubGlobal('fetch',fetcher);
  const file=new File(['file bytes'],'test.png',{type:'image/png'}),client=await import('./question-media-client');
  const issued=await client.grantQuestionImage(file,id);await client.uploadQuestionImage(file,issued,id);
  expect(fetcher.mock.calls[1][0]).toBe('/api/v1/question-images');
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:file.size});
  expect(fetcher.mock.calls[2][0]).toBe('/api/v1/question-images/'+id+'/bytes');
  expect(fetcher.mock.calls[2][1]).toMatchObject({method:'PUT',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/octet-stream','X-CSRF-Token':'csrf-token','X-Expected-Account':id,'X-Upload-Token':grant.uploadToken},body:file});
});
it('读取状态和私有预览带账号条件，不把无效响应当成图片',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(data(checked)).mockResolvedValueOnce(new Response('not an image',{headers:{'content-type':'text/html'}}));vi.stubGlobal('fetch',fetcher);
  const client=await import('./question-media-client');expect(await client.readQuestionImage(id,id)).toEqual(checked);
  await expect(client.readQuestionImagePreview(id,id,new AbortController().signal)).rejects.toMatchObject({status:0});
  for(const call of fetcher.mock.calls)expect(call[1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':id}});
});
it('上传网络失败不自动重试，完成接口失败不伪造成成功',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(config()).mockRejectedValueOnce(Error('network'));vi.stubGlobal('fetch',fetcher);
  const client=await import('./question-media-client');
  await expect(client.uploadQuestionImage(new File(['x'],'x.jpg',{type:'image/jpeg'}),decodeQuestionImageGrant(grant),id)).rejects.toMatchObject({status:0});
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockResolvedValueOnce(new Response('{}',{status:409}));
  await expect(client.completeQuestionImage(id,id)).rejects.toMatchObject({status:409});
  expect(fetcher).toHaveBeenCalledTimes(3);
});
