import {afterEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174011';
afterEach(()=>{vi.unstubAllGlobals();vi.resetModules();});
it('分类字典读取失败明确报错，随后可重试且只暴露白名单字段',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('{}',{status:503})).mockResolvedValueOnce(new Response(JSON.stringify({data:{boards:[{id,name:'攻略',enabled:true,secret:'private'}],tags:[],private:'secret'}})));vi.stubGlobal('fetch',fetcher);
 const {readPostTaxonomy}=await import('./PostTaxonomyFields');
 await expect(readPostTaxonomy()).rejects.toThrow('分类字典暂时无法读取');
 expect(await readPostTaxonomy()).toEqual({boards:[{id,name:'攻略',enabled:true}],tags:[]});
 expect(fetcher.mock.calls[0][0]).toBe('/api/v1/post-taxonomy');expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'omit',cache:'no-store'});
 expect(await readPostTaxonomy()).toEqual({boards:[{id,name:'攻略',enabled:true}],tags:[]});expect(fetcher).toHaveBeenCalledTimes(2);
});
