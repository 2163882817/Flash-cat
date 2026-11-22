import {describe,expect,it} from 'vitest';
import {decodeCommunityPostInput,decodeCommunityPostRevisionInput} from '@lumi/contracts';
const mediaId='123e4567-e89b-42d3-a456-426614174004';
const guide={type:'GUIDE',title:'攻略标题',body:'😀'.repeat(100),gameplay:'玩法',version:'1.0'};
describe('五类帖子模板',()=>{
 it('攻略要求玩法、明确版本与100至30000个Unicode码点',()=>{
  expect(decodeCommunityPostInput(guide)).toMatchObject(guide);
  expect(decodeCommunityPostInput({...guide,body:'😀'.repeat(30000)}).body).toBe('😀'.repeat(30000));
  for(const change of [{body:'😀'.repeat(99)},{body:'😀'.repeat(30001)},{title:''},{gameplay:''},{version:''},{version:'版本未说明'}])expect(()=>decodeCommunityPostInput({...guide,...change})).toThrow();
 });
 it('提问保留旧默认规则和码点边界',()=>{
  expect(decodeCommunityPostInput({title:'问题',body:'😀'.repeat(10)})).toMatchObject({type:'QUESTION',version:'版本未说明'});
  expect(()=>decodeCommunityPostInput({type:'QUESTION',title:'问题',body:'😀'.repeat(9)})).toThrow();
  expect(()=>decodeCommunityPostInput({type:'QUESTION',title:'问题',body:'😀'.repeat(10001)})).toThrow();
 });
 it('晒宠和家园需要单图；晒宠有标题或正文，家园必须标题',()=>{
  expect(decodeCommunityPostInput({type:'PET',title:'宠物',body:'',mediaId})).toMatchObject({type:'PET',mediaId});
  expect(decodeCommunityPostInput({type:'PET',title:'',body:'一',mediaId})).toMatchObject({type:'PET'});
  expect(decodeCommunityPostInput({type:'HOME',title:'家园',body:'',mediaId,direction:'MIXED'})).toMatchObject({type:'HOME',direction:'MIXED'});
  for(const input of [{type:'PET',title:'',body:'',mediaId},{type:'PET',title:'宠物',body:''},{type:'HOME',title:'',body:'内容',mediaId},{type:'HOME',title:'家园',body:''},{type:'HOME',title:'家园',body:'',mediaId,direction:'BAD'}])expect(()=>decodeCommunityPostInput(input)).toThrow();
 });
 it('闲聊有两个字或图片，拒绝额外字段和非法控制符',()=>{
  expect(decodeCommunityPostInput({type:'CHAT',title:'',body:'',mediaId})).toMatchObject({type:'CHAT',mediaId});
  expect(decodeCommunityPostInput({type:'CHAT',title:'',body:'😀😀'})).toMatchObject({type:'CHAT'});
  for(const input of [{type:'CHAT',title:'',body:'😀'},{type:'CHAT',title:'',body:''},{type:'CHAT',title:'',body:'测试',authorId:mediaId},{type:'CHAT',title:'',body:'测试\u0000'}])expect(()=>decodeCommunityPostInput(input)).toThrow();
 });
});

it('修订沿用帖子类型和原配图，不允许用字段变更类型或注入未知信息',()=>{
 const input={title:'家园',body:'',version:'1.0',direction:'LAYOUT'};
 expect(decodeCommunityPostRevisionInput(input,true,'HOME')).toMatchObject({type:'HOME',direction:'LAYOUT'});
 for(const bad of [{...input,type:'PET'},{...input,mediaId},{...input,extra:'x'},{...input,direction:'OTHER'}])expect(()=>decodeCommunityPostRevisionInput(bad,true,'HOME')).toThrow();
 expect(()=>decodeCommunityPostRevisionInput(input,false,'HOME')).toThrow();
});
it('标题、版本、玩法和正文依码点计数，并拒绝跨类型字段与非法字符',()=>{
 expect(decodeCommunityPostInput({...guide,title:'😀'.repeat(60),gameplay:'😀'.repeat(60),version:'😀'.repeat(60)})).toMatchObject({type:'GUIDE'});
 for(const change of [{title:'😀'.repeat(61)},{gameplay:'😀'.repeat(61)},{version:'😀'.repeat(61)},{body:guide.body+'\u0001'},{title:'标\uD800题'},{direction:'LAYOUT'}])expect(()=>decodeCommunityPostInput({...guide,...change})).toThrow();
 expect(()=>decodeCommunityPostInput({type:'PET',title:'标题',body:'',mediaId,gameplay:'玩法'})).toThrow();
 expect(()=>decodeCommunityPostInput({type:'UNKNOWN',title:'标题',body:'内容内容'})).toThrow();
});
