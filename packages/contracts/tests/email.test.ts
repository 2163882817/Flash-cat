import {describe,it,expect} from 'vitest';
import {decodeEmailAddress} from '../src/index.ts';
describe('邮箱地址产品规范',()=>{
  it('修剪和忽略大小写，保留邮箱别名差异',()=>{expect(decodeEmailAddress(' Player.One+Camp@Example.COM ')).toBe('player.one+camp@example.com');expect(decodeEmailAddress('player.one@example.com')).not.toBe(decodeEmailAddress('playerone@example.com'));});
  it.each(['','foo','x@@example.com','x@example','x@-example.com','x@a..com','a..b@example.com','.a@example.com','a.@example.com','名@example.com','a\nb@example.com','"a"@example.com','a'.repeat(65)+'@example.com'])('拒绝不支持的地址 %#',email=>{expect(()=>decodeEmailAddress(email)).toThrow();});
});
