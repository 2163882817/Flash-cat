import {expect,it} from 'vitest';
import {decodeFollowStatus} from '@lumi/contracts';

it('关注状态仅返回本人布尔值，不透出额外关系字段',()=>{
 expect(decodeFollowStatus({following:true,blockedBy:true,token:'secret'})).toEqual({following:true});
 expect(decodeFollowStatus({following:false})).toEqual({following:false});
 for(const invalid of [null,{}, {following:'true'}, {following:1},[],true])expect(()=>decodeFollowStatus(invalid)).toThrow();
});
