import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminCommunityEventModule} from '../src/admin/admin-community-events.js';
import {CommunityEventModule,CommunityEventService} from '../src/events/community-events.js';
import {CommunityEventSubscriptionService} from '../src/events/event-subscriptions.js';
import {NotificationModule} from '../src/notifications/notification.module.js';
import {NotificationService} from '../src/notifications/notification.service.js';
import {createApiApplication} from '../src/application.js';
import {consumeCommunityEventNotification} from '../../worker/src/community-event-reminders.mjs';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,
 origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
 encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let db:AuthDatabase,auth:EmailAuthService,app:Awaited<ReturnType<typeof createApiApplication>>,backend:typeof app,inbox:typeof app;
let adminHeaders:Record<string,string>;
async function actor(){
 const id=randomUUID(),credential=issuer.issue('WEB_SESSION');
 await db.query('INSERT INTO users(id) VALUES($1)',[id]);
 await db.query("INSERT INTO profiles(user_id,nickname) VALUES($1,'隔离玩家')",[id]);
 await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 const csrf=auth.configuration().csrfToken;
 return {id,headers:{origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}; lumi_session=${credential.reveal()}`,'x-expected-account':id}};
}
type Actor=Awaited<ReturnType<typeof actor>>;
function draft(start:number,end:number|null=120){
 const now=Date.now();
 return {title:'活动订阅测试',sourceUrl:'https://example.com/event',sourceKind:'OFFICIAL',gameVersion:'1.0',
  platform:null,server:null,sourceTimeZone:'Asia/Shanghai',startsAt:new Date(now+start*60000).toISOString(),
  endsAt:end===null?null:new Date(now+end*60000).toISOString(),checkedAt:new Date(now-1000).toISOString(),participation:'参与活动'};
}
async function adminWrite(id:string,action:'draft'|'publish'|'cancel',payload:object){
 return backend.inject({method:'POST',url:`/api/admin/v1/events/${id}/${action}`,headers:adminHeaders,payload});
}
async function create(input= draft(15)){
 const id=randomUUID();
 expect((await adminWrite(id,'draft',{expectedVersion:0,draft:input})).statusCode).toBe(200);
 expect((await adminWrite(id,'publish',{expectedVersion:1})).statusCode).toBe(200);
 return id;
}
const read=(id:string,who:Actor)=>app.inject({method:'GET',url:`/api/v1/events/${id}/subscription`,headers:who.headers});
const change=(id:string,who:Actor,reminder:string|null,expectedVersion:number,headers:Record<string,string>={})=>app.inject({
 method:'PUT',url:`/api/v1/events/${id}/subscription`,headers:{...who.headers,...headers},payload:{reminder,expectedVersion}});
async function drain(){
 for(let i=0;i<500;i++)if(!await consumeCommunityEventNotification(db))return;
 throw Error('活动通知队列未排空');
}
async function notices(id:string,user:string){
 return (await db.query('SELECT kind FROM community_event_notifications WHERE event_id=$1 AND user_id=$2 ORDER BY kind',[id,user])).rows;
}

beforeAll(async()=>{
 const databaseUrl=process.env.LUMI_RECRUITMENT_TEST_DATABASE_URL;
 if(databaseUrl){const url=new URL(databaseUrl);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.pathname!=='/lumi_s6_test')throw Error('需使用本机独立 lumi_s6_test 测试数据库');}
 db=databaseUrl?await createAuthDatabase({driver:'postgres',url:databaseUrl,environment:'test'})
  :await createAuthDatabase({driver:'pglite',environment:'test'});
 auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings);
 const admin=new AdminAuthService(db,adminSettings),userId=randomUUID(),login='event-sub-'+userId.slice(0,8);
 await db.query('INSERT INTO users(id) VALUES($1)',[userId]);
 await recordRoleGrant(db,{userId,grantedById:userId,roleCode:'OPERATOR',scope:'GLOBAL',boardId:null,grantReason:'隔离测试'});
 await provisionAdmin(db,{userId,loginName:login,password:'TestEvents#2026Pass',reason:'隔离测试'});
 const session=await admin.login({loginName:login,password:'TestEvents#2026Pass'},'127.0.0.1','isolated-test');
 const csrf=admin.configuration().csrfToken;
 adminHeaders={origin:adminSettings.origin,'x-csrf-token':csrf,cookie:`lumi_admin_csrf=${csrf}; lumi_admin_session=${session.credential}`,'x-expected-admin':login};
 backend=await createApiApplication(AdminCommunityEventModule.configure(admin),undefined,'api/admin/v1');
 app=await createApiApplication(CommunityEventModule.configure(new CommunityEventService(db),new CommunityEventSubscriptionService(db,auth)));
 inbox=await createApiApplication(NotificationModule.configure(new NotificationService(db,auth,settings.sourceKey,settings.namespace)));
},120000);
afterAll(async()=>{await inbox?.close();await app?.close();await backend?.close();await db?.close();});

describe('活动订阅和提醒',()=>{
 it('校验登录身份、CSRF 和版本，未知截止不可订阅结束提醒且支持退订',async()=>{
  const user=await actor(),other=await actor(),id=await create(draft(90,null));
  expect((await app.inject({method:'GET',url:`/api/v1/events/${id}/subscription`})).statusCode).toBe(401);
  expect((await read(id,{...user,headers:{...user.headers,'x-expected-account':other.id}})).statusCode).toBe(412);
  expect((await change(id,user,'BEFORE_START',0,{'x-csrf-token':'wrong'})).statusCode).toBe(403);
  expect((await read(id,user)).json().data).toMatchObject({reminder:null,version:0,canRemindBeforeEnd:false});
  expect((await change(id,user,'BEFORE_END',0)).statusCode).toBe(409);
  const first=await change(id,user,'BEFORE_START',0);expect(first.statusCode).toBe(200);
  expect(first.json().data).toMatchObject({reminder:'BEFORE_START',version:1});
  expect((await change(id,user,'BEFORE_START',0)).statusCode).toBe(200);
  expect((await change(id,user,null,0)).statusCode).toBe(409);
  expect((await change(id,user,null,1)).json().data).toMatchObject({reminder:null,version:2});
  await drain();expect(await notices(id,user.id)).toEqual([]);
 });

 it('改期替换计划，同类型已投递提醒去重，站内消息可打开活动',async()=>{
  const user=await actor(),id=await create();
  expect((await change(id,user,'BEFORE_START',0)).statusCode).toBe(200);
  expect((await adminWrite(id,'draft',{expectedVersion:1,draft:draft(150,240)})).statusCode).toBe(200);
  expect((await adminWrite(id,'publish',{expectedVersion:2})).statusCode).toBe(200);
  await drain();expect(await notices(id,user.id)).toEqual([]);
  expect((await adminWrite(id,'draft',{expectedVersion:2,draft:draft(15,120)})).statusCode).toBe(200);
  expect((await adminWrite(id,'publish',{expectedVersion:3})).statusCode).toBe(200);
  await drain();expect(await notices(id,user.id)).toEqual([{kind:'EVENT_START_REMINDER'}]);
  const list=await inbox.inject({method:'GET',url:'/api/v1/me/notifications',headers:user.headers});
  const notification=list.json().data.items.find((item:{kind:string})=>item.kind==='EVENT_START_REMINDER');
  expect(notification).toBeDefined();
  const opened=await inbox.inject({method:'POST',url:`/api/v1/me/notifications/${notification.id}/open`,headers:user.headers,payload:{}});
  expect(opened.json().data).toEqual({available:true,eventId:id});
  expect((await adminWrite(id,'draft',{expectedVersion:3,draft:draft(20,120)})).statusCode).toBe(200);
  expect((await adminWrite(id,'publish',{expectedVersion:4})).statusCode).toBe(200);
  await drain();expect(await notices(id,user.id)).toEqual([{kind:'EVENT_START_REMINDER'}]);
 });

 it('取消保留公开原因，发送一次取消通知并使旧提醒失效',async()=>{
  const user=await actor(),id=await create();
  expect((await change(id,user,'BEFORE_START',0)).statusCode).toBe(200);
  await drain();
  const before=await inbox.inject({method:'GET',url:'/api/v1/me/notifications',headers:user.headers});
  const old=before.json().data.items.find((item:{kind:string})=>item.kind==='EVENT_START_REMINDER');
  expect(old).not.toHaveProperty('cancellationReason');
  const payload={expectedVersion:1,reason:'活动调整取消'};
  expect((await adminWrite(id,'cancel',payload)).statusCode).toBe(200);
  expect((await adminWrite(id,'cancel',payload)).statusCode).toBe(200);
  const publicEvent=await app.inject({method:'GET',url:`/api/v1/events/${id}`});
  expect(publicEvent.json().data).toMatchObject({state:'CANCELLED',cancellationReason:'活动调整取消'});
  await drain();await drain();
  expect(await notices(id,user.id)).toEqual([{kind:'EVENT_CANCELLED'},{kind:'EVENT_START_REMINDER'}]);
  const opened=await inbox.inject({method:'POST',url:`/api/v1/me/notifications/${old.id}/open`,headers:user.headers,payload:{}});
  expect(opened.json().data).toEqual({available:false});
  const list=await inbox.inject({method:'GET',url:'/api/v1/me/notifications',headers:user.headers});
  const cancelled=list.json().data.items.find((item:{kind:string})=>item.kind==='EVENT_CANCELLED');
  expect(cancelled).toMatchObject({cancellationReason:'活动调整取消'});
  expect(list.json().data.items.find((item:{id:string})=>item.id===old.id)).not.toHaveProperty('cancellationReason');
  expect((await inbox.inject({method:'POST',url:`/api/v1/me/notifications/${cancelled.id}/open`,headers:user.headers,payload:{}})).json().data)
   .toEqual({available:true,eventId:id});
 });

 it('已到期、受限账号及关闭活动通知均不会投递',async()=>{
  const expired=await actor(),restricted=await actor(),disabled=await actor();
  const expiredId=await create(),restrictedId=await create(),disabledId=await create();
  for(const [id,user] of [[expiredId,expired],[restrictedId,restricted],[disabledId,disabled]] as const)
   expect((await change(id,user,'BEFORE_START',0)).statusCode).toBe(200);
  await db.query("UPDATE community_event_subscriptions SET target_at=statement_timestamp()-interval '1 second' WHERE event_id=$1",[expiredId]);
  await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1",[restricted.id]);
  await db.query('INSERT INTO notification_preferences(owner_id,event_enabled,version) VALUES($1,false,1)',[disabled.id]);
  await drain();
  expect(await notices(expiredId,expired.id)).toEqual([]);
  expect(await notices(restrictedId,restricted.id)).toEqual([]);
  expect(await notices(disabledId,disabled.id)).toEqual([]);
 });

 it.skipIf(!process.env.LUMI_RECRUITMENT_TEST_DATABASE_URL)('真实 PostgreSQL 双 worker 并发只投递一条提醒',async()=>{
  const user=await actor(),id=await create();
  expect((await change(id,user,'BEFORE_START',0)).statusCode).toBe(200);
  const second=await createAuthDatabase({driver:'postgres',url:process.env.LUMI_RECRUITMENT_TEST_DATABASE_URL!,environment:'test'});
  try {
   await Promise.all([consumeCommunityEventNotification(db),consumeCommunityEventNotification(second)]);
   await drain();
   expect(await notices(id,user.id)).toEqual([{kind:'EVENT_START_REMINDER'}]);
   const rows=await db.query('SELECT count(*)::int AS count FROM inbox_notifications n JOIN community_event_notifications e ON e.id=n.community_event_notification_id WHERE e.event_id=$1 AND e.user_id=$2',[id,user.id]);
   expect(rows.rows).toEqual([{count:1}]);
  } finally {await second.close();}
 });

 it('候选选取后退订、改期、账号停用和偏好变化阻止投递',async()=>{
  await drain();
  for(const scenario of ['unsubscribe','reschedule','inactive','preference']){
   const user=await actor(),id=await create();
   expect((await change(id,user,'BEFORE_START',0)).statusCode).toBe(200);
   const intercepted:AuthDatabase={
    query:(sql,params)=>db.query(sql,params),
    close:()=>Promise.resolve(),
    transaction:async run=>{
     if(scenario==='unsubscribe')expect((await change(id,user,null,1)).statusCode).toBe(200);
     if(scenario==='reschedule'){
      expect((await adminWrite(id,'draft',{expectedVersion:1,draft:draft(150,240)})).statusCode).toBe(200);
      expect((await adminWrite(id,'publish',{expectedVersion:2})).statusCode).toBe(200);
     }
     if(scenario==='inactive')await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1",[user.id]);
     if(scenario==='preference')await db.query('INSERT INTO notification_preferences(owner_id,event_enabled,version) VALUES($1,false,1)',[user.id]);
     return db.transaction(run);
    },
   };
   expect(await consumeCommunityEventNotification(intercepted)).toBe(true);
   expect(await notices(id,user.id),scenario).toEqual([]);
  }
 });
});
