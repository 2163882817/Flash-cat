import {afterEach,expect,it,vi} from 'vitest';
import {readFollowingFeed,readPersonalFeed,readFollowStatus,changeFollow} from './follow-client';
import {createPrivateFeedPositions,feedSearch,parseFeedSearch,saveFeedPosition} from './feed-state';
const owner='123e4567-e89b-42d3-a456-426614174004',target='123e4567-e89b-42d3-a456-426614174005';
afterEach(()=>vi.unstubAllGlobals());
it('关注读取明确携带本人预期账号，不借用公开匿名请求',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({data:{following:true,blockedBy:true}}))).mockResolvedValueOnce(new Response(JSON.stringify({data:{items:[],hasMore:false,nextCursor:null}})));vi.stubGlobal('fetch',fetcher);
 expect(await readFollowStatus(target,owner)).toEqual({following:true});
 await readFollowingFeed({sort:'following',version:'测试版本'},owner);
 expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner}});
 expect(fetcher.mock.calls[1][0]).toBe('/api/v1/me/feed?sort=following&version='+encodeURIComponent('测试版本'));
});
it('换号或服务失败均拒绝，不显示伪成功',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('{}',{status:412})).mockResolvedValueOnce(new Response(JSON.stringify({data:{csrfToken:'test'}}))).mockResolvedValueOnce(new Response('{}',{status:503}));vi.stubGlobal('fetch',fetcher);
 await expect(readFollowStatus(target,owner)).rejects.toMatchObject({status:412});
 await expect(changeFollow(target,true,owner)).rejects.toMatchObject({status:503});
 expect(fetcher.mock.calls[2][1]).toMatchObject({method:'PUT',headers:{'X-Expected-Account':owner,'X-CSRF-Token':'test'}});
});
it('关注筛选URL保留分流，私有返回状态只在单个账号作用域存在',()=>{
 const query={sort:'following' as const,type:'QUESTION' as const,version:'版本1'};expect(parseFeedSearch(feedSearch(query))).toEqual(query);
 const a=createPrivateFeedPositions(),b=createPrivateFeedPositions(),now=Date.now(),value={path:'/?sort=following',pageCount:2,y:500,savedAt:now};
 a.save('entry1',value,now);expect(a.read('entry1',value.path,now)).toEqual(value);expect(b.read('entry1',value.path,now)).toBeNull();
 expect(a.read('entry1',value.path,now+1800001)).toBeNull();
 const storage={getItem:vi.fn().mockReturnValue(null),setItem:vi.fn()};saveFeedPosition(storage,'private_entry',value,now);expect(storage.setItem).not.toHaveBeenCalled();
});
it('登录推荐使用本人私有接口与账号头，个人位置不进入公共存储',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{items:[],hasMore:false,nextCursor:null}})));vi.stubGlobal('fetch',fetcher);
 const query={sort:'recommended' as const,type:'QUESTION' as const};await readPersonalFeed(query,owner);
 expect(fetcher.mock.calls[0][0]).toBe('/api/v1/me/feed?sort=recommended&type=QUESTION');
 expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner}});
 expect(parseFeedSearch(feedSearch(query))).toEqual(query);
 const a=createPrivateFeedPositions(),b=createPrivateFeedPositions(),now=Date.now(),value={path:'/?sort=recommended',pageCount:2,y:500,savedAt:now};
 a.save('recommended_entry',value,now);expect(a.read('recommended_entry',value.path,now)).toEqual(value);expect(b.read('recommended_entry',value.path,now)).toBeNull();
});
