import {describe,expect,it} from 'vitest';
import {decodeCommentInput,decodeCommentItem,decodeCommentPage,decodeCommentVersion,decodeCommentDecision} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174000',postId='123e4567-e89b-42d3-a456-426614174001',parentId='123e4567-e89b-42d3-a456-426614174002',rootId='123e4567-e89b-42d3-a456-426614174003',authorId='123e4567-e89b-42d3-a456-426614174004';
const reply={id,postId,parentId,rootId,version:2,status:'PUBLISHED',createdAt:'2026-11-09T01:00:00.000Z',body:'公开回复',author:{userId:authorId,nickname:'测试玩家'},replyTo:{id:parentId,nickname:'上一位玩家'}};
describe('评论契约',()=>{
 it('正文以 Unicode 码点限制1—2000，规范化换行并拒绝非法字符和字段',()=>{
  expect(decodeCommentInput({body:'  回复\r\n内容  ',parentId})).toEqual({body:'回复\n内容',parentId});
  expect(decodeCommentInput({body:'😀'.repeat(2000)}).body).toBe('😀'.repeat(2000));
  for(const input of [{body:' '},{body:'😀'.repeat(2001)},{body:'a\u0000'},{body:'a\uD800'},{body:'内容',parentId:'bad'},{body:'内容',authorId}])expect(()=>decodeCommentInput(input)).toThrow();
 });
 it('变更必须指定合法版本和非空理由，拒绝多余字段',()=>{
  expect(decodeCommentVersion({expectedVersion:1})).toEqual({expectedVersion:1});expect(decodeCommentDecision({expectedVersion:2,reason:' 原因\r\n说明 '})).toEqual({expectedVersion:2,reason:'原因\n说明'});
  for(const value of [0,-1,1.1,2147483647,'1',null])expect(()=>decodeCommentVersion({expectedVersion:value})).toThrow();
  for(const value of [{expectedVersion:1,reason:''},{expectedVersion:1,reason:'a'.repeat(501)},{expectedVersion:1,reason:'原因',authorId}])expect(()=>decodeCommentDecision(value)).toThrow();
 });
 it('公开回复保留真实父级和根，隐藏／撤回／不可用强制剥除正文及身份',()=>{
  expect(decodeCommentItem({...reply,privateNote:'secret'})).toEqual(reply);
  for(const status of ['WITHDRAWN','UNAVAILABLE']){const decoded=decodeCommentItem({...reply,status,reason:'私人审核理由'});expect(decoded).toEqual({id,postId,parentId,rootId,version:2,status,createdAt:reply.createdAt});}
  expect(decodeCommentItem({...reply,status:'HIDDEN',reason:'本人审核理由'})).toEqual({id,postId,parentId,rootId,version:2,status:'HIDDEN',createdAt:reply.createdAt,reason:'本人审核理由'});
  expect(()=>decodeCommentItem({...reply,rootId:null})).toThrow();expect(()=>decodeCommentItem({...reply,replyTo:{id:rootId,nickname:'错误对象'}})).toThrow();
 });
 it('分页拒绝畸形结果',()=>{expect(decodeCommentPage({items:[reply],hasMore:false,nextCursor:null}).items).toHaveLength(1);expect(()=>decodeCommentPage({items:'bad',hasMore:false,nextCursor:null})).toThrow();});
});
