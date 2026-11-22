import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174099';
const fields={nickname:'营地冒险家',avatarMediaId:null,bio:'',interestIds:[]};
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('本人资料携带Cookie且禁止缓存，白名单丢弃邮箱等额外字段',async()=>{
  const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{userId:id,publishedProfile:fields,pendingProfile:null,gameProfile:null,email:'private'}})));vi.stubGlobal('fetch',fetcher);
  const {readOwnProfile}=await import('./profile-client');const data=await readOwnProfile();expect(data).not.toHaveProperty('email');expect(fetcher).toHaveBeenCalledWith('/api/v1/me/profile',{credentials:'include',cache:'no-store'});
});
it('公开资料不携带Cookie、禁用缓存且编码路径',async()=>{
  const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{userId:id,...fields,pendingProfile:fields}})));vi.stubGlobal('fetch',fetcher);
  const {readPublicProfile}=await import('./profile-client');expect(await readPublicProfile('bad/id')).not.toHaveProperty('pendingProfile');expect(fetcher).toHaveBeenCalledWith('/api/v1/users/bad%2Fid',{credentials:'omit',cache:'no-store'});
});
it.each([401,404,503])('读取失败%s不会透传内部响应或伪造资料',async status=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('secret provider data',{status})));const {readOwnProfile}=await import('./profile-client');await expect(readOwnProfile()).rejects.toMatchObject({status});await expect(readOwnProfile()).rejects.not.toThrow('secret');
});
it('网络异常与畸形响应统一失败，不使用本机演示数据补全',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockRejectedValueOnce(Error('private')).mockResolvedValueOnce(new Response(JSON.stringify({data:{nickname:'本机昵称'}}))));const {readOwnProfile}=await import('./profile-client');for(let i=0;i<2;i++)await expect(readOwnProfile()).rejects.toMatchObject({status:0});
});
const authConfig=()=>new Response(JSON.stringify({data:{enabled:true,channel:'isolated-test',development:true,csrfToken:'token-1',policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'}}}));
it('审核状态读取携带Cookie且解码待审与驳回',async()=>{
  const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{pending:{...fields,nickname:'待审昵称'},rejected:{fields,reason:'理由',reviewedAt:'2026-10-30T08:00:00.000Z'}}})));
  vi.stubGlobal('fetch',fetcher);
  const {readOwnReviewStatus}=await import('./profile-client');
  const status=await readOwnReviewStatus();
  expect(status.pending?.nickname).toBe('待审昵称');
  expect(status.rejected?.reason).toBe('理由');
  expect(fetcher).toHaveBeenCalledWith('/api/v1/me/profile/review',{credentials:'include',cache:'no-store'});
});
it('提交资料修改使用PUT、CSRF与白名单字段，403后自动重试一次',async()=>{
  const okResponse=new Response(JSON.stringify({data:{userId:id,publishedProfile:fields,pendingProfile:{...fields,nickname:'新昵称'},gameProfile:null}}));
  const fetcher=vi.fn().mockResolvedValueOnce(authConfig()).mockResolvedValueOnce(new Response('csrf expired',{status:403})).mockResolvedValueOnce(authConfig()).mockResolvedValueOnce(okResponse);
  vi.stubGlobal('fetch',fetcher);
  const {updateOwnProfile}=await import('./profile-client');
  const data=await updateOwnProfile({nickname:'新昵称',bio:'新简介'});
  expect(data.pendingProfile?.nickname).toBe('新昵称');
  const putCall=fetcher.mock.calls[1] as unknown as [string,RequestInit];
  expect(putCall[0]).toBe('/api/v1/me/profile');
  expect(putCall[1].method).toBe('PUT');
  expect(JSON.parse(String(putCall[1].body))).toEqual({nickname:'新昵称',bio:'新简介'});
  expect((putCall[1].headers as Record<string,string>)['X-CSRF-Token']).toBe('token-1');
});
it('提交失败映射状态且不透传内部信息',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(authConfig()).mockResolvedValueOnce(new Response('secret',{status:400})));
  const {updateOwnProfile}=await import('./profile-client');
  await expect(updateOwnProfile({nickname:'新昵称',bio:''})).rejects.toMatchObject({status:400});
  await expect(updateOwnProfile({nickname:'新昵称',bio:''})).rejects.not.toThrow('secret');
});

it('提交头像时携带预期账号并只在正文发送媒体ID',async()=>{
 const withAvatar={...fields,avatarMediaId:id};
 const fetcher=vi.fn().mockResolvedValueOnce(authConfig()).mockResolvedValueOnce(new Response(JSON.stringify({data:{userId:id,publishedProfile:fields,pendingProfile:withAvatar,gameProfile:null}})));
 vi.stubGlobal('fetch',fetcher);
 const {updateOwnProfile}=await import('./profile-client');
 const data=await updateOwnProfile({nickname:'新昵称',bio:'',avatarMediaId:id,owner:id});
 expect(data.pendingProfile?.avatarMediaId).toBe(id);
 const [,request]=fetcher.mock.calls[1] as unknown as [string,RequestInit];
 expect(JSON.parse(String(request.body))).toEqual({nickname:'新昵称',bio:'',avatarMediaId:id});
 expect((request.headers as Record<string,string>)['X-Expected-Account']).toBe(id);
});
