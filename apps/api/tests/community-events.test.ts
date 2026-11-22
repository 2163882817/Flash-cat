import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminCommunityEventModule} from '../src/admin/admin-community-events.js';
import {CommunityEventModule,CommunityEventService} from '../src/events/community-events.js';
import {createApiApplication} from '../src/application.js';

const settings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,
 sessionKey:randomBytes(32),signingKey:randomBytes(32)};
let db:AuthDatabase,adminAuth:AdminAuthService,backend:Awaited<ReturnType<typeof createApiApplication>>,publicApp:typeof backend;
let operator:Admin,superAdmin:Admin,editor:Admin,csrf:string;
type Admin={login:string;cookie:string};
async function admin(login:string,role:'OPERATOR'|'SUPER_ADMIN'|'DATA_EDITOR'):Promise<Admin>{
 const userId=randomUUID();
 login=login+'-'+userId.slice(0,8);
 await db.query('INSERT INTO users(id) VALUES($1)',[userId]);
 await recordRoleGrant(db,{userId,grantedById:userId,roleCode:role,scope:'GLOBAL',boardId:null,grantReason:'隔离测试'});
 await provisionAdmin(db,{userId,loginName:login,password:'TestEvents#2026Pass',reason:'隔离测试'});
 const result=await adminAuth.login({loginName:login,password:'TestEvents#2026Pass'},'127.0.0.1','isolated-test');
 return {login,cookie:'lumi_admin_session='+result.credential};
}
function draft(overrides:Record<string,unknown>={}){
 const now=Date.now();
 return {title:'测试活动',sourceUrl:'https://example.com/activity',sourceKind:'OFFICIAL',gameVersion:'1.0',
  platform:null,server:null,sourceTimeZone:'Asia/Shanghai',startsAt:new Date(now-3600000).toISOString(),
  endsAt:new Date(now+3600000).toISOString(),checkedAt:new Date(now-1000).toISOString(),participation:'参加活动',...overrides};
}
function write(who:Admin,id:string,action:'draft'|'publish',payload:object,headers:Record<string,string>={}){
 return backend.inject({method:'POST',url:`/api/admin/v1/events/${id}/${action}`,headers:{
  origin:settings.origin,'x-csrf-token':csrf,cookie:who.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':who.login,...headers},payload});
}
const read=(id:string)=>publicApp.inject({method:'GET',url:`/api/v1/events/${id}`});
async function publicList(){
 const items:{id:string}[]=[];
 let cursor:string|null=null;
 do {
  const response:Awaited<ReturnType<typeof publicApp.inject>>=await publicApp.inject({method:'GET',url:'/api/v1/events'+(cursor?'?after='+cursor:'')});
  expect(response.statusCode).toBe(200);
  items.push(...response.json().data.items);
  cursor=response.json().data.nextCursor;
 } while(cursor);
 return items;
}
async function adminList(who:Admin){
 const items:{id:string}[]=[];
 let cursor:string|null=null;
 do {
  const response:Awaited<ReturnType<typeof backend.inject>>=await backend.inject({method:'GET',url:'/api/admin/v1/events'+(cursor?'?after='+cursor:''),
   headers:{cookie:who.cookie,'x-expected-admin':who.login}});
  expect(response.statusCode).toBe(200);
  items.push(...response.json().data.items);
  cursor=response.json().data.nextCursor;
 } while(cursor);
 return items;
}

beforeAll(async()=>{
 const databaseUrl=process.env.LUMI_RECRUITMENT_TEST_DATABASE_URL;
 if (databaseUrl) {
  const url=new URL(databaseUrl);
  if (!['127.0.0.1','localhost','[::1]'].includes(url.hostname) || url.pathname!=='/lumi_s6_test') throw Error('需使用本机独立 lumi_s6_test 测试数据库');
 }
 db=databaseUrl?await createAuthDatabase({driver:'postgres',url:databaseUrl,environment:'test'})
  :await createAuthDatabase({driver:'pglite',environment:'test'});
 adminAuth=new AdminAuthService(db,settings);
 backend=await createApiApplication(AdminCommunityEventModule.configure(adminAuth),undefined,'api/admin/v1');
 publicApp=await createApiApplication(CommunityEventModule.configure(new CommunityEventService(db)));
 csrf=adminAuth.configuration().csrfToken;
 operator=await admin('events-operator','OPERATOR');
 superAdmin=await admin('events-super','SUPER_ADMIN');
 editor=await admin('events-editor','DATA_EDITOR');
},120000);
afterAll(async()=>{await backend?.close();await publicApp?.close();await db?.close();});

describe('公告活动发布',()=>{
 it('仅全局运营和超级管理员可操作，验证登录身份与 CSRF',async()=>{
  const id=randomUUID(),body={expectedVersion:0,draft:draft()};
  expect((await write(editor,id,'draft',body)).statusCode).toBe(403);
  expect((await write(operator,id,'draft',body,{'x-expected-admin':superAdmin.login})).statusCode).toBe(412);
  expect((await write(operator,id,'draft',body,{'x-csrf-token':'wrong'})).statusCode).toBe(403);
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/events/${id}/draft`,headers:{
   origin:settings.origin,'x-csrf-token':csrf,cookie:'lumi_admin_csrf='+csrf,'x-expected-admin':operator.login},payload:body})).statusCode).toBe(401);
  expect((await write(operator,id,'draft',body)).statusCode).toBe(200);
  expect((await write(superAdmin,id,'publish',{expectedVersion:1})).statusCode).toBe(200);
 });

 it('草稿不公开，编辑后沿用发布版本，重放不重复审计，过期版本冲突',async()=>{
  const id=randomUUID(),first=draft(),next={...first,title:'已编辑的活动'};
  expect((await write(operator,id,'draft',{expectedVersion:0,draft:first})).statusCode).toBe(200);
  expect((await read(id)).statusCode).toBe(404);
  expect((await publicList()).map(item=>item.id)).not.toContain(id);
  expect(await adminList(operator)).toEqual(expect.arrayContaining([expect.objectContaining({id,version:1})]));
  expect((await write(operator,id,'draft',{expectedVersion:0,draft:first})).statusCode).toBe(200);
  expect((await write(operator,id,'publish',{expectedVersion:1})).statusCode).toBe(200);
  expect(await publicList()).toEqual(expect.arrayContaining([expect.objectContaining({id,version:1})]));
  expect((await write(operator,id,'publish',{expectedVersion:1})).statusCode).toBe(200);
  expect((await read(id)).json().data).toMatchObject({title:first.title,version:1});
  expect((await write(operator,id,'draft',{expectedVersion:1,draft:next})).statusCode).toBe(200);
  expect((await read(id)).json().data).toMatchObject({title:first.title,version:1});
  expect((await write(operator,id,'publish',{expectedVersion:1})).statusCode).toBe(409);
  expect((await write(operator,id,'draft',{expectedVersion:1,draft:{...next,title:'冲突'}})).statusCode).toBe(409);
  expect((await write(operator,id,'publish',{expectedVersion:2})).statusCode).toBe(200);
  expect((await read(id)).json().data).toMatchObject({title:next.title,version:2});
  const audits=await db.query("SELECT action FROM admin_audit_events WHERE reason LIKE $1 AND action IN ('COMMUNITY_EVENT_DRAFT_SAVED','COMMUNITY_EVENT_PUBLISHED')",['%'+id+'%']);
  expect(audits.rows).toHaveLength(4);
 });

 it('服务器时间决定未开始、进行中和已结束，无截止时间持续进行',async()=>{
  const now=Date.now();
  const cases=[
   {state:'UPCOMING',startsAt:new Date(now+7200000).toISOString(),endsAt:new Date(now+10800000).toISOString()},
   {state:'ONGOING',startsAt:new Date(now-7200000).toISOString(),endsAt:new Date(now+7200000).toISOString()},
   {state:'ENDED',startsAt:new Date(now-10800000).toISOString(),endsAt:new Date(now-7200000).toISOString()},
   {state:'ONGOING',startsAt:new Date(now-7200000).toISOString(),endsAt:null},
  ];
  for(const {state,...times} of cases){
   const id=randomUUID();
   expect((await write(operator,id,'draft',{expectedVersion:0,draft:draft(times)})).statusCode).toBe(200);
   expect((await write(operator,id,'publish',{expectedVersion:1})).statusCode).toBe(200);
   expect((await read(id)).json().data).toMatchObject({state,...times});
  }
 });

 it('拒绝无效来源、时区、范围、时间和未来核对时间',async()=>{
  const now=Date.now();
  const invalid=[
   {sourceUrl:'http://example.com/a'},{sourceUrl:'https://user:pass@example.com/a'},
   {sourceUrl:'https://example.com:444/a'},{sourceTimeZone:'Asia/Invalid'},
   {sourceTimeZone:'UTC+8'},{platform:null,server:'一区'},
   {startsAt:'2026-03-01T12:00:00'},{endsAt:'2000-01-01T00:00:00Z'},
   {checkedAt:new Date(now+86400000).toISOString()},{sourceKind:'UNKNOWN'},
  ];
  for(const patch of invalid){
   const result=await write(operator,randomUUID(),'draft',{expectedVersion:0,draft:draft(patch)});
   expect(result.statusCode,JSON.stringify(patch)).toBe(400);
  }
  const offset={startsAt:'2026-01-01T08:00:00+08:00',endsAt:null};
  const id=randomUUID(),result=await write(operator,id,'draft',{expectedVersion:0,draft:draft(offset)});
  expect(result.statusCode).toBe(200);
  expect(result.json().data.draft.startsAt).toBe('2026-01-01T00:00:00.000Z');
 });

 it('按状态过滤、保留无筛选接口并拒绝无效状态和游标',async()=>{
  const now=Date.now(),ids:Record<string,string>={};
  const samples=[
   {state:'UPCOMING',startsAt:new Date(now+86400000).toISOString(),endsAt:null},
   {state:'ONGOING',startsAt:new Date(now-86400000).toISOString(),endsAt:null},
   {state:'ENDED',startsAt:new Date(now-172800000).toISOString(),endsAt:new Date(now-86400000).toISOString()},
  ];
  for(const {state,...times} of samples){
   const id=randomUUID();ids[state]=id;
   const payload=JSON.stringify(draft(times));
   await db.query('INSERT INTO community_events(id,draft,publication,published_version,published_at) VALUES ($1,$2::jsonb,$2::jsonb,1,statement_timestamp())',[id,payload]);
  }
  const hidden=randomUUID(),hiddenDraft=JSON.stringify(draft());
  await db.query('INSERT INTO community_events(id,draft) VALUES ($1,$2::jsonb)',[hidden,hiddenDraft]);
  for(const {state} of samples){
   let after:string|null=null,found=false;
   do {
    const query:URLSearchParams=new URLSearchParams({state,...after?{after}:{}});
    const response:Awaited<ReturnType<typeof publicApp.inject>>=await publicApp.inject({method:'GET',url:'/api/v1/events?'+query});
    expect(response.statusCode).toBe(200);
    const page:{items:{id:string;state:string}[];nextCursor:string|null}=response.json().data;
    expect(page.items.every((item:{state:string})=>item.state===state)).toBe(true);
    found ||= page.items.some((item:{id:string})=>item.id===ids[state]);
    expect(page.items.some((item:{id:string})=>item.id===hidden)).toBe(false);
    after=page.nextCursor;
   } while(after);
   expect(found).toBe(true);
  }
  const all=await publicList();
  for(const id of Object.values(ids))expect(all.map(item=>item.id)).toContain(id);
  expect(all.map(item=>item.id)).not.toContain(hidden);
  expect((await publicApp.inject({method:'GET',url:'/api/v1/events?state=BAD'})).statusCode).toBe(400);
  expect((await publicApp.inject({method:'GET',url:'/api/v1/events?state=ONGOING&after=bad'})).statusCode).toBe(400);
  const unknown=await publicApp.inject({method:'GET',url:'/api/v1/events?state=ONGOING&after='+randomUUID()});
  expect(unknown.statusCode).toBe(200);
  expect(unknown.json().data.items).toEqual([]);
 });

 it('同一开始时间跨 20 项分页按时间和 ID 排序且无重复遗漏',async()=>{
  const ids:string[]=[];
  for(let i=0;i<25;i++){
   const id=randomUUID();ids.push(id);
   const payload=JSON.stringify(draft({startsAt:i<23?'2090-01-01T00:00:00.000Z':'2091-01-01T00:00:00.000Z',endsAt:null}));
   await db.query('INSERT INTO community_events(id,draft,publication,published_version,published_at) VALUES ($1,$2::jsonb,$2::jsonb,1,statement_timestamp())',[id,payload]);
  }
  const seen:{id:string;startsAt:string}[]=[];
  let cursor:string|null=null,pages=0;
  do {
   const query:URLSearchParams=new URLSearchParams({state:'UPCOMING',...cursor?{after:cursor}:{}});
   const response:Awaited<ReturnType<typeof publicApp.inject>>=await publicApp.inject({method:'GET',url:'/api/v1/events?'+query});
   expect(response.statusCode).toBe(200);
   const page:{items:{id:string;startsAt:string}[];nextCursor:string|null}=response.json().data;
   expect(page.items.length).toBeLessThanOrEqual(20);
   seen.push(...page.items);pages++;cursor=page.nextCursor;
  } while(cursor && pages<100);
  expect(cursor).toBeNull();expect(pages).toBeGreaterThan(1);
  expect(new Set(seen.map(item=>item.id)).size).toBe(seen.length);
  const selected=seen.filter(item=>ids.includes(item.id));
  expect(selected).toHaveLength(25);
  const expected=[...ids.slice(0,23).sort(),...ids.slice(23).sort()];
  expect(selected.map(item=>item.id)).toEqual(expected);
 });
});
