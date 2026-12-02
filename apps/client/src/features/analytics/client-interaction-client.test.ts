import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
vi.mock('../auth/auth-client',()=>({getAuthConfiguration:vi.fn(async()=>({enabled:true,csrfToken:'csrf'})),AuthError:class extends Error {status=0;}}));
import {sendClientInteraction} from './client-interaction-client';
beforeEach(()=>vi.unstubAllGlobals());afterEach(()=>vi.restoreAllMocks());
it('retries transient errors once with the same minimal event and account',async()=>{
 const eventId=randomUUID(),input={eventId,kind:'FEED_VIEWED'} as const;
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(new Response(JSON.stringify({data:{eventId,accepted:true}})));vi.stubGlobal('fetch',fetcher);
 expect(await sendClientInteraction(input,'account-a')).toEqual({eventId,accepted:true});expect(fetcher).toHaveBeenCalledTimes(2);
 for(const [url,options] of fetcher.mock.calls){expect(url).toBe('/api/v1/me/client-interactions');expect(JSON.parse(options.body)).toEqual(input);expect(options.headers['X-Expected-Account']).toBe('account-a');expect(options.signal).toBeInstanceOf(AbortSignal);}
});
it('does not retry client failures or aborted requests',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response('',{status:403}));vi.stubGlobal('fetch',fetcher);const input={eventId:randomUUID(),kind:'FEED_VIEWED'} as const;
 await expect(sendClientInteraction(input,'account-a')).rejects.toMatchObject({status:403});expect(fetcher).toHaveBeenCalledTimes(1);
 const controller=new AbortController();controller.abort();await expect(sendClientInteraction(input,'account-a',controller.signal)).rejects.toMatchObject({status:0});expect(fetcher).toHaveBeenCalledTimes(1);
});
it('retries network errors once, then fails without leaking details',async()=>{
 const fetcher=vi.fn().mockRejectedValue(Error('private detail'));vi.stubGlobal('fetch',fetcher);await expect(sendClientInteraction({eventId:randomUUID(),kind:'FEED_VIEWED'},'account-a')).rejects.toMatchObject({status:0});expect(fetcher).toHaveBeenCalledTimes(2);
});
