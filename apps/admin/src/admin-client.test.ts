import {beforeEach,expect,it,vi} from 'vitest';
const identity={loginName:'operator-test',roles:[{code:'SUPER_ADMIN',scope:'GLOBAL',boardId:null,boardName:null}],expiresAt:'2026-11-01T00:00:00.000Z',freshPasswordUntil:'2026-10-30T09:00:00.000Z'};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('只请求独立后台路径，写入携带Cookie和独立CSRF，不向社区发送管理员密码',async()=>{const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'test-csrf'})).mockResolvedValueOnce(response({authenticated:true,identity}));vi.stubGlobal('fetch',fetcher);const {loginAdmin}=await import('./admin-client');expect(await loginAdmin('operator-test','isolated test password')).toEqual(identity);expect(fetcher.mock.calls[1][0]).toBe('/api/admin/v1/auth/login');expect(fetcher.mock.calls[1][1]).toMatchObject({credentials:'include',cache:'no-store',method:'POST',headers:{'X-CSRF-Token':'test-csrf','Content-Type':'application/json'}});expect(fetcher.mock.calls.every(([url])=>String(url).startsWith('/api/admin/v1/'))).toBe(true);});
it('登录响应拒绝畸形身份，忽略额外秘密字段',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'test-csrf'})).mockResolvedValueOnce(response({authenticated:true,identity:{...identity,password:'must drop'}})).mockResolvedValueOnce(response({authenticated:true,identity:{loginName:'bad'}})));const {loginAdmin,readAdminSession}=await import('./admin-client');expect(await loginAdmin('operator-test','isolated test password')).not.toHaveProperty('password');await expect(readAdminSession()).rejects.toMatchObject({status:0});});
it('认证失败不透传服务端详情，不因401或网络不确定自动重试密码',async()=>{const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'test-csrf'})).mockResolvedValueOnce(new Response('private error',{status:401}));vi.stubGlobal('fetch',fetcher);const {loginAdmin}=await import('./admin-client');await expect(loginAdmin('operator-test','isolated test password')).rejects.toThrow('管理员账号或密码未通过验证');expect(fetcher).toHaveBeenCalledTimes(2);});
it('CSRF只重取配置重试一次，审计读取同样禁用缓存',async()=>{const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'first'})).mockResolvedValueOnce(new Response('',{status:403})).mockResolvedValueOnce(response({enabled:true,csrfToken:'second'})).mockResolvedValueOnce(response({authenticated:true,identity})).mockResolvedValueOnce(response({items:[],nextCursor:null,hasMore:false}));vi.stubGlobal('fetch',fetcher);const {loginAdmin,readAdminAudit}=await import('./admin-client');await loginAdmin('operator-test','isolated test password');await readAdminAudit('cursor+value');expect(fetcher.mock.calls[3][1].headers['X-CSRF-Token']).toBe('second');expect(fetcher.mock.calls[4][0]).toBe('/api/admin/v1/auth/audit?cursor=cursor%2Bvalue');expect(fetcher.mock.calls[4][1]).toMatchObject({credentials:'include',cache:'no-store'});});
it('审核队列只读取后台接口、丢弃非白名单字段',async()=>{
  const fields={nickname:'待审核昵称',bio:'待审核简介',avatarMediaId:null,interestIds:[]};
  const id='123e4567-e89b-42d3-a456-426614174099';
  const fetcher=vi.fn().mockResolvedValue(response({items:[{id,userId:id,submitted:{...fields,email:'secret@example.test'},currentPublic:fields,misleading:false,createdAt:'2026-10-30T08:00:00.000Z',email:'secret@example.test'}],hasMore:false,nextCursor:null}));
  vi.stubGlobal('fetch',fetcher);
  const {readProfileReviews}=await import('./admin-client');
  const page=await readProfileReviews('cursor+value');
  expect(page.items[0]).not.toHaveProperty('email');
  expect(page.items[0].submitted).not.toHaveProperty('email');
  expect(fetcher.mock.calls[0][0]).toBe('/api/admin/v1/profile-reviews?cursor=cursor%2Bvalue');
  expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store'});
});
it('审核冲突明确返回409且不自动重试，避免重复批准',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'test-csrf'})).mockResolvedValueOnce(new Response('private error',{status:409}));
  vi.stubGlobal('fetch',fetcher);
  const {approveProfileReview}=await import('./admin-client');
  await expect(approveProfileReview('old/revision')).rejects.toMatchObject({status:409,message:'该条待审已被处理或撤回，请刷新队列。'});
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toBe('/api/admin/v1/profile-reviews/old%2Frevision/approve');
  expect(fetcher.mock.calls[1][1]).toMatchObject({method:'POST',credentials:'include',cache:'no-store',headers:{'X-CSRF-Token':'test-csrf','Content-Type':'application/json'}});
});
