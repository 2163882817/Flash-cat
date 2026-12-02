import {beforeEach,it,expect,vi} from 'vitest';
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('skips an aborted queued configuration request before it can delay the next write',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{enabled:true,csrfToken:'csrf'}})));
 vi.stubGlobal('fetch',fetcher);
 vi.stubGlobal('navigator',{});
 const {withAuthLock,getAuthConfiguration}=await import('../auth/auth-client');
 let release!:()=>void;
 let started!:()=>void;const ready=new Promise<void>(resolve=>{started=resolve;});
 const blocker=withAuthLock(()=>new Promise<void>(resolve=>{release=resolve;started();}));
 await ready;
 const controller=new AbortController();
 const stale=getAuthConfiguration(controller.signal);
 const staleResult=expect(stale).rejects.toMatchObject({status:0});
 controller.abort();release();await blocker;await staleResult;
 expect(fetcher).not.toHaveBeenCalled();
 await getAuthConfiguration();expect(fetcher).toHaveBeenCalledTimes(1);
});
