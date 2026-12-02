import {expect,it} from 'vitest';
import {createCommentDraftMemory} from './CommentDraftScope';

it('评论内存草稿按账号与帖子键隔离，读取为副本，空正文和成功清理会删除',()=>{
 const memory=createCommentDraftMemory(),draft={body:'原账号私有输入',key:'request-key',attemptedAt:123,parentId:'parent',rootId:'root'};
 memory.save('A:post1',draft);expect(memory.read('B:post1')).toBeUndefined();expect(memory.read('A:post2')).toBeUndefined();
 const copy=memory.read('A:post1')!;copy.body='篡改副本';expect(memory.read('A:post1')).toEqual(draft);
 memory.save('A:post1',{...draft,body:''});expect(memory.read('A:post1')).toBeUndefined();memory.save('A:post1',draft);memory.remove('A:post1');expect(memory.read('A:post1')).toBeUndefined();
});
it('内存最多保留最近20份，超长输入不覆盖先前草稿',()=>{
 const memory=createCommentDraftMemory(),draft={body:'内容',key:'key',attemptedAt:null};
 for(let i=0;i<21;i++)memory.save('A:'+i,draft);
 expect(memory.read('A:0')).toBeUndefined();expect(memory.read('A:1')).toEqual(draft);expect(memory.read('A:20')).toEqual(draft);
 memory.save('A:20',{...draft,body:'a'.repeat(4001)});expect(memory.read('A:20')).toEqual(draft);
});
