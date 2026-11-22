import {expect,it} from 'vitest';
import {decodeLikeInput,decodePostLikes} from '@lumi/contracts';
const post='123e4567-e89b-42d3-a456-426614174001';
it('点赞输入只接受明确状态与安全版本',()=>{
 expect(decodeLikeInput({liked:true,expectedVersion:0})).toEqual({liked:true,expectedVersion:0});
 expect(decodeLikeInput({liked:false,expectedVersion:2147483645}).expectedVersion).toBe(2147483645);
 for(const input of [{liked:'true',expectedVersion:0},{liked:true,expectedVersion:-1},{liked:true,expectedVersion:2147483646},{liked:true,expectedVersion:1.5},{liked:true,expectedVersion:0,ownerId:post}])expect(()=>decodeLikeInput(input)).toThrow();
});
it('点赞输出校验计数、版本与权限并丢弃额外字段',()=>{
 expect(decodePostLikes({postId:post,count:0,version:2147483646,liked:false,canLike:false,privateData:'secret'})).toEqual({postId:post,count:0,version:2147483646,liked:false,canLike:false});
 const base={postId:post,count:0,version:0,liked:false,canLike:true};
 for(const patch of [{postId:'invalid'},{count:-1},{count:1.5},{version:2147483647},{liked:'false'},{canLike:undefined}])expect(()=>decodePostLikes({...base,...patch})).toThrow();
});
