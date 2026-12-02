import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createStoredSession,importWikiCatalog,readCatalogEntry,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminCatalogService} from '../src/admin/admin-catalog.js';
import {AdminCatalogCorrectionService} from '../src/admin/admin-catalog-corrections.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {CatalogCorrectionModule,CatalogCorrectionService} from '../src/catalog/catalog-corrections.js';
import {createApiApplication} from '../src/application.js';

type Snapshot={schemaVersion:number;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:Record<string,unknown>[];assets:Record<string,unknown>};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const authSettings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:authSettings.credentialKey}]});
const evidence='https://wiki.biligame.com/lumi/fire',hash='a'.repeat(64),password='IsolatedCatalog#2026';
const fields={name:'隔离资料',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
let db:AuthDatabase,auth:EmailAuthService,backend:Awaited<ReturnType<typeof createApiApplication>>,publicApp:typeof backend,csrf:string,entries:string[],publication:string,otherPublication:string;
let editor:Admin,reviewer:Admin,operator:Admin;
type Admin={id:string;userId:string;login:string;cookie:string};
async function admin(login:string,role:'DATA_EDITOR'|'OPERATOR'='DATA_EDITOR',userId=randomUUID()):Promise<Admin>{
 await db.query('INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);
 await recordRoleGrant(db,{userId,grantedById:userId,roleCode:role,scope:'GLOBAL',boardId:null,grantReason:'隔离测试'});
 const result=await provisionAdmin(db,{userId,loginName:login,password,reason:'隔离测试'});
 const response=await backend.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:adminSettings.origin,'x-csrf-token':csrf,cookie:'lumi_admin_csrf='+csrf},payload:{loginName:login,password}});
 expect(response.statusCode,response.body).toBe(200);const header=response.headers['set-cookie'],cookies=Array.isArray(header)?header:[String(header)];
 return {id:result.id,userId,login,cookie:cookies.find(c=>c.startsWith('lumi_admin_session='))!.split(';')[0]!};
}
async function makePublication(entry:string,version:number,previous:string|null,defense:number){
 const submission=await db.query('INSERT INTO catalog_edit_submissions(entry_id,version,base_revision_no,admin_id,payload,reason,evidence_url,idempotency_key,request_hash) VALUES($1,$2,1,$3,$4,$5,$6,$7,$8) RETURNING id',[entry,version,editor.id,JSON.stringify({...fields,name:'隔离资料'+version,stats:{...fields.stats,defense}}),'隔离编辑',evidence,randomUUID(),hash]);
 const submissionId=(submission.rows[0] as {id:string}).id;
 const review=await db.query("INSERT INTO catalog_edit_reviews(submission_id,reviewer_admin_id,action,reason,request_hash) VALUES($1,$2,'approve','隔离复核',$3) RETURNING id",[submissionId,reviewer.id,hash]);
 const published=await db.query("INSERT INTO catalog_publications(entry_id,submission_id,review_id,previous_publication_id,admin_id,reason,request_hash) VALUES($1,$2,$3,$4,$5,'隔离发布',$6) RETURNING id",[entry,submissionId,(review.rows[0] as {id:string}).id,previous,editor.id,hash]);
 return (published.rows[0] as {id:string}).id;
}
async function owner(userId=randomUUID()){
 await db.query('INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);await db.query("INSERT INTO profiles(user_id,nickname) VALUES($1,'隔离玩家') ON CONFLICT DO NOTHING",[userId]);
 const credential=issuer.issue('WEB_SESSION'),raw=credential.reveal();await createStoredSession(db,{userId,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});return {id:userId,cookie:'lumi_session='+raw};
}
async function correction(user:{id:string},entryId=entries[0]!,publicationId=publication,field='defense'){
 const h=createHash('sha256').update(randomUUID()).digest('hex');
 const row=await db.query('INSERT INTO catalog_corrections(owner_id,entry_id,publication_id,field,proposed_value,reason,evidence_url,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',[user.id,entryId,publicationId,field,'建议值','玩家说明',evidence,h]);
 const id=(row.rows[0] as {id:string}).id;await db.query('INSERT INTO catalog_correction_cases(correction_id) VALUES($1)',[id]);return id;
}
const list=(who:Admin,state='SUBMITTED',cursor?:string)=>backend.inject({method:'GET',url:'/api/admin/v1/catalog-corrections?'+new URLSearchParams({state,...cursor?{cursor}:{}}),headers:{cookie:who.cookie,'x-expected-admin':who.login}});
const read=(who:Admin,id:string,expected=who.login)=>backend.inject({method:'GET',url:'/api/admin/v1/catalog-corrections/'+id,headers:{cookie:who.cookie,'x-expected-admin':expected}});
const decide=(who:Admin,id:string,payload:Record<string,unknown>,extra:Record<string,string>={})=>backend.inject({method:'POST',url:'/api/admin/v1/catalog-corrections/'+id+'/decide',headers:{origin:adminSettings.origin,'x-csrf-token':csrf,cookie:who.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':who.login,...extra},payload});
const decision=(state='NEEDS_INFO',expectedVersion=1,result='请补充来源',publicationId:string|null=null,duplicateId:string|null=null)=>({expectedVersion,state,result,publicationId,duplicateId});
const own=(who:{id:string;cookie:string},id:string)=>publicApp.inject({method:'GET',url:'/api/v1/me/catalog-corrections/'+id,headers:{cookie:who.cookie,'x-expected-account':who.id}});
const followup=(who:{id:string;cookie:string},id:string)=>publicApp.inject({method:'GET',url:'/api/v1/me/catalog-corrections/'+id+'/supplement',headers:{cookie:who.cookie,'x-expected-account':who.id}});
const supplementBody={expectedVersion:2,explanation:'补充的隔离依据',evidenceUrl:'https://example.test/evidence'};
const supplement=(who:{id:string;cookie:string},id:string,payload:Record<string,unknown>=supplementBody,extra:Record<string,string>={})=>{const token=auth.configuration().csrfToken;return publicApp.inject({method:'POST',url:'/api/v1/me/catalog-corrections/'+id+'/supplement',headers:{origin:authSettings.origins[0],'x-csrf-token':token,cookie:who.cookie+'; lumi_csrf='+token,'x-expected-account':who.id,...extra},payload});};

beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});auth=new EmailAuthService(db,{async send(){throw Error('real mail forbidden');}},authSettings);
 const adminAuth=new AdminAuthService(db,adminSettings),catalog=new AdminCatalogService(adminAuth,adminSettings.signingKey,adminSettings.namespace);
 const corrections=new AdminCatalogCorrectionService(adminAuth,adminSettings.signingKey,adminSettings.namespace);
 backend=await createApiApplication(AdminModule.configure(adminAuth,undefined,undefined,undefined,undefined,undefined,undefined,undefined,catalog,undefined,corrections),undefined,'api/admin/v1');
 publicApp=await createApiApplication(CatalogCorrectionModule.configure(new CatalogCorrectionService(db,auth,authSettings.sourceKey,authSettings.namespace)));
 csrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
 const initial=JSON.parse(await readFile(new URL('../../../apps/client/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;initial.entries=initial.entries.slice(0,2);initial.assets={};await importWikiCatalog(db,initial);
 entries=[];for(const item of initial.entries)entries.push((await readCatalogEntry(db,String(item.id)))!.entryId);
 editor=await admin('decision-editor');reviewer=await admin('decision-reviewer');operator=await admin('decision-operator','OPERATOR');
 publication=await makePublication(entries[0]!,1,null,0);otherPublication=await makePublication(entries[1]!,1,null,0);
},120000);
afterAll(async()=>{await backend?.close();await publicApp?.close();await auth?.onModuleDestroy();});

describe('catalog correction decisions',()=>{
 it('requires the right role, active identity, expected admin and CSRF; forbids own decisions',async()=>{
  const user=await owner(),id=await correction(user),self=await admin('decision-self','DATA_EDITOR',user.id);
  expect((await backend.inject({method:'GET',url:'/api/admin/v1/catalog-corrections?state=SUBMITTED'})).statusCode).toBe(401);
  expect((await list(operator)).statusCode).toBe(403);
  expect((await read(editor,id,reviewer.login)).statusCode).toBe(412);
  expect((await read(self,id)).json().data.canDecide).toBe(false);
  expect((await decide(self,id,decision())).statusCode).toBe(403);
  expect((await decide(editor,id,decision(),{origin:'https://evil.example'})).statusCode).toBe(403);
  expect((await decide(editor,id,decision(),{'x-csrf-token':'invalid'})).statusCode).toBe(403);
  expect((await read(editor,id)).json().data.receipt).not.toHaveProperty('ownerId');
 });
 it('commits decision, audit and public receipt atomically; replays exactly and rejects stale conflicts',async()=>{
  const user=await owner(),id=await correction(user),body=decision();
  const response=await decide(editor,id,body);expect(response.statusCode,response.body).toBe(200);
  const item=response.json().data;expect(item.receipt).toMatchObject({id,state:'NEEDS_INFO',result:body.result,version:2});expect(item.decisions).toHaveLength(1);expect(item.decisions[0]).toMatchObject({...body,decidedBy:editor.login});
  expect((await own(user,id)).json().data).toMatchObject({state:'NEEDS_INFO',result:body.result,version:2});
  expect((await decide(editor,id,body)).statusCode).toBe(200);
  expect((await decide(editor,id,{...body,result:'不同内容'})).statusCode).toBe(409);
  expect((await decide(reviewer,id,body)).statusCode).toBe(409);
  const reject=decision('DECLINED',2,'核实后暂不采纳');expect((await decide(reviewer,id,reject)).statusCode).toBe(200);
  expect((await own(user,id)).json().data).toMatchObject({state:'DECLINED',result:reject.result,version:3});
  expect((await decide(editor,id,decision('DECLINED',2,'不同说明'))).statusCode).toBe(409);
  expect((await db.query("SELECT id FROM admin_audit_events WHERE action='CATALOG_CORRECTION_DECIDED' AND reason LIKE $1",['%'+id+'%'])).rows).toHaveLength(2);
  await expect(db.query('UPDATE catalog_correction_decisions SET public_result=$1 WHERE correction_id=$2',['篡改',id])).rejects.toThrow();
  await expect(db.query('DELETE FROM catalog_correction_decisions WHERE correction_id=$1',[id])).rejects.toThrow();
  await expect(db.query("UPDATE catalog_correction_cases SET public_result='篡改',version=version+1 WHERE correction_id=$1",[id])).rejects.toThrow();
 });
 it('requires a later current published revision changing the affected field before acceptance',async()=>{
  const user=await owner(),id=await correction(user);
  for(const candidate of [publication,otherPublication,randomUUID()])expect((await decide(editor,id,decision('ACCEPTED',1,'已修订',candidate))).statusCode).toBe(409);
  const unchanged=await makePublication(entries[0]!,2,publication,0);expect((await decide(editor,id,decision('ACCEPTED',1,'已修订',unchanged))).statusCode).toBe(409);
  const changed=await makePublication(entries[0]!,3,unchanged,1);
  expect((await decide(editor,id,decision('ACCEPTED',1,'已修订',unchanged))).statusCode).toBe(409);
  const result=await decide(editor,id,decision('ACCEPTED',1,'已修订',changed));expect(result.statusCode,result.body).toBe(200);
  expect((await own(user,id)).json().data).toMatchObject({state:'ACCEPTED',result:'已修订'});publication=changed;
 });
 it('requires a different same-entry same-field nonduplicate reference',async()=>{
  const user=await owner(),id=await correction(user),other=await correction(user),wrongField=await correction(user,entries[0]!,publication,'attack'),wrongEntry=await correction(user,entries[1]!,otherPublication);
  for(const target of [id,wrongField,wrongEntry,randomUUID()])expect((await decide(editor,id,decision('DUPLICATE',1,'重复建议',null,target))).statusCode).toBe(409);
  const result=await decide(editor,id,decision('DUPLICATE',1,'重复建议',null,other));expect(result.statusCode,result.body).toBe(200);
  const another=await correction(user);expect((await decide(editor,another,decision('DUPLICATE',1,'重复建议',null,id))).statusCode).toBe(409);
  expect((await decide(editor,other,decision('DUPLICATE',1,'重复建议',null,another))).statusCode).toBe(409);
 });
 it('rolls back decision and owner-visible state if audit insertion fails',async()=>{
  const user=await owner(),id=await correction(user),body=decision();
  await db.query("CREATE FUNCTION qa_decision_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='CATALOG_CORRECTION_DECIDED' THEN RAISE EXCEPTION 'qa_failure'; END IF; RETURN NEW; END; $$",[]);
  await db.query('CREATE TRIGGER qa_decision_audit_fail BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION qa_decision_audit_fail()',[]);
  try{
   expect((await decide(editor,id,body)).statusCode).toBe(500);
   expect((await db.query('SELECT id FROM catalog_correction_decisions WHERE correction_id=$1',[id])).rows).toHaveLength(0);
   expect((await own(user,id)).json().data).toMatchObject({state:'SUBMITTED',result:null,version:1});
  }finally{await db.query('DROP TRIGGER qa_decision_audit_fail ON admin_audit_events',[]);await db.query('DROP FUNCTION qa_decision_audit_fail()',[]);}
  expect((await decide(editor,id,body)).statusCode).toBe(200);
 });
 it('serializes competing decisions so exactly one transition and audit is committed',async()=>{
  const user=await owner(),id=await correction(user);
  const responses=await Promise.all([decide(editor,id,decision('DECLINED',1,'甲处理')),decide(reviewer,id,decision('DECLINED',1,'乙处理'))]);
  expect(responses.map(response=>response.statusCode).sort()).toEqual([200,409]);
  expect((await db.query('SELECT id FROM catalog_correction_decisions WHERE correction_id=$1',[id])).rows).toHaveLength(1);
  expect((await db.query("SELECT id FROM admin_audit_events WHERE action='CATALOG_CORRECTION_DECIDED' AND reason LIKE $1",['%'+id+'%'])).rows).toHaveLength(1);
 });
 it('paginates only the selected state and ties cursors to administrator and state',async()=>{
  const user=await owner();for(let i=0;i<21;i++)await correction(user,entries[1]!,otherPublication);
  const first=await list(editor);expect(first.statusCode,first.body).toBe(200);const page=first.json().data;expect(page.items).toHaveLength(20);expect(page.hasMore).toBe(true);
  const next=await list(editor,'SUBMITTED',page.nextCursor);expect(next.statusCode,next.body).toBe(200);expect(next.json().data.items.length).toBeGreaterThan(0);
  expect((await list(reviewer,'SUBMITTED',page.nextCursor)).statusCode).toBe(400);expect((await list(editor,'DECLINED',page.nextCursor)).statusCode).toBe(400);
  expect((await list(editor,'SUBMITTED',page.nextCursor.slice(0,-1)+(page.nextCursor.endsWith('a')?'b':'a'))).statusCode).toBe(400);
 });
 it('allows only the owner to supply one immutable supplement while needing information',async()=>{
  const user=await owner(),other=await owner(),id=await correction(user);
  expect((await followup(user,id)).json().data).toMatchObject({receipt:{id,state:'SUBMITTED',version:1},supplement:null});
  expect((await supplement(user,id)).statusCode).toBe(409);
  expect((await decide(editor,id,decision())).statusCode).toBe(200);
  expect((await followup(other,id)).statusCode).toBe(404);
  expect((await supplement(other,id)).statusCode).toBe(404);
  expect((await supplement(user,id,supplementBody,{'x-expected-account':other.id})).statusCode).toBe(412);
  expect((await supplement(user,id,supplementBody,{'x-csrf-token':'bad'})).statusCode).toBe(403);
  expect((await supplement(user,id,{...supplementBody,explanation:' '})).statusCode).toBe(400);
  expect((await supplement(user,id,{...supplementBody,evidenceUrl:'http://example.test'})).statusCode).toBe(400);
  expect((await supplement(user,id,{...supplementBody,ownerId:other.id})).statusCode).toBe(400);
  const submitted=await supplement(user,id);expect(submitted.statusCode,submitted.body).toBe(200);const payload=submitted.json().data;
  expect(payload.receipt).toMatchObject({id,state:'NEEDS_INFO',version:3,result:'请补充来源',proposedValue:'建议值'});
  expect(payload.supplement).toMatchObject({...supplementBody,correctionId:id});expect(payload.supplement).not.toHaveProperty('ownerId');
  expect((await followup(user,id)).json().data).toEqual(payload);
  expect((await supplement(user,id)).json().data).toEqual(payload);
  expect((await supplement(user,id,{...supplementBody,explanation:'不同依据'})).statusCode).toBe(409);
  await expect(db.query('UPDATE catalog_correction_supplements SET explanation=$1 WHERE correction_id=$2',['篡改',id])).rejects.toThrow();
  await expect(db.query('DELETE FROM catalog_correction_supplements WHERE correction_id=$1',[id])).rejects.toThrow();
  const administrative=(await read(editor,id)).json().data;expect(administrative.supplement).toMatchObject(supplementBody);
  expect((await decide(editor,id,decision('DECLINED',2,'旧版本'))).statusCode).toBe(409);
  const final=await decide(editor,id,decision('DECLINED',3,'已核对补充'));expect(final.statusCode,final.body).toBe(200);
  expect((await followup(user,id)).json().data).toMatchObject({receipt:{version:4,state:'DECLINED',result:'已核对补充'},supplement:supplementBody});
  expect((await supplement(user,id)).statusCode).toBe(200);
  expect((await supplement(user,id,{...supplementBody,explanation:'终态改写'})).statusCode).toBe(409);
  expect((await own(user,id)).json().data).not.toHaveProperty('supplement');
 });
 it('serializes a supplement against an administrator final decision',async()=>{
  const user=await owner(),id=await correction(user);expect((await decide(editor,id,decision())).statusCode).toBe(200);
  const [a,b]=await Promise.all([supplement(user,id),decide(reviewer,id,decision('DECLINED',2,'终态处理'))]);
  expect([a.statusCode,b.statusCode].sort()).toEqual([200,409]);
  const row=(await db.query('SELECT state,version FROM catalog_correction_cases WHERE correction_id=$1',[id])).rows[0] as {state:string;version:number};
  const supplements=(await db.query('SELECT id FROM catalog_correction_supplements WHERE correction_id=$1',[id])).rows;
  if(a.statusCode===200){expect(row).toMatchObject({state:'NEEDS_INFO',version:3});expect(supplements).toHaveLength(1);expect((await decide(reviewer,id,decision('DECLINED',2,'终态处理'))).statusCode).toBe(409);}
  else{expect(row).toMatchObject({state:'DECLINED',version:3});expect(supplements).toHaveLength(0);}
 });
 it('deduplicates simultaneous identical supplements and rejects stale sessions',async()=>{
  const user=await owner(),id=await correction(user);expect((await decide(editor,id,decision())).statusCode).toBe(200);
  const results=await Promise.all([supplement(user,id),supplement(user,id)]);expect(results.map(r=>r.statusCode)).toEqual([200,200]);
  expect(results[0].json().data.supplement.id).toBe(results[1].json().data.supplement.id);
  expect((await db.query('SELECT id FROM catalog_correction_supplements WHERE correction_id=$1',[id])).rows).toHaveLength(1);
  await db.query('UPDATE sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',[user.id]);
  expect((await followup(user,id)).statusCode).toBe(401);expect((await supplement(user,id)).statusCode).toBe(401);
 });
 it('rolls back the supplement if the state transition fails',async()=>{
  const user=await owner(),id=await correction(user);expect((await decide(editor,id,decision())).statusCode).toBe(200);
  await db.query("CREATE FUNCTION qa_supplement_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.version=3 AND NEW.state='NEEDS_INFO' THEN RAISE EXCEPTION 'qa_failure'; END IF; RETURN NEW; END; $$",[]);
  await db.query('CREATE TRIGGER qa_supplement_fail BEFORE UPDATE ON catalog_correction_cases FOR EACH ROW EXECUTE FUNCTION qa_supplement_fail()',[]);
  try{expect((await supplement(user,id)).statusCode).toBe(500);expect((await db.query('SELECT id FROM catalog_correction_supplements WHERE correction_id=$1',[id])).rows).toHaveLength(0);expect((await own(user,id)).json().data).toMatchObject({state:'NEEDS_INFO',version:2});}
  finally{await db.query('DROP TRIGGER qa_supplement_fail ON catalog_correction_cases',[]);await db.query('DROP FUNCTION qa_supplement_fail()',[]);}
  expect((await supplement(user,id)).statusCode).toBe(200);
 });
});
