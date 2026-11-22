import {expect,it} from 'vitest';
import {decodeNotification,decodeNotificationPage,decodeNotificationOpen,decodeNotificationSummary,decodeNotificationReadAll,decodeNotificationPreferences,decodeNotificationPreferencesInput} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174001',post='123e4567-e89b-42d3-a456-426614174002',createdAt='2026-11-10T12:00:00.000Z';
it('不可用消息不可显示未读，通知仅返回最小字段',()=>{
 expect(decodeNotification({id,createdAt,unread:false,available:false,body:'隐私'})).toEqual({kind:'REPLY',id,createdAt,unread:false,available:false});
 expect(()=>decodeNotification({id,createdAt,unread:true,available:false})).toThrow();expect(()=>decodeNotificationSummary({unreadCount:-1})).toThrow();
});
it('打开目标及分页状态严格校验',()=>{
 expect(decodeNotificationOpen({available:true,postId:post,commentId:id})).toEqual({available:true,postId:post,commentId:id});expect(decodeNotificationOpen({available:false})).toEqual({available:false});expect(()=>decodeNotificationOpen({available:false,postId:post})).toThrow();expect(()=>decodeNotificationPage({items:[],hasMore:true,nextCursor:null})).toThrow();
});

it('通知kind兼容旧数据并支持采纳',()=>{const base={id,createdAt,unread:true,available:true};expect(decodeNotification(base).kind).toBe('REPLY');expect(decodeNotification({...base,kind:'ACCEPTED'}).kind).toBe('ACCEPTED');expect(()=>decodeNotification({...base,kind:'OTHER'})).toThrow();});

it('批量已读快照和结果必须完整且可校验',()=>{
 const token='12.'+'a'.repeat(64),page={items:[],hasMore:false,nextCursor:null,readThrough:token};
 expect(decodeNotificationPage(page).readThrough).toBe(token);expect(()=>decodeNotificationPage({...page,readThrough:undefined})).toThrow();expect(()=>decodeNotificationPage({...page,readThrough:''})).toThrow();
 expect(decodeNotificationReadAll({markedCount:0})).toEqual({markedCount:0});expect(decodeNotificationReadAll({markedCount:22})).toEqual({markedCount:22});
 for(const markedCount of [-1,1.1,'1',Number.MAX_SAFE_INTEGER+1])expect(()=>decodeNotificationReadAll({markedCount})).toThrow();
});


it('互动通知设置契约要求两个布尔值与有效版本',()=>{
 const preferences={replyEnabled:true,acceptedEnabled:false,version:12};
 expect(decodeNotificationPreferences(preferences)).toEqual(preferences);
 const input={replyEnabled:false,acceptedEnabled:true,expectedVersion:0};
 expect(decodeNotificationPreferencesInput(input)).toEqual(input);
 for(const invalid of [{...preferences,replyEnabled:'true'},{...preferences,acceptedEnabled:null},{...preferences,version:-1},{...preferences,version:1.5},{...preferences,version:2147483648}])expect(()=>decodeNotificationPreferences(invalid)).toThrow();
 for(const invalid of [{...input,replyEnabled:0},{...input,acceptedEnabled:'false'},{...input,expectedVersion:-1},{...input,expectedVersion:0.5},{...input,expectedVersion:2147483648},{...input,extra:true}])expect(()=>decodeNotificationPreferencesInput(invalid)).toThrow();
});
