import {beforeEach,it,expect,vi} from 'vitest';
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
const config={csrfToken:'test-csrf',enabled:true,channel:'smtp',development:true,policy:{}};
it('验证码 POST 携带 Cookie 和 CSRF，不把认证值放入 URL',async()=>{const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({data:config}))).mockResolvedValueOnce(new Response(JSON.stringify({data:{challengeId:'request-id'}})));vi.stubGlobal('fetch',fetcher);const {authPost}=await import('./auth-client');await authPost('email/request',{email:'player@example.test',purpose:'REGISTER'});const [url,options]=fetcher.mock.calls[1];expect(url).toBe('/api/v1/auth/email/request');expect(options.credentials).toBe('include');expect(options.cache).toBe('no-store');expect(options.headers['X-CSRF-Token']).toBe('test-csrf');expect(JSON.parse(options.body)).toEqual({email:'player@example.test',purpose:'REGISTER'});});
it('并行操作共用配置请求，避免 CSRF Cookie 被无意覆盖',async()=>{const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:config})));vi.stubGlobal('fetch',fetcher);const {getAuthConfiguration}=await import('./auth-client');await Promise.all([getAuthConfiguration(),getAuthConfiguration()]);expect(fetcher).toHaveBeenCalledTimes(1);});
it('网络失败不伪造验证码或成功注册结果',async()=>{vi.stubGlobal('fetch',vi.fn().mockRejectedValue(Error('private failure')));const {authPost}=await import('./auth-client');await expect(authPost('email/register',{})).rejects.toThrow('暂时无法连接邮箱服务');});
it('服务端校验失败不向页面透传响应中的秘密',async()=>{const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({data:config}))).mockResolvedValueOnce(new Response('private provider data',{status:422}));vi.stubGlobal('fetch',fetcher);const {authPost}=await import('./auth-client');await expect(authPost('email/register',{})).rejects.toThrow('验证码无效');});

const refreshed={user:{id:'user-a',nickname:'冒险家'},expiresAt:'2026-11-01T00:00:00.000Z'};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
it('同页并发刷新只发送一次，Cookie 凭据不进入正文或 URL',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(response(config)).mockResolvedValueOnce(response(refreshed));
  vi.stubGlobal('fetch',fetcher);
  const {refreshAccount}=await import('./auth-client');
  const values=await Promise.all([refreshAccount(),refreshAccount(),refreshAccount()]);
  expect(values).toEqual([refreshed,refreshed,refreshed]);expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toBe('/api/v1/auth/refresh');
  expect(fetcher.mock.calls[1][1]).toMatchObject({credentials:'include',cache:'no-store',body:'{}'});
});

it('刷新请求网络结果不确定时不自动重试，不把网络错误当成身份失效',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(response(config)).mockRejectedValueOnce(Error('private network error'));
  vi.stubGlobal('fetch',fetcher);
  const {refreshAccount}=await import('./auth-client');
  await expect(refreshAccount()).rejects.toMatchObject({status:0});expect(fetcher).toHaveBeenCalledTimes(2);
});

it('刷新返回401时要求重新登录，不循环发送刷新请求',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(response(config)).mockResolvedValueOnce(new Response('private',{status:401}));
  vi.stubGlobal('fetch',fetcher);
  const {refreshAccount}=await import('./auth-client');
  await expect(refreshAccount()).rejects.toThrow('登录已失效');expect(fetcher).toHaveBeenCalledTimes(2);
});

it('其他标签覆盖CSRF后最多重新获取配置并重试一次',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(response(config)).mockResolvedValueOnce(new Response('',{status:403}))
    .mockResolvedValueOnce(response({...config,csrfToken:'fresh-csrf'})).mockResolvedValueOnce(response(refreshed));
  vi.stubGlobal('fetch',fetcher);
  const {refreshAccount}=await import('./auth-client');
  expect(await refreshAccount()).toEqual(refreshed);expect(fetcher).toHaveBeenCalledTimes(4);
  expect(fetcher.mock.calls[3][1].headers['X-CSRF-Token']).toBe('fresh-csrf');
});

it('连续403停止重试，不掩盖失败',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(response(config)).mockResolvedValueOnce(new Response('',{status:403}))
    .mockResolvedValueOnce(response(config)).mockResolvedValueOnce(new Response('',{status:403}));
  vi.stubGlobal('fetch',fetcher);
  const {refreshAccount}=await import('./auth-client');
  await expect(refreshAccount()).rejects.toMatchObject({status:403});expect(fetcher).toHaveBeenCalledTimes(4);
});

it('两个独立标签共享Web Lock，串行取配置与轮换，避免正常并发被判为重放',async()=>{
  let shared:Promise<unknown>=Promise.resolve(),active=0,maxActive=0,current=0,csrf='';
  const locks={request:vi.fn((_name:string,run:()=>Promise<unknown>)=>{const next=shared.then(run);shared=next.catch(()=>{});return next;})};
  vi.stubGlobal('navigator',{locks});
  vi.stubGlobal('fetch',vi.fn(async(url:string,options:RequestInit)=>{
    active++;maxActive=Math.max(maxActive,active);
    try{
      if(url.endsWith('/config')){csrf='csrf-'+current;return response({...config,csrfToken:csrf});}
      const presented=current;
      await Promise.resolve();
      if((options.headers as Record<string,string>)['X-CSRF-Token']!==csrf)return new Response('',{status:403});
      if(presented!==current)return new Response('',{status:401});
      current++;return response(refreshed);
    }finally{active--;}
  }));
  const first=await import('./auth-client');vi.resetModules();const second=await import('./auth-client');
  expect(await Promise.all([first.refreshAccount(),second.refreshAccount()])).toEqual([refreshed,refreshed]);
  expect(current).toBe(2);expect(maxActive).toBe(1);expect(locks.request).toHaveBeenCalledTimes(2);
});
