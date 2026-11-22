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
let db:AuthDatabase,backend:Awaited<ReturnType<typeof createApiApplication>>,publicApp:typeof backend,csrf:string;
let editor:Reviewer,editor2:Reviewer,operator:Reviewer,superAdmin:Reviewer,entryId:string,secondId:string;
let snapshot:Snapshot;
let serial=0;
async function reviewer(role:'DATA_EDITOR'|'OPERATOR'|'SUPER_ADMIN'|'BOARD_MODERATOR'){
 const userId=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[userId]);
 const boardId=role==='BOARD_MODERATOR'?randomUUID():null;if(boardId)await db.query('INSERT INTO boards(id,slug,name) VALUES($1,$2,$3)',[boardId,boardId,'隔离板块']);
 const grant=await recordRoleGrant(db,{userId,grantedById:userId,roleCode:role,scope:boardId?'BOARD':'GLOBAL',boardId,grantReason:'隔离测试'});
 const login='catalog-review-'+(++serial);await provisionAdmin(db,{userId,loginName:login,password,reason:'隔离测试'});
 const response=await backend.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:'lumi_admin_csrf='+csrf},payload:{loginName:login,password}});
 expect(response.statusCode,response.body).toBe(200);
 const header=response.headers['set-cookie'],cookies=Array.isArray(header)?header:[String(header)];
 return {userId,grant,login,cookie:cookies.find(c=>c.startsWith('lumi_admin_session='))!.split(';')[0]};
}
type Reviewer=Awaited<ReturnType<typeof reviewer>>;
const read=(who:Reviewer,path:string,expected=who.login)=>backend.inject({method:'GET',url:'/api/admin/v1/catalog'+path,headers:{cookie:who.cookie,'x-expected-admin':expected}});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});
 const admin=new AdminAuthService(db,settings),catalog=new AdminCatalogService(admin,settings.signingKey,settings.namespace);
 backend=await createApiApplication(AdminModule.configure(admin,undefined,undefined,undefined,undefined,undefined,undefined,undefined,catalog),undefined,'api/admin/v1');
 publicApp=await createApiApplication(AppModule.configure({channel:'disabled'}));
 csrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
 snapshot=JSON.parse(await readFile(new URL('../../../apps/mobile/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;
 const initial=structuredClone(snapshot),fire=initial.entries.find(e=>e.id==='fire')!,missing=initial.entries.find(e=>e.stage===null&&e.id!=='fire')!;
 initial.entries=[fire,missing,...initial.entries.filter(e=>e.id!=='fire'&&e.id!==missing.id).slice(0,24)];initial.assets={};await importWikiCatalog(db,initial);
 entryId=(await readCatalogEntry(db,'fire'))!.entryId;
 secondId=(await readCatalogEntry(db,String(initial.entries[1].id)))!.entryId;
 for(let i=1;i<=21;i++){
  const update=structuredClone(initial),item=update.entries[0];update.entries=[item];update.checkedAt=new Date(Date.parse(initial.checkedAt)+i*86400000).toISOString();update.catalogRevision=initial.catalogRevision+i;item.revision=Number(fire.revision)+i;item.name=`小火喵 ${i}`;await importWikiCatalog(db,update);
 }
 const checked=structuredClone(initial),item=checked.entries[0];checked.entries=[item];checked.checkedAt=new Date(Date.parse(initial.checkedAt)+22*86400000).toISOString();checked.catalogRevision=initial.catalogRevision+21;item.revision=Number(fire.revision)+21;item.name='小火喵 21';await importWikiCatalog(db,checked);
 editor=await reviewer('DATA_EDITOR');editor2=await reviewer('DATA_EDITOR');operator=await reviewer('OPERATOR');superAdmin=await reviewer('SUPER_ADMIN');
},120000);
afterAll(async()=>{await publicApp?.close();await backend?.close();await db?.close();});

describe('后台资料候选核对',()=>{
 it('只授权资料管理员及超级管理员，拒绝游客、错账号、撤销权限与普通端',async()=>{
  expect((await backend.inject({method:'GET',url:'/api/admin/v1/catalog'})).statusCode).toBe(401);
  expect((await read(operator,'')).statusCode).toBe(403);
  expect((await read(await reviewer('BOARD_MODERATOR'),'')).statusCode).toBe(403);
  expect((await read(editor,'',editor2.login)).statusCode).toBe(412);
  expect((await read(editor,'')).statusCode).toBe(200);
  expect((await read(superAdmin,'')).statusCode).toBe(200);
  expect((await publicApp.inject({method:'GET',url:'/api/v1/catalog'})).statusCode).toBe(404);
  const revoked=await reviewer('DATA_EDITOR');await recordRoleRevocation(db,{id:revoked.grant.id,expectedRevision:1,revokedById:revoked.userId,revokeReason:'撤销测试'});
  expect([401,403]).toContain((await read(revoked,'')).statusCode);
  const disabled=await reviewer('DATA_EDITOR');await db.query('UPDATE admin_accounts SET enabled=false WHERE user_id=$1',[disabled.userId]);expect((await read(disabled,'')).statusCode).toBe(401);
  const restricted=await reviewer('DATA_EDITOR');await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1",[restricted.userId]);expect((await read(restricted,'')).statusCode).toBe(401);
 });
 it('分页和筛选游标绑定查询与管理员，查询只读且不泄露原始批次',async()=>{
  const before=(await db.query('SELECT count(*)::int AS n FROM catalog_revisions',[])).rows;
  const first=await read(editor,'');expect(first.statusCode,first.body).toBe(200);
  const page=first.json().data;expect(page.items).toHaveLength(20);expect(page.hasMore).toBe(true);expect(typeof page.nextCursor).toBe('string');
  const next=await read(editor,'?cursor='+encodeURIComponent(page.nextCursor));expect(next.statusCode,next.body).toBe(200);expect(next.json().data.items.length).toBe(6);
  const all=[...page.items,...next.json().data.items].map((value:{id:string})=>value.id);expect(new Set(all).size).toBe(26);expect(all).toEqual([...all].sort());
  expect((await read(editor,'?q=火&cursor='+encodeURIComponent(page.nextCursor))).statusCode).toBe(400);
  expect((await read(editor2,'?cursor='+encodeURIComponent(page.nextCursor))).statusCode).toBe(400);
  expect((await read(editor,'?cursor='+encodeURIComponent(page.nextCursor+'x'))).statusCode).toBe(400);
  const literal=await read(editor,'?q=%25');expect(literal.statusCode).toBe(200);expect(literal.json().data.items).toHaveLength(0);
  for(const q of ['fire','小火喵',entryId]){const found=await read(editor,'?q='+encodeURIComponent(q));expect(found.statusCode,found.body).toBe(200);expect(found.json().data.items.some((x:{id:string})=>x.id===entryId)).toBe(true);}
  expect((await read(editor,'?unexpected=x')).statusCode).toBe(400);
  expect((await read(editor,'?q='+encodeURIComponent('火'.repeat(81)))).statusCode).toBe(400);
  expect(JSON.stringify(page)).not.toContain('snapshot');expect(JSON.stringify(page)).not.toContain('payload');
  expect((await db.query('SELECT count(*)::int AS n FROM catalog_revisions',[])).rows).toEqual(before);
 });
 it('历史分页完整、绑定目标和账号，错误参数及不存在版本安全返回',async()=>{
  const first=await read(editor,`/${entryId}/revisions`);expect(first.statusCode,first.body).toBe(200);
  const page=first.json().data;expect(page.items).toHaveLength(20);expect(page.hasMore).toBe(true);
  const next=await read(editor,`/${entryId}/revisions?cursor=${encodeURIComponent(page.nextCursor)}`);expect(next.statusCode,next.body).toBe(200);expect(next.json().data.items).toHaveLength(2);
  expect((await read(editor,`/${secondId}/revisions?cursor=${encodeURIComponent(page.nextCursor)}`)).statusCode).toBe(400);
  expect((await read(editor2,`/${entryId}/revisions?cursor=${encodeURIComponent(page.nextCursor)}`)).statusCode).toBe(400);
  expect((await read(editor,`/${entryId}?revision=999999`)).statusCode).toBe(404);
  expect((await read(editor,`/${entryId}?revision=0`)).statusCode).toBe(400);
  expect((await read(editor,'/bad-id')).statusCode).toBe(404);
 });
 it('详情区分条目修订采集时间与后续检查，历史状态和未知字段真实保留',async()=>{
  const current=await read(editor,`/${entryId}`);expect(current.statusCode,current.body).toBe(200);
  const detail=current.json().data;expect(detail).toMatchObject({entry:{id:entryId,revisionNo:22,name:'小火喵 21'},currentRevisionNo:22,sourcePageId:652,status:'IMPORTED'});
  expect(detail.lastSeenAt).toBe(new Date(Date.parse(snapshot.checkedAt)+22*86400000).toISOString());
  expect(detail.entry.checkedAt).toBe(new Date(Date.parse(snapshot.checkedAt)+21*86400000).toISOString());
  expect(detail.aliases).toEqual(expect.arrayContaining(['fire','wiki-652']));
  const original=snapshot.entries.find(e=>e.id==='fire')!;expect(detail.fields.attributes).toEqual(original.attributes);expect(detail.fields.stats).toEqual(original.stats??null);
  const thumbnail=original.thumbnail as {sha256:string}|null;if(thumbnail)expect(detail.media.some((m:{sha256:string})=>m.sha256===thumbnail.sha256)).toBe(true);
  expect(Object.keys(detail).sort()).toEqual(['aliases','currentRevisionNo','entry','fields','lastSeenAt','media','revisionId','sourcePageId','sourceUpdatedAt','status'].sort());
  expect(JSON.stringify(detail)).not.toContain('snapshot');expect(JSON.stringify(detail)).not.toContain('payload');
  for(const m of detail.media){const u=new URL(m.sourceUrl);expect(u.protocol).toBe('https:');expect(u.hostname).toBe('patchwiki.biligame.com');}
  const old=await read(editor,`/${entryId}?revision=1`);expect(old.statusCode,old.body).toBe(200);expect(old.json().data.entry).toMatchObject({revisionNo:1,name:'小火喵'});expect(old.json().data.currentRevisionNo).toBe(22);
  const missing=snapshot.entries.find(e=>e.stage===null&&e.id!=='fire')!;const found=await readCatalogEntry(db,String(missing.id));expect(found).toBeTruthy();
  const unknown=await read(editor,`/${found!.entryId}`);expect(unknown.statusCode).toBe(200);expect(unknown.json().data.fields.stage).toBeNull();
 });
});
