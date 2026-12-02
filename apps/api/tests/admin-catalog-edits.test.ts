import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {importWikiCatalog,readCatalogEntry,recordRoleGrant,recordRoleRevocation} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminCatalogService} from '../src/admin/admin-catalog.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';

type Snapshot={schemaVersion:number;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:Record<string,unknown>[];assets:Record<string,unknown>};
const settings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const password='IsolatedCatalog#2026';
let db:AuthDatabase,backend:Awaited<ReturnType<typeof createApiApplication>>,publicApp:typeof backend,csrf:string,entryId:string,entry2:string;
let editor:Reviewer,editor2:Reviewer,operator:Reviewer,superAdmin:Reviewer,fixture:Snapshot;
let serial=0;
async function reviewer(role:'DATA_EDITOR'|'OPERATOR'|'SUPER_ADMIN'|'BOARD_MODERATOR'){
 const userId=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[userId]);
 const boardId=role==='BOARD_MODERATOR'?randomUUID():null;if(boardId)await db.query('INSERT INTO boards(id,slug,name) VALUES($1,$2,$3)',[boardId,boardId,'隔离板块']);
 const grant=await recordRoleGrant(db,{userId,grantedById:userId,roleCode:role,scope:boardId?'BOARD':'GLOBAL',boardId,grantReason:'隔离测试'});
 const login='catalog-edit-'+(++serial);await provisionAdmin(db,{userId,loginName:login,password,reason:'隔离测试'});
 const response=await backend.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:'lumi_admin_csrf='+csrf},payload:{loginName:login,password}});
 expect(response.statusCode,response.body).toBe(200);const header=response.headers['set-cookie'],cookies=Array.isArray(header)?header:[String(header)];
 return {userId,grant,login,cookie:cookies.find(c=>c.startsWith('lumi_admin_session='))!.split(';')[0]};
}
type Reviewer=Awaited<ReturnType<typeof reviewer>>;
const read=(who:Reviewer,path:string,expected=who.login)=>backend.inject({method:'GET',url:'/api/admin/v1/catalog'+path,headers:{cookie:who.cookie,'x-expected-admin':expected}});
const write=(who:Reviewer,id:string,payload:Record<string,unknown>,key:string=randomUUID(),expected=who.login)=>backend.inject({method:'POST',url:`/api/admin/v1/catalog/${id}/edits`,headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:who.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':expected,'idempotency-key':key},payload});
const fields={name:'小火喵·隔离修订',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const body=(expectedVersion=0,baseRevisionNo=1,overrides:Record<string,unknown>={})=>({expectedVersion,baseRevisionNo,fields,reason:'根据来源核对后补充',evidenceUrl:'https://wiki.biligame.com/lumi/fire',...overrides});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});
 const admin=new AdminAuthService(db,settings),catalog=new AdminCatalogService(admin,settings.signingKey,settings.namespace);
 backend=await createApiApplication(AdminModule.configure(admin,undefined,undefined,undefined,undefined,undefined,undefined,undefined,catalog),undefined,'api/admin/v1');
 publicApp=await createApiApplication(AppModule.configure({channel:'disabled'}));
 csrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
 fixture=JSON.parse(await readFile(new URL('../../../apps/client/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;
 const initial=structuredClone(fixture),fire=initial.entries.find(e=>e.id==='fire')!,leaf=initial.entries.find(e=>e.id==='leaf')!;initial.entries=[fire,leaf];initial.assets={};fixture=initial;
 await importWikiCatalog(db,initial);entryId=(await readCatalogEntry(db,'fire'))!.entryId;entry2=(await readCatalogEntry(db,'leaf'))!.entryId;
 editor=await reviewer('DATA_EDITOR');editor2=await reviewer('DATA_EDITOR');operator=await reviewer('OPERATOR');superAdmin=await reviewer('SUPER_ADMIN');
},120000);
afterAll(async()=>{await publicApp?.close();await backend?.close();await db?.close();});

describe('后台资料修订提交',()=>{
 it('只允许资料管理员及超管，校验会话、预期账号、CSRF及社区端隔离',async()=>{
  expect((await read(editor,`/${entryId}/edits`)).statusCode).toBe(200);
  expect((await read(editor,`/${entryId}/edits?unexpected=x`)).statusCode).toBe(400);
  expect((await backend.inject({method:'GET',url:`/api/admin/v1/catalog/${entryId}/edits?unexpected=x`})).statusCode).toBe(401);
  expect((await read(superAdmin,`/${entryId}/edits`)).statusCode).toBe(200);
  expect((await read(operator,`/${entryId}/edits`)).statusCode).toBe(403);
  expect((await write(operator,entryId,body())).statusCode).toBe(403);
  expect((await write(await reviewer('BOARD_MODERATOR'),entryId,body())).statusCode).toBe(403);
  expect((await write(editor,entryId,body(),randomUUID(),editor2.login)).statusCode).toBe(412);
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/catalog/${entryId}/edits`,headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:'lumi_admin_csrf='+csrf,'x-expected-admin':editor.login,'idempotency-key':randomUUID()},payload:body()})).statusCode).toBe(401);
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/catalog/${entryId}/edits`,headers:{origin:'http://untrusted.invalid','x-csrf-token':csrf,cookie:editor.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':editor.login,'idempotency-key':randomUUID()},payload:body()})).statusCode).toBe(403);
  expect((await publicApp.inject({method:'POST',url:`/api/v1/catalog/${entryId}/edits`,payload:body()})).statusCode).toBe(404);
  const revoked=await reviewer('DATA_EDITOR');await recordRoleRevocation(db,{id:revoked.grant.id,expectedRevision:1,revokedById:revoked.userId,revokeReason:'隔离撤权'});expect([401,403]).toContain((await write(revoked,entryId,body())).statusCode);
  const disabled=await reviewer('DATA_EDITOR');await db.query('UPDATE admin_accounts SET enabled=false WHERE user_id=$1',[disabled.userId]);expect((await write(disabled,entryId,body())).statusCode).toBe(401);
  const restricted=await reviewer('DATA_EDITOR');await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1",[restricted.userId]);expect((await write(restricted,entryId,body())).statusCode).toBe(401);
 });
 it('严格拒绝额外字段、错误数值与不安全来源，同时保留未知及真实零值',async()=>{
  const bad=[body(0,1,{privateEmail:'secret'}),body(0,1,{fields:{...fields,skills:['伪造']}}),body(0,1,{fields:{...fields,stats:{...fields.stats,defense:-1}}}),body(0,1,{fields:{...fields,stage:0}}),body(0,1,{reason:''}),body(0,1,{evidenceUrl:'javascript:alert(1)'}),body(0,1,{evidenceUrl:'https://user:password@example.com/path'})];
  for(const value of bad){const result=await write(editor,entryId,value);expect(result.statusCode,result.body).toBe(400);}
  expect((await db.query('SELECT count(*)::int AS n FROM catalog_edit_submissions',[])).rows).toEqual([{n:0}]);
 });
 it('提交、原键重放、冲突、跨管理员键与历史版本保持事务一致',async()=>{
  const key=randomUUID(),request=body(),first=await write(editor,entryId,request,key);expect(first.statusCode,first.body).toBe(200);
  const firstData=first.json().data;expect(firstData).toMatchObject({version:1,baseRevisionNo:1,fields,reason:request.reason,evidenceUrl:request.evidenceUrl});
  expect((await read(editor,`/${entryId}/edits`)).json().data).toMatchObject({version:1,latest:{version:1,fields}});
  const replay=await write(editor,entryId,request,key);expect(replay.statusCode,replay.body).toBe(200);expect(replay.json().data.id).toBe(firstData.id);
  expect((await write(editor,entryId,body(1))).statusCode).toBe(409);
  expect((await write(editor,entryId,body(0,1,{reason:'更改内容'}),key)).statusCode).toBe(409);
  expect((await write(editor2,entryId,body(0))).statusCode).toBe(409);
  const changed=body(1,1,{fields:{...fields,name:'第二份候选'}}),second=await write(editor2,entryId,changed,key);expect(second.statusCode,second.body).toBe(200);expect(second.json().data.version).toBe(2);
  const historical=await read(editor,`/${entryId}/edits/1`);expect(historical.statusCode,historical.body).toBe(200);expect(historical.json().data).toMatchObject({id:firstData.id,version:1,currentVersion:2,state:'SUPERSEDED'});
  const oldReplay=await write(editor,entryId,request,key);expect(oldReplay.statusCode).toBe(200);expect(oldReplay.json().data).toMatchObject({id:firstData.id,currentVersion:2,state:'SUPERSEDED'});
  expect((await read(editor,`/${entryId}/edits/99`)).statusCode).toBe(404);
  expect((await db.query("SELECT count(*)::int AS n FROM admin_audit_events WHERE action='CATALOG_EDIT_SUBMITTED' AND outcome='SUCCESS'",[])).rows).toEqual([{n:2}]);
 });
 it('来源与提交不可篡改，审计失败时提交与审计一起回滚',async()=>{
  const original=await readCatalogEntry(db,'fire'),before=(await db.query('SELECT count(*)::int AS n FROM catalog_edit_submissions',[])).rows;
  await expect(db.query("UPDATE catalog_edit_submissions SET reason='篡改' WHERE entry_id=$1",[entryId])).rejects.toThrow();
  await expect(db.query('DELETE FROM catalog_edit_submissions WHERE entry_id=$1',[entryId])).rejects.toThrow();
  await db.query("CREATE FUNCTION qa_catalog_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='CATALOG_EDIT_SUBMITTED' THEN RAISE EXCEPTION 'QA_AUDIT_FAILED'; END IF; RETURN NEW; END; $$",[]);
  await db.query('CREATE TRIGGER qa_catalog_audit_fail BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION qa_catalog_audit_fail()',[]);
  try{const failure=await write(editor,entryId,body(2,1,{fields:{...fields,name:'回滚候选'}}));expect(failure.statusCode).toBeGreaterThanOrEqual(500);}finally{await db.query('DROP TRIGGER qa_catalog_audit_fail ON admin_audit_events',[]);await db.query('DROP FUNCTION qa_catalog_audit_fail()',[]);}
  expect((await db.query('SELECT count(*)::int AS n FROM catalog_edit_submissions',[])).rows).toEqual(before);expect(await readCatalogEntry(db,'fire')).toEqual(original);
 });
 it('来源更新后拒绝基于旧版本的新提交，但旧回执仍可读取',async()=>{
  const changed=structuredClone(fixture);changed.entries=[changed.entries.find(e=>e.id==='fire')!];changed.entries[0].revision=Number(changed.entries[0].revision)+1;changed.entries[0].name='隔离来源更新';changed.catalogRevision++;changed.checkedAt=new Date(Date.parse(changed.checkedAt)+1000).toISOString();await importWikiCatalog(db,changed);
  expect((await write(editor,entryId,body(2,1,{fields:{...fields,name:'过期来源提交'}}))).statusCode).toBe(409);
  const prior=await read(editor,`/${entryId}/edits/2`);expect(prior.statusCode,prior.body).toBe(200);expect(prior.json().data.baseIsCurrent).toBe(false);
 });
 it('在真实API和数据库中按码点保存边界文本',async()=>{
  const reason='😀'.repeat(1000),name='😀'.repeat(200),valid=body(2,2,{fields:{...fields,name},reason}),created=await write(editor2,entryId,valid);expect(created.statusCode,created.body).toBe(200);expect(created.json().data).toMatchObject({version:3,reason,fields:{name}});
  expect((await write(editor2,entryId,body(3,2,{reason:'😀'.repeat(1001)}))).statusCode).toBe(400);
 });
 it('每账号新提交限速，旧键重试不占额度，并发相同版本最多成功一次',async()=>{
  const limited=await reviewer('DATA_EDITOR');let key='';let lastBody:ReturnType<typeof body>|undefined;
  for(let i=0;i<10;i++){key=randomUUID();lastBody=body(i,1,{fields:{...fields,name:'隔离提交 '+i}});const result=await write(limited,entry2,lastBody,key);expect(result.statusCode,result.body).toBe(200);}
  expect((await write(limited,entry2,body(10,1,{fields:{...fields,name:'超过预算'}}))).statusCode).toBe(429);
  expect((await write(limited,entry2,lastBody!,key)).statusCode).toBe(200);
  const [a,b]=await Promise.all([write(editor,entry2,body(10,1,{fields:{...fields,name:'并发甲'}})),write(superAdmin,entry2,body(10,1,{fields:{...fields,name:'并发乙'}}))]);
  expect([a.statusCode,b.statusCode].sort()).toEqual([200,409]);
 },120000);
});
