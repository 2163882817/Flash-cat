import {expect,it} from 'vitest';
import {decodeBookmarkInput,decodeBookmark,decodeBookmarkPage} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174001',savedAt='2026-11-01T12:00:00.000Z';
it('收藏请求与状态校验字段及版本边界',()=>{
 expect(decodeBookmarkInput({saved:true,expectedVersion:0})).toEqual({saved:true,expectedVersion:0});expect(decodeBookmark({postId:id,saved:false,version:2147483646})).toMatchObject({saved:false});
 for(const x of [{saved:true,expectedVersion:-1},{saved:true,expectedVersion:2147483646},{saved:'yes',expectedVersion:0},{saved:true,expectedVersion:0,owner:id}])expect(()=>decodeBookmarkInput(x)).toThrow();
});
it('收藏页占位禁止泄露标题，游标与分页一致',()=>{
 const base={postId:id,version:1,savedAt,available:false};expect(decodeBookmarkPage({items:[base],hasMore:false,nextCursor:null}).items[0]).toEqual(base);
 expect(decodeBookmarkPage({items:[{...base,available:true,title:'测试',type:'GUIDE',postVersion:'1.0'}],hasMore:true,nextCursor:'abc'}).hasMore).toBe(true);
 for(const value of [{items:[{...base,title:'secret'}],hasMore:false,nextCursor:null},{items:[base,base],hasMore:false,nextCursor:null},{items:[base],hasMore:true,nextCursor:null},{items:[{...base,available:true,title:'测试',type:'OTHER',postVersion:'1'}],hasMore:false,nextCursor:null}])expect(()=>decodeBookmarkPage(value)).toThrow();
});
