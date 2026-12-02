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
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';

type Snapshot={schemaVersion:number;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:Record<string,unknown>[];assets:Record<string,unknown>};
const settings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const password='IsolatedCatalog#2026';
let db:AuthDatabase,backend:Awaited<ReturnType<typeof createApiApplication>>,publicApp:typeof backend,csrf:string,entries:string[];
let editor:Reviewer,editor2:Reviewer,independent:Reviewer,operator:Reviewer,superAdmin:Reviewer,fixture:Snapshot;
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
 backend=await createApiApplication(AdminModule.configure(admin,undefined,undefined,undefined,undefined,undefined,undefined,undefined,catalog,new AdminCatalogReviewService(admin,settings.signingKey,settings.namespace)),undefined,'api/admin/v1');
 publicApp=await createApiApplication(AppModule.configure({channel:'disabled'}));
 csrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
 fixture=JSON.parse(await readFile(new URL('../../../apps/client/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;
 const initial=structuredClone(fixture),fire=initial.entries.find(e=>e.id==='fire')!,leaf=initial.entries.find(e=>e.id==='leaf')!;initial.entries=[fire,leaf,...initial.entries.filter(e=>e.id!=='fire'&&e.id!=='leaf').slice(0,35)];initial.assets={};fixture=initial;
 await importWikiCatalog(db,initial);entries=[];for(const item of initial.entries)entries.push((await readCatalogEntry(db,String(item.id)))!.entryId);
 editor=await reviewer('DATA_EDITOR');editor2=await reviewer('DATA_EDITOR');independent=await reviewer('DATA_EDITOR');operator=await reviewer('OPERATOR');superAdmin=await reviewer('SUPER_ADMIN');
},120000);
afterAll(async()=>{await publicApp?.close();await backend?.close();await db?.close();});

const queue=(who:Reviewer,state='PENDING_REVIEW',cursor?:string,expected=who.login)=>backend.inject({method:'GET',url:'/api/admin/v1/catalog-edit-reviews?'+new URLSearchParams({state,...cursor?{cursor}:{}}),headers:{cookie:who.cookie,'x-expected-admin':expected}});
const inspect=(who:Reviewer,id:string)=>backend.inject({method:'GET',url:'/api/admin/v1/catalog-edit-reviews/'+id,headers:{cookie:who.cookie,'x-expected-admin':who.login}});
const decide=(who:Reviewer,id:string,payload:Record<string,unknown>,expected=who.login)=>backend.inject({method:'POST',url:`/api/admin/v1/catalog-edit-reviews/${id}/decide`,headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:who.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':expected},payload});
const decision=(expectedVersion=1,baseRevisionNo=1,action:'approve'|'reject'='approve',reason='Evidence independently checked')=>({expectedVersion,baseRevisionNo,action,reason});
async function make(who:Reviewer,id:string,expectedVersion=0,baseRevisionNo=1,name='Candidate edit'){
 const response=await write(who,id,body(expectedVersion,baseRevisionNo,{fields:{...fields,name},reason:'Source evidence'}));expect(response.statusCode,response.body).toBe(200);return response.json().data as {id:string;version:number};
}
async function adminId(who:Reviewer){const result=await db.query('SELECT id FROM admin_accounts WHERE user_id=$1',[who.userId]);return (result.rows[0] as {id:string}).id;}
async function changeSource(id:string,seconds:number){
 const index=entries.indexOf(id);expect(index).toBeGreaterThanOrEqual(0);const next=structuredClone(fixture),item=next.entries[index]!;item.revision=Number(item.revision)+1;item.name=String(item.name)+' changed';next.entries=[item];next.catalogRevision++;next.checkedAt=new Date(Date.parse(fixture.checkedAt)+seconds*1000).toISOString();await importWikiCatalog(db,next);
}

describe('independent catalog edit review',()=>{
 it('requires the independent data role, expected account and CSRF; denies public and revoked sessions',async()=>{
  expect((await backend.inject({method:'GET',url:'/api/admin/v1/catalog-edit-reviews?state=PENDING_REVIEW'})).statusCode).toBe(401);
  expect((await queue(operator)).statusCode).toBe(403);expect((await queue(editor)).statusCode).toBe(200);expect((await queue(superAdmin)).statusCode).toBe(200);
  expect((await queue(editor,'PENDING_REVIEW',undefined,editor2.login)).statusCode).toBe(412);
  expect((await backend.inject({method:'GET',url:'/api/admin/v1/catalog-edit-reviews?state=PENDING_REVIEW&unexpected=x',headers:{cookie:editor.cookie,'x-expected-admin':editor.login}})).statusCode).toBe(400);
  const id=randomUUID(),payload=decision();expect((await backend.inject({method:'POST',url:`/api/admin/v1/catalog-edit-reviews/${id}/decide`,headers:{origin:'http://untrusted.invalid','x-csrf-token':csrf,cookie:editor.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':editor.login},payload})).statusCode).toBe(403);
  expect((await publicApp.inject({method:'GET',url:'/api/v1/catalog-edit-reviews'})).statusCode).toBe(404);
  const revoked=await reviewer('DATA_EDITOR');await recordRoleRevocation(db,{id:revoked.grant.id,expectedRevision:1,revokedById:revoked.userId,revokeReason:'Revoked'});expect([401,403]).toContain((await queue(revoked)).statusCode);
  const disabled=await reviewer('DATA_EDITOR');await db.query('UPDATE admin_accounts SET enabled=false WHERE user_id=$1',[disabled.userId]);expect((await queue(disabled)).statusCode).toBe(401);
  const board=await reviewer('BOARD_MODERATOR');expect((await queue(board)).statusCode).toBe(403);
  const restricted=await reviewer('DATA_EDITOR');await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1",[restricted.userId]);expect((await queue(restricted)).statusCode).toBe(401);
 });
 it('excludes every earlier contributor including super admin, and records immutable independent approval once',async()=>{
  const id=entries[0]!,original=await readCatalogEntry(db,'fire'),one=await make(editor,id,0,1,'First edit'),two=await make(editor2,id,1,1,'Second edit');
  const other=await inspect(independent,two.id);expect(other.statusCode,other.body).toBe(200);expect(other.json().data.eligibility).toBe('ELIGIBLE');
  for(const actor of [editor,editor2]){const view=await inspect(actor,two.id);expect(view.statusCode).toBe(200);expect(view.json().data.eligibility).toBe('CONTRIBUTOR');expect((await decide(actor,two.id,decision(2))).statusCode).toBe(403);}
  await expect(db.query("INSERT INTO catalog_edit_reviews(submission_id,reviewer_admin_id,action,reason,request_hash) VALUES($1,$2,'approve','forged',$3)",[two.id,await adminId(editor),'a'.repeat(64)])).rejects.toThrow('CATALOG_REVIEW_NOT_INDEPENDENT');
  for(const invalid of [{...decision(2),action:'publish'}, {...decision(2),reason:''}, {...decision(2),extra:'private'}, {...decision(2),reason:'😀'.repeat(1001)}])expect((await decide(independent,two.id,invalid)).statusCode).toBe(400);
  expect((await decide(superAdmin,one.id,decision(1))).statusCode).toBe(409);
  const input=decision(2),approved=await decide(superAdmin,two.id,input);expect(approved.statusCode,approved.body).toBe(200);
  const reviews=(await db.query('SELECT id,submission_id,action FROM catalog_edit_reviews WHERE submission_id=$1',[two.id])).rows;expect(reviews).toHaveLength(1);expect((reviews[0] as {action:string}).action).toBe('approve');
  const audits=await db.query("SELECT outcome FROM admin_audit_events WHERE admin_id=$1 AND action='CATALOG_EDIT_REVIEWED'",[await adminId(superAdmin)]);expect(audits.rows).toEqual([{outcome:'SUCCESS'}]);
  await expect(db.query("UPDATE catalog_edit_reviews SET reason='forged' WHERE submission_id=$1",[two.id])).rejects.toThrow();await expect(db.query('DELETE FROM catalog_edit_reviews WHERE submission_id=$1',[two.id])).rejects.toThrow();
  expect((await decide(superAdmin,two.id,input)).statusCode).toBe(200);expect((await decide(superAdmin,two.id,decision(2,1,'reject'))).statusCode).toBe(409);expect((await decide(independent,two.id,input)).statusCode).toBe(409);
  expect(await readCatalogEntry(db,'fire')).toEqual(original);
  const newer=await make(editor,id,2,1,'Third edit');expect(newer.version).toBe(3);await changeSource(id,1000);
  expect((await decide(superAdmin,two.id,input)).statusCode).toBe(200);
  const prior=await read(editor,`/${id}/edits/2`);expect(prior.statusCode).toBe(200);expect(prior.json().data).toMatchObject({version:2,currentVersion:3,baseIsCurrent:false,state:'APPROVED',review:{action:'approve',reviewedBy:superAdmin.login}});
  const fresh=await make(editor2,id,3,2,'New source edit');expect((await inspect(editor,fresh.id)).json().data.eligibility).toBe('ELIGIBLE');expect((await decide(editor,fresh.id,decision(4,2))).statusCode).toBe(200);
 });
 it('does not let a super admin review an edit to which that admin contributed',async()=>{
  const id=entries[2]!,first=await make(superAdmin,id,0,1,'Super contribution'),second=await make(editor,id,1,1,'Editor contribution');
  expect((await decide(superAdmin,second.id,decision(2))).statusCode).toBe(403);expect((await inspect(superAdmin,second.id)).json().data.eligibility).toBe('CONTRIBUTOR');expect(first.id).not.toBe(second.id);
  const response=await decide(independent,second.id,decision(2,1,'reject','Insufficient evidence'));expect(response.statusCode,response.body).toBe(200);
  const submission=await read(editor,`/${id}/edits/2`);expect(submission.json().data).toMatchObject({state:'REJECTED',review:{action:'reject',reason:'Insufficient evidence',reviewedBy:independent.login}});
 });
 it('rejects stale source without changing the imported source or accepting a forged SQL decision',async()=>{
  const id=entries[1]!,submitted=await make(editor,id,0,1,'Old source');await changeSource(id,2000);const source=await readCatalogEntry(db,'leaf');
  const view=await inspect(independent,submitted.id);expect(view.statusCode,view.body).toBe(200);expect(view.json().data.eligibility).toBe('STALE_SOURCE');
  expect((await decide(independent,submitted.id,decision())).statusCode).toBe(409);expect(await readCatalogEntry(db,'leaf')).toEqual(source);
  await expect(db.query("INSERT INTO catalog_edit_reviews(submission_id,reviewer_admin_id,action,reason,request_hash) VALUES($1,$2,'approve','forged',$3)",[submitted.id,await adminId(independent),'b'.repeat(64)])).rejects.toThrow('CATALOG_REVIEW_STALE');
  expect((await db.query('SELECT id FROM catalog_edit_reviews WHERE submission_id=$1',[submitted.id])).rows).toHaveLength(0);
 });
 it('rolls back the decision when audit fails',async()=>{
  const id=entries[3]!,submitted=await make(editor,id),before=(await db.query('SELECT count(*)::int AS n FROM catalog_edit_reviews',[])).rows;
  await db.query("CREATE FUNCTION qa_catalog_review_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='CATALOG_EDIT_REVIEWED' THEN RAISE EXCEPTION 'QA_AUDIT_FAILED'; END IF; RETURN NEW; END; $$",[]);
  await db.query('CREATE TRIGGER qa_catalog_review_audit_fail BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION qa_catalog_review_audit_fail()',[]);
  try{expect((await decide(independent,submitted.id,decision())).statusCode).toBeGreaterThanOrEqual(500);}finally{await db.query('DROP TRIGGER qa_catalog_review_audit_fail ON admin_audit_events',[]);await db.query('DROP FUNCTION qa_catalog_review_audit_fail()',[]);}
  expect((await db.query('SELECT count(*)::int AS n FROM catalog_edit_reviews',[])).rows).toEqual(before);expect((await decide(independent,submitted.id,decision())).statusCode).toBe(200);
 });
 it('serializes competing independent reviewers so exactly one decision commits',async()=>{
  const submitted=await make(editor,entries[4]!);const results=await Promise.all([decide(editor2,submitted.id,decision()),decide(independent,submitted.id,decision(1,1,'reject','Not enough evidence'))]);
  expect(results.map(r=>r.statusCode).sort()).toEqual([200,409]);expect((await db.query('SELECT id FROM catalog_edit_reviews WHERE submission_id=$1',[submitted.id])).rows).toHaveLength(1);
 });
 it('paginates pending and completed reviews with cursors bound to state and account',async()=>{
  const authors=[await reviewer('DATA_EDITOR'),await reviewer('DATA_EDITOR'),await reviewer('DATA_EDITOR')];
  for(let i=0;i<25;i++)await make(authors[i%3]!,entries[i+6]!,0,1,'Queue '+i);
  const first=await queue(superAdmin);expect(first.statusCode,first.body).toBe(200);const page=first.json().data;expect(page.items).toHaveLength(20);expect(page.hasMore).toBe(true);expect(typeof page.nextCursor).toBe('string');
  const next=await queue(superAdmin,'PENDING_REVIEW',page.nextCursor);expect(next.statusCode,next.body).toBe(200);const tail=next.json().data;expect(new Set([...page.items,...tail.items].map((v:{submission:{id:string}})=>v.submission.id)).size).toBe(page.items.length+tail.items.length);
  expect((await queue(independent,'PENDING_REVIEW',page.nextCursor)).statusCode).toBe(400);expect((await queue(superAdmin,'DECIDED',page.nextCursor)).statusCode).toBe(400);expect((await queue(superAdmin,'PENDING_REVIEW',page.nextCursor+'x')).statusCode).toBe(400);
  const done=await queue(superAdmin,'DECIDED');expect(done.statusCode,done.body).toBe(200);expect(done.json().data.items.length).toBeGreaterThanOrEqual(2);
 },120000);
});
