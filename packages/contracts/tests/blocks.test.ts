import {expect,it} from 'vitest';
import {decodeBlockedPlayer,decodeBlockPage,decodeBlockStatus} from '../src/index.ts';
const item={userId:'123e4567-e89b-42d3-a456-426614174099',nickname:'冒险家',blockedAt:'2026-10-30T00:00:00.000Z',canViewProfile:true};
it('公开昵称白名单排除待公开资料、邮箱和凭据',()=>{expect(decodeBlockedPlayer({...item,email:'secret',pendingProfile:{nickname:'private'},credential:'private'})).toEqual(item);});
it('不可用目标保留归属ID和时间，不要求伪造公开昵称',()=>{expect(decodeBlockedPlayer({...item,nickname:null,canViewProfile:false})).toEqual({...item,nickname:null,canViewProfile:false});});
it.each([{...item,userId:'slug'},{...item,blockedAt:'yesterday'},{...item,nickname:null},{...item,canViewProfile:'yes'}])('拒绝非法名单字段 %#',value=>{expect(()=>decodeBlockedPlayer(value)).toThrow();});
it('分页与状态都验证结构并丢弃额外字段',()=>{expect(decodeBlockPage({items:[item],hasMore:false,nextCursor:null})).toMatchObject({items:[item],hasMore:false});expect(decodeBlockStatus({blocked:true,blockedBy:true})).toEqual({blocked:true});expect(()=>decodeBlockStatus({blocked:'true'})).toThrow();});
