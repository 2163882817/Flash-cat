import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {importWikiCatalog,readCatalogEntry,recordRoleGrant,recordRoleRevocation} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminCatalogService} from '../src/admin/admin-catalog.js';
import {AdminCatalogReviewService} from '../src/admin/admin-catalog-reviews.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {PublicCatalogModule,PublicCatalogService} from '../src/catalog/public-catalog.js';
import {createApiApplication} from '../src/application.js';

type Snapshot={schemaVersion:number;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:Record<string,unknown>[];assets:Record<string,unknown>};
const settings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const password='IsolatedCatalog#2026';
let db:AuthDatabase,backend:Awaited<ReturnType<typeof createApiApplication>>,publicApp:typeof backend,csrf:string,entries:string[];
let editor:Reviewer,independent:Reviewer,operator:Reviewer,superAdmin:Reviewer,fixture:Snapshot;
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
const write=(who:Reviewer,id:string,payload:Record<string,unknown>,key:string=randomUUID(),expected=who.login)=>backend.inject({method:'POST',url:`/api/admin/v1/catalog/${id}/edits`,headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:who.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':expected,'idempotency-key':key},payload});
const fields={name:'小火喵·隔离修订',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const body=(expectedVersion=0,baseRevisionNo=1,overrides:Record<string,unknown>={})=>({expectedVersion,baseRevisionNo,fields,reason:'根据来源核对后补充',evidenceUrl:'https://wiki.biligame.com/lumi/fire',...overrides});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});
 const admin=new AdminAuthService(db,settings),catalog=new AdminCatalogService(admin,settings.signingKey,settings.namespace);
 backend=await createApiApplication(AdminModule.configure(admin,undefined,undefined,undefined,undefined,undefined,undefined,undefined,catalog,new AdminCatalogReviewService(admin,settings.signingKey,settings.namespace)),undefined,'api/admin/v1');
 publicApp=await createApiApplication(PublicCatalogModule.configure(new PublicCatalogService(db))); 
 csrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
 fixture=JSON.parse(await readFile(new URL('../../../apps/mobile/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;
 const initial=structuredClone(fixture),fire=initial.entries.find(e=>e.id==='fire')!,leaf=initial.entries.find(e=>e.id==='leaf')!;initial.entries=[fire,leaf,...initial.entries.filter(e=>e.id!=='fire'&&e.id!=='leaf').slice(0,8)];initial.assets={};fixture=initial;
 await importWikiCatalog(db,initial);entries=[];for(const item of initial.entries)entries.push((await readCatalogEntry(db,String(item.id)))!.entryId);
 editor=await reviewer('DATA_EDITOR');independent=await reviewer('DATA_EDITOR');operator=await reviewer('OPERATOR');superAdmin=await reviewer('SUPER_ADMIN');
},120000);
afterAll(async()=>{await publicApp?.close();await backend?.close();await db?.close();});

const decide=(who:Reviewer,id:string,payload:Record<string,unknown>,expected=who.login)=>backend.inject({method:'POST',url:`/api/admin/v1/catalog-edit-reviews/${id}/decide`,headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:who.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':expected},payload});
const decision=(expectedVersion=1,baseRevisionNo=1,action:'approve'|'reject'='approve',reason='Evidence independently checked')=>({expectedVersion,baseRevisionNo,action,reason});
async function make(who:Reviewer,id:string,expectedVersion=0,baseRevisionNo=1,name='Candidate edit'){
 const response=await write(who,id,body(expectedVersion,baseRevisionNo,{fields:{...fields,name},reason:'Source evidence'}));expect(response.statusCode,response.body).toBe(200);return response.json().data as {id:string;version:number};
}
async function changeSource(id:string,seconds:number){
 const index=entries.indexOf(id);expect(index).toBeGreaterThanOrEqual(0);const next=structuredClone(fixture),item=next.entries[index]!;item.revision=Number(item.revision)+1;item.name=String(item.name)+' changed';next.entries=[item];next.catalogRevision++;next.checkedAt=new Date(Date.parse(fixture.checkedAt)+seconds*1000).toISOString();await importWikiCatalog(db,next);
}

const state=(who:Reviewer,id:string,expected=who.login)=>backend.inject({method:'GET',url:`/api/admin/v1/catalog-edit-publications/${id}`,headers:{cookie:who.cookie,'x-expected-admin':expected}});
const publish=(who:Reviewer,id:string,payload:Record<string,unknown>,headers:Record<string,string>={})=>backend.inject({method:'POST',url:`/api/admin/v1/catalog-edit-publications/${id}/publish`,headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:who.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':who.login,...headers},payload});
const publishBody=(version=1,baseRevisionNo=1,expectedPublicationId:string|null=null,reason='已核对复核意见及来源')=>({expectedVersion:version,baseRevisionNo,expectedPublicationId,reason});
const publicRead=(id:string)=>publicApp.inject({method:'GET',url:`/api/v1/catalog/${id}`});

describe('catalog publication',()=>{
 it('blocks pending and rejected edits, unauthorized roles, CSRF and stale identity',async()=>{
  const submitted=await make(editor,entries[0]!);
  expect((await publicRead(entries[0]!)).statusCode).toBe(404);
  expect((await state(editor,submitted.id)).json().data.eligibility).toBe('NOT_APPROVED');
  expect((await publish(editor,submitted.id,publishBody())).statusCode).toBe(409);
  expect((await decide(editor,submitted.id,decision())).statusCode).toBe(403);
  expect((await publish(operator,submitted.id,publishBody())).statusCode).toBe(403);
  expect((await publish(editor,submitted.id,publishBody(),{origin:'https://evil.example'})).statusCode).toBe(403);
  expect((await publish(editor,submitted.id,publishBody(),{'x-csrf-token':'bad'})).statusCode).toBe(403);
  expect((await publish(editor,submitted.id,publishBody(),{'x-expected-admin':independent.login})).statusCode).toBe(412);
  expect((await decide(independent,submitted.id,decision(1,1,'reject','Not supported'))).statusCode).toBe(200);
  expect((await publish(editor,submitted.id,publishBody())).statusCode).toBe(409);
  const revoked=await reviewer('DATA_EDITOR');await recordRoleRevocation(db,{id:revoked.grant.id,expectedRevision:1,revokedById:revoked.userId,revokeReason:'Revoked'});expect([401,403]).toContain((await publish(revoked,submitted.id,publishBody())).statusCode);
 });
 it('publishes a reviewed revision once, exposes only public fields and preserves it during subsequent work',async()=>{
  const entry=entries[1]!,submitted=await make(editor,entry),input=publishBody();
  expect((await decide(independent,submitted.id,decision())).statusCode).toBe(200);
  expect((await state(editor,submitted.id)).json().data.eligibility).toBe('ELIGIBLE');
  expect((await publish(editor,submitted.id,{...input,expectedPublicationId:randomUUID()})).statusCode).toBe(409);
  const first=await publish(editor,submitted.id,input);expect(first.statusCode,first.body).toBe(200);const result=first.json().data,publication=result.publication;
  expect(result.eligibility).toBe('PUBLISHED');expect(result.currentPublicationId).toBe(publication.id);expect(publication.publishedBy).toBe(editor.login);
  expect((await publish(editor,submitted.id,input)).json().data.publication).toEqual(publication);
  const initialEvent=await db.query('SELECT event_type FROM catalog_publication_events WHERE publication_id=$1',[publication.id]);expect(initialEvent.rows).toEqual([{event_type:'CATALOG_PUBLISHED'}]);
  expect((await publish(editor,submitted.id,{...input,reason:'other'})).statusCode).toBe(409);
  expect((await publish(independent,submitted.id,input)).statusCode).toBe(409);
  const visible=await publicRead(entry);expect(visible.statusCode,visible.body).toBe(200);const publicEntry=visible.json().data;
  expect(Object.keys(publicEntry).sort()).toEqual(['id','publicationId','version','baseRevisionNo','fields','sourceUrl','evidenceUrl','sourceCheckedAt','publishedAt'].sort());
  expect(publicEntry.fields.stats).toEqual(fields.stats);expect(publicEntry.publicationId).toBe(publication.id);
  const next=await make(editor,entry,1,1,'Updated candidate');expect((await publicRead(entry)).json().data).toEqual(publicEntry);
  expect((await decide(independent,next.id,decision(2))).statusCode).toBe(200);
  expect((await publish(editor,next.id,publishBody(2,1,null))).statusCode).toBe(409);
  const nextPub=await publish(editor,next.id,publishBody(2,1,publication.id));expect(nextPub.statusCode,nextPub.body).toBe(200);
  const events=await db.query('SELECT publication_id FROM catalog_publication_events WHERE publication_id IN ($1,$2)',[publication.id,nextPub.json().data.publication.id]);expect(events.rows).toHaveLength(2);
  const updated=(await publicRead(entry)).json().data;expect(updated.fields.name).toBe('Updated candidate');expect(updated.publicationId).toBe(nextPub.json().data.publication.id);
  expect((await state(editor,submitted.id)).json().data.publication.id).toBe(publication.id);
  expect((await publish(editor,submitted.id,input)).json().data.publication.id).toBe(publication.id);
  const alias=String(fixture.entries[1]!.id);expect((await publicRead(alias)).json().data).toEqual(updated);
  await expect(db.query('UPDATE catalog_publications SET reason=$2 WHERE id=$1',[publication.id,'tamper'])).rejects.toThrow();
  await expect(db.query('DELETE FROM catalog_publications WHERE id=$1',[publication.id])).rejects.toThrow();
  await expect(db.query('UPDATE catalog_entries SET published_publication_id=$2 WHERE id=$1',[entries[2]!,publication.id])).rejects.toThrow();
  await expect(db.query('UPDATE catalog_entries SET published_publication_id=$2 WHERE id=$1',[entry,publication.id])).rejects.toThrow();
  await changeSource(entry,120);expect((await publicRead(entry)).json().data).toEqual(updated);
 });
 it('rejects obsolete sources and superseded edits',async()=>{
  const old=await make(editor,entries[2]!);expect((await decide(independent,old.id,decision())).statusCode).toBe(200);
  await make(editor,entries[2]!,1,1,'Newer draft');expect((await state(editor,old.id)).json().data.eligibility).toBe('SUPERSEDED');expect((await publish(editor,old.id,publishBody())).statusCode).toBe(409);
  const stale=await make(editor,entries[3]!);expect((await decide(independent,stale.id,decision())).statusCode).toBe(200);await changeSource(entries[3]!,240);
  expect((await state(editor,stale.id)).json().data.eligibility).toBe('STALE_SOURCE');expect((await publish(editor,stale.id,publishBody())).statusCode).toBe(409);
 });
 it('rolls back publication and pointer when audit fails',async()=>{
  const submitted=await make(editor,entries[4]!);expect((await decide(independent,submitted.id,decision())).statusCode).toBe(200);
  await db.query("CREATE FUNCTION qa_catalog_publish_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='CATALOG_PUBLISHED' THEN RAISE EXCEPTION 'qa_audit_fail'; END IF; RETURN NEW; END; $$",[]);
  await db.query('CREATE TRIGGER qa_catalog_publish_audit_fail BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION qa_catalog_publish_audit_fail()',[]);
  try{expect((await publish(editor,submitted.id,publishBody())).statusCode).toBe(500);expect((await publicRead(entries[4]!)).statusCode).toBe(404);expect((await state(editor,submitted.id)).json().data.eligibility).toBe('ELIGIBLE');const leaked=await db.query('SELECT e.* FROM catalog_publication_events e JOIN catalog_publications p ON p.id=e.publication_id WHERE p.submission_id=$1',[submitted.id]);expect(leaked.rows).toHaveLength(0);}finally{await db.query('DROP TRIGGER qa_catalog_publish_audit_fail ON admin_audit_events',[]);await db.query('DROP FUNCTION qa_catalog_publish_audit_fail()',[]);}
  expect((await publish(editor,submitted.id,publishBody())).statusCode).toBe(200);
 });
 it('serializes competing publishers and preserves exactly one publication',async()=>{
  const submitted=await make(editor,entries[5]!);expect((await decide(independent,submitted.id,decision())).statusCode).toBe(200);
  const results=await Promise.all([publish(editor,submitted.id,publishBody()),publish(superAdmin,submitted.id,publishBody())]);expect(results.map(r=>r.statusCode).sort()).toEqual([200,409]);
  const count=await db.query('SELECT count(*)::int AS count FROM catalog_publications WHERE submission_id=$1',[submitted.id]);expect((count.rows[0] as {count:number}).count).toBe(1);
 });
});

