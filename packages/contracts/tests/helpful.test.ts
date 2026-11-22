import {expect,it} from 'vitest';
import {decodeHelpfulInput,decodeHelpful} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174001';
it('写入只接受合法安全版本及预期字段',()=>{
 expect(decodeHelpfulInput({expectedVersion:0})).toEqual({expectedVersion:0});expect(decodeHelpfulInput({expectedVersion:2147483645}).expectedVersion).toBe(2147483645);
 for(const x of [{expectedVersion:-1},{expectedVersion:2147483646},{expectedVersion:1.1},{expectedVersion:0,ownerId:id},{},null])expect(()=>decodeHelpfulInput(x)).toThrow();
});
it('读取校验对象种类、身份、状态与版本并丢弃额外字段',()=>{
 const value={targetId:id,kind:'GUIDE',count:0,version:2147483646,marked:false,canMark:true};expect(decodeHelpful({...value,privateData:'secret'})).toEqual(value);expect(decodeHelpful({...value,kind:'ANSWER'}).kind).toBe('ANSWER');
 for(const patch of [{targetId:'bad'},{kind:'OTHER'},{count:-1},{count:0.5},{version:2147483647},{marked:'true'},{canMark:undefined}])expect(()=>decodeHelpful({...value,...patch})).toThrow();
});
