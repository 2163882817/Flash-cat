import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {blockUser,createStoredSession} from '@lumi/database';
import type {AuthSettings} from '../src/identity/auth-types.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {RecruitmentModule,RecruitmentService} from '../src/recruitments/recruitments.js';
import {NotificationModule} from '../src/notifications/notification.module.js';
import {NotificationService} from '../src/notifications/notification.service.js';
import {createSearchFixture} from './fixtures/public-search.js';
import {createApiApplication} from '../src/application.js';
import {consumeRecruitmentNotification,expireRecruitments,inspectRecruitmentCounts} from '../../worker/src/recruitment-lifecycle.mjs';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,
 origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
 encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,app:Awaited<ReturnType<typeof createApiApplication>>,auth:EmailAuthService,platform:string,server:string;
let notifications:typeof app;
async function actor(){
 const id=await fixture.user(),credential=issuer.issue('WEB_SESSION');
 await createStoredSession(fixture.db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 const csrf=auth.configuration().csrfToken;
 return {id,headers:{origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}; lumi_session=${credential.reveal()}`,'x-expected-account':id}};
}
type Actor=Awaited<ReturnType<typeof actor>>;
async function create(host:Actor,slots=4){
 const r=await app.inject({method:'POST',url:'/api/v1/recruitments',headers:{...host.headers,'idempotency-key':randomUUID()},payload:{title:'招募通知隔离测试',target:'ACTIVITY',platformId:platform,scope:'SERVER',serverId:server,totalSlots:slots,deadlineAt:new Date(Date.now()+86400000).toISOString(),startsAt:null,requirements:'测试'}});
 expect(r.statusCode).toBe(201);return r.json().data.id as string;
}
async function action(id:string,who:Actor,payload:Record<string,unknown>,key=randomUUID()){
 return app.inject({method:'POST',url:`/api/v1/recruitments/${id}/applications`,headers:{...who.headers,'idempotency-key':key},payload});
}
async function apply(id:string,who:Actor){
 const r=await action(id,who,{action:'apply',version:0,note:'隔离申请'});expect(r.statusCode).toBe(201);return r.json().data;
}
async function drain(){for(let i=0;i<100;i++){if(!await consumeRecruitmentNotification(fixture.db))return;}throw Error('通知队列未排空');}

beforeAll(async()=>{
 fixture=await createSearchFixture();platform=randomUUID();server=randomUUID();
 await fixture.db.query('INSERT INTO game_platforms(id,name) VALUES($1,$2)',[platform,'隔离通知平台']);
 await fixture.db.query('INSERT INTO game_servers(id,platform_id,name) VALUES($1,$2,$3)',[server,platform,'隔离通知区']);
 auth=new EmailAuthService(fixture.db,{async send(){throw Error('external mail forbidden');}},settings);
 app=await createApiApplication(RecruitmentModule.configure(new RecruitmentService(fixture.db,auth,randomBytes(32))));
 notifications=await createApiApplication(NotificationModule.configure(new NotificationService(fixture.db,auth,settings.sourceKey,settings.namespace)));
},120000);
afterAll(async()=>{await notifications?.close();await app?.close();await fixture?.close();});

describe('招募通知和过期巡检',()=>{
 it('关闭招募通知偏好后待投递的招募关闭通知被跳过',async()=>{
  const host=await actor(),member=await actor(),id=await create(host);
  const application=await apply(id,member);
  expect((await action(id,host,{action:'approve',version:1,applicationId:application.id})).statusCode).toBe(201);
  await drain();
  await fixture.db.query('INSERT INTO notification_preferences(owner_id,recruitment_enabled,version) VALUES($1,false,1)',[member.id]);
  expect((await app.inject({method:'POST',url:`/api/v1/recruitments/${id}/close`,headers:host.headers,payload:{version:1,reason:'结束协作'}})).statusCode).toBe(201);
  await drain();
  const row=await fixture.db.query("SELECT state FROM recruitment_notification_events WHERE recruitment_id=$1 AND recipient_id=$2 AND kind='RECRUITMENT_CLOSED'",[id,member.id]);
  expect(row.rows).toEqual([{state:'SKIPPED'}]);
 });
 it('审批、成员变动和关闭生成去重站内通知，失败重试不重复入队',async()=>{
  const host=await actor(),a=await actor(),b=await actor(),id=await create(host);
  const first=await apply(id,a),second=await apply(id,b),key=randomUUID();
  const approve={action:'approve',version:1,applicationId:first.id};
  expect((await action(id,host,approve,key)).statusCode).toBe(201);
  expect((await action(id,host,approve,key)).statusCode).toBe(201);
  const initial=await fixture.db.query('SELECT kind,recipient_id FROM recruitment_notification_events WHERE recruitment_id=$1 ORDER BY kind',[id]);
  expect(initial.rows).toEqual(expect.arrayContaining([
   expect.objectContaining({kind:'RECRUITMENT_APPROVED',recipient_id:a.id}),
   expect.objectContaining({kind:'RECRUITMENT_MEMBER_JOINED',recipient_id:host.id}),
  ]));
  expect(initial.rows).toHaveLength(2);
  const event=await fixture.db.query("SELECT id FROM recruitment_notification_events WHERE recruitment_id=$1 AND recipient_id=$2",[id,a.id]);
  await expect(fixture.db.query('INSERT INTO inbox_notifications(recruitment_event_id,owner_id) VALUES($1,$2)',[(event.rows[0] as {id:string}).id,host.id])).rejects.toThrow('INBOX_OWNER_MISMATCH');
  await drain();
  const inbox=await notifications.inject({method:'GET',url:'/api/v1/me/notifications',headers:a.headers});
  expect(inbox.statusCode).toBe(200);
  expect(inbox.json().data.interactionUnread).toBe(false);
  expect(inbox.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({kind:'RECRUITMENT_APPROVED',available:true,unread:true})]));
  const note=inbox.json().data.items.find((item:{kind:string})=>item.kind==='RECRUITMENT_APPROVED');
  const readAll=await notifications.inject({method:'POST',url:'/api/v1/me/notifications/read-all',headers:a.headers,payload:{category:'INTERACTION',readThrough:inbox.json().data.readThrough}});
  expect(readAll.statusCode).toBe(200);
  expect((await notifications.inject({method:'GET',url:'/api/v1/me/notifications',headers:a.headers})).json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:note.id,unread:true})]));
  const opened=await notifications.inject({method:'POST',url:`/api/v1/me/notifications/${note.id}/open`,headers:a.headers,payload:{}});
  expect(opened.statusCode).toBe(200);
  expect(opened.json().data).toEqual({available:true,recruitmentId:id});
  expect((await action(id,host,{action:'approve',version:1,applicationId:second.id})).statusCode).toBe(201);
  await drain();
  expect((await action(id,a,{action:'leave',version:2})).statusCode).toBe(201);
  await drain();
  const leaveEvents=await fixture.db.query("SELECT recipient_id FROM recruitment_notification_events WHERE recruitment_id=$1 AND kind='RECRUITMENT_MEMBER_LEFT'",[id]);
  expect(leaveEvents.rows).toEqual(expect.arrayContaining([{recipient_id:host.id},{recipient_id:b.id}]));
  expect(leaveEvents.rows).toHaveLength(2);
  const close=await app.inject({method:'POST',url:`/api/v1/recruitments/${id}/close`,headers:host.headers,payload:{version:1,reason:'协作结束'}});
  expect(close.statusCode).toBe(201);
  await drain();await drain();
  const closeEvents=await fixture.db.query("SELECT recipient_id,state FROM recruitment_notification_events WHERE recruitment_id=$1 AND kind='RECRUITMENT_CLOSED'",[id]);
  expect(closeEvents.rows).toEqual([{recipient_id:b.id,state:'DONE'}]);
  const duplicates=await fixture.db.query(`SELECT count(*)::int AS count FROM (
    SELECT recruitment_event_id,count(*) FROM inbox_notifications WHERE recruitment_event_id IS NOT NULL GROUP BY recruitment_event_id HAVING count(*)>1
  ) duplicates`,[]);
  expect((duplicates.rows[0] as {count:number}).count).toBe(0);
 });

 it('投递前退出或拉黑会跳过失效通知',async()=>{
  const host=await actor(),member=await actor(),id=await create(host);
  const application=await apply(id,member);
  expect((await action(id,host,{action:'approve',version:1,applicationId:application.id})).statusCode).toBe(201);
  await blockUser(fixture.db,{actorId:member.id,targetId:host.id});
  await drain();
  const rows=await fixture.db.query('SELECT kind,recipient_id,state FROM recruitment_notification_events WHERE recruitment_id=$1',[id]);
  expect(rows.rows).toEqual(expect.arrayContaining([
   {kind:'RECRUITMENT_APPROVED',recipient_id:member.id,state:'SKIPPED'},
   {kind:'RECRUITMENT_MEMBER_JOINED',recipient_id:host.id,state:'SKIPPED'},
   {kind:'RECRUITMENT_MEMBER_LEFT',recipient_id:host.id,state:'DONE'},
  ]));
  expect(rows.rows).toHaveLength(3);
  const inbox=await fixture.db.query('SELECT e.kind,i.owner_id FROM inbox_notifications i JOIN recruitment_notification_events e ON e.id=i.recruitment_event_id WHERE e.recruitment_id=$1',[id]);
  expect(inbox.rows).toEqual([{kind:'RECRUITMENT_MEMBER_LEFT',owner_id:host.id}]);
 });

 it('投递后拉黑使旧通知不可打开且不计未读',async()=>{
  const host=await actor(),member=await actor(),id=await create(host);
  const application=await apply(id,member);
  expect((await action(id,host,{action:'approve',version:1,applicationId:application.id})).statusCode).toBe(201);
  await drain();
  const before=await notifications.inject({method:'GET',url:'/api/v1/me/notifications',headers:member.headers});
  const note=before.json().data.items.find((item:{kind:string})=>item.kind==='RECRUITMENT_APPROVED');
  expect(note).toMatchObject({available:true,unread:true});
  await blockUser(fixture.db,{actorId:member.id,targetId:host.id});
  const after=await notifications.inject({method:'GET',url:'/api/v1/me/notifications',headers:member.headers});
  expect(after.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:note.id,available:false,unread:false})]));
  const opened=await notifications.inject({method:'POST',url:`/api/v1/me/notifications/${note.id}/open`,headers:member.headers,payload:{}});
  expect(opened.json().data).toEqual({available:false});
 });

 it('服务端时间到期后标记一次，已通过人数偏差可巡检修复',async()=>{
  const host=await actor(),member=await actor(),id=await create(host);
  const application=await apply(id,member);
  expect((await action(id,host,{action:'approve',version:1,applicationId:application.id})).statusCode).toBe(201);
  await fixture.db.query('UPDATE recruitments SET accepted_count=0 WHERE id=$1',[id]);
  const result=await inspectRecruitmentCounts(fixture.db);
  expect(result.repaired).toBeGreaterThanOrEqual(1);
  const count=await fixture.db.query('SELECT accepted_count FROM recruitments WHERE id=$1',[id]);
  expect((count.rows[0] as {accepted_count:number}).accepted_count).toBe(1);
  expect((await inspectRecruitmentCounts(fixture.db)).repaired).toBe(0);
  await fixture.db.query("UPDATE recruitments SET created_at=statement_timestamp()-interval '2 days',deadline_at=statement_timestamp()-interval '1 day' WHERE id=$1",[id]);
  expect(await expireRecruitments(fixture.db)).toBeGreaterThanOrEqual(1);
  const expired=await fixture.db.query('SELECT expired_at,deadline_at FROM recruitments WHERE id=$1',[id]);
  expect(new Date((expired.rows[0] as {expired_at:Date}).expired_at).getTime()).toBe(new Date((expired.rows[0] as {deadline_at:Date}).deadline_at).getTime());
  expect(await expireRecruitments(fixture.db)).toBe(0);
 });
});
