import {Module} from '@nestjs/common';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createStoredSession,importWikiCatalog,readCatalogEntry,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import {provisionAdmin} from '../src/admin/admin-service.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {CatalogCorrectionModule,CatalogCorrectionService} from '../src/catalog/catalog-corrections.js';
import {PublicCatalogModule,PublicCatalogService} from '../src/catalog/public-catalog.js';
import {createApiApplication} from '../src/application.js';

@Module({}) class TestRoot {}
type Snapshot={schemaVersion:number;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:Record<string,unknown>[];assets:Record<string,unknown>};
const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:settings.namespace,activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
const evidence='https://wiki.biligame.com/lumi/fire',hash='a'.repeat(64),fields={name:'隔离资料',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
let db:AuthDatabase,auth:EmailAuthService,app:Awaited<ReturnType<typeof createApiApplication>>,backend:typeof app,csrf:string,entries:string[],editor:string,reviewer:string,publication:string,otherPublication:string;
async function account(){const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'隔离玩家']);const credential=issuer.issue('WEB_SESSION'),raw=credential.reveal();await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});return {id,raw,cookie:'lumi_session='+raw};}
type Actor=Awaited<ReturnType<typeof account>>;
async function admin(login:string){const userId=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[userId]);await recordRoleGrant(db,{userId,grantedById:userId,roleCode:'DATA_EDITOR',scope:'GLOBAL',boardId:null,grantReason:'隔离'});return (await provisionAdmin(db,{userId,loginName:login,password:'IsolatedCatalog#2026',reason:'隔离'})).id;}
async function makePublication(entry:string,version=1,previous:string|null=null){
 const row=await db.query('INSERT INTO catalog_edit_submissions(entry_id,version,base_revision_no,admin_id,payload,reason,evidence_url,idempotency_key,request_hash) VALUES($1,$2,1,$3,$4,$5,$6,$7,$8) RETURNING id',[entry,version,editor,JSON.stringify({...fields,name:'隔离资料'+version}),'隔离编辑',evidence,randomUUID(),hash]);const submission=(row.rows[0] as {id:string}).id;
 const review=await db.query("INSERT INTO catalog_edit_reviews(submission_id,reviewer_admin_id,action,reason,request_hash) VALUES($1,$2,'approve','隔离复核',$3) RETURNING id",[submission,reviewer,hash]);
 const result=await db.query("INSERT INTO catalog_publications(entry_id,submission_id,review_id,previous_publication_id,admin_id,reason,request_hash) VALUES($1,$2,$3,$4,$5,'隔离发布',$6) RETURNING id",[entry,submission,(review.rows[0] as {id:string}).id,previous,editor,hash]);return (result.rows[0] as {id:string}).id;
}
const input=(entryId=entries[0]!,publicationId=publication,overrides:Record<string,unknown>={})=>({entryId,publicationId,field:'defense',proposedValue:'0',reason:'私密建议唯一标记',evidenceUrl:evidence,...overrides});
const headers=(who:Actor,key=randomUUID())=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:who.cookie+'; lumi_csrf='+csrf,'x-expected-account':who.id,'idempotency-key':key});
const post=(who:Actor,payload:Record<string,unknown>,key=randomUUID(),extra:Record<string,string>={})=>app.inject({method:'POST',url:'/api/v1/catalog-corrections',headers:{...headers(who,key),...extra},payload});
const list=(who:Actor,cursor?:string,extra:Record<string,string>={})=>app.inject({method:'GET',url:'/api/v1/me/catalog-corrections'+(cursor?'?cursor='+encodeURIComponent(cursor):''),headers:{cookie:who.cookie,'x-expected-account':who.id,...extra}});
const read=(who:Actor,id:string,extra:Record<string,string>={})=>app.inject({method:'GET',url:'/api/v1/me/catalog-corrections/'+id,headers:{cookie:who.cookie,'x-expected-account':who.id,...extra}});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});auth=new EmailAuthService(db,{async send(){throw Error('real mail forbidden');}},settings);csrf=auth.configuration().csrfToken;
 const correction=new CatalogCorrectionService(db,auth,settings.sourceKey,settings.namespace),catalog=new PublicCatalogService(db,settings.sourceKey,settings.namespace);
 app=await createApiApplication({module:TestRoot,imports:[CatalogCorrectionModule.configure(correction),PublicCatalogModule.configure(catalog)]});backend=await createApiApplication(AdminModule.configure(),undefined,'api/admin/v1');
 const initial=JSON.parse(await readFile(new URL('../../../apps/client/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;initial.entries=initial.entries.slice(0,3);initial.assets={};await importWikiCatalog(db,initial);
 entries=[];for(const item of initial.entries)entries.push((await readCatalogEntry(db,String(item.id)))!.entryId);
 editor=await admin('correction-editor');reviewer=await admin('correction-reviewer');publication=await makePublication(entries[0]!);otherPublication=await makePublication(entries[1]!);
},120000);
afterAll(async()=>{await backend?.close();await app?.close();await auth?.onModuleDestroy();});

describe('player catalog correction and own receipts',()=>{
 it('enforces session, expected account, CSRF and target boundaries before accepting input',async()=>{
  const owner=await account(),other=await account(),payload=input();
  expect((await app.inject({method:'POST',url:'/api/v1/catalog-corrections',headers:{origin:settings.origins[0],'x-csrf-token':csrf,cookie:'lumi_csrf='+csrf,'x-expected-account':owner.id,'idempotency-key':randomUUID()},payload})).statusCode).toBe(401);
  expect((await post(owner,payload,randomUUID(),{'x-expected-account':other.id})).statusCode).toBe(412);
  expect((await post(owner,payload,randomUUID(),{origin:'https://evil.example'})).statusCode).toBe(403);
  expect((await post(owner,payload,randomUUID(),{'x-csrf-token':'bad'})).statusCode).toBe(403);
  for(const bad of [{...payload,state:'ACCEPTED'},{...payload,ownerId:other.id},{...payload,field:'constructor'},{...payload,evidenceUrl:'http://example.test'},{...payload,evidenceUrl:'https://user:password@example.test/a'},{...payload,reason:' '},{...payload,proposedValue:'😀'.repeat(1001)}])expect((await post(owner,bad)).statusCode).toBe(400);
  expect((await post(owner,input(randomUUID(),publication))).statusCode).toBe(404);
  expect((await post(owner,input(entries[2]!,publication))).statusCode).toBe(404);
  expect((await post(owner,input(entries[0]!,otherPublication))).statusCode).toBe(409);
  await auth.logout(owner.raw);expect((await post(owner,payload)).statusCode).toBe(401);
  const restricted=await account();await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1",[restricted.id]);expect((await post(restricted,payload)).statusCode).toBe(401);
  expect((await backend.inject({method:'GET',url:'/api/admin/v1/catalog-corrections'})).statusCode).toBe(404);
 });
 it('keeps owner-scoped immutable receipts, key aliases, state changes and concurrent replay consistent',async()=>{
  const owner=await account(),other=await account(),key=randomUUID(),alias=randomUUID(),payload=input();
  const responses=await Promise.all([post(owner,payload,key),post(owner,payload,key)]);for(const res of responses)expect(res.statusCode,res.body).toBe(200);
  const receipt=responses[0]!.json().data;expect(responses[1]!.json().data).toEqual(receipt);expect(receipt).toMatchObject({...payload,state:'SUBMITTED',result:null,publishedVersion:1,version:1});
  expect(Object.keys(receipt).sort()).toEqual(['id','entryId','publicationId','field','proposedValue','reason','evidenceUrl','targetName','publishedVersion','state','result','version','createdAt','updatedAt'].sort());
  expect((await post(owner,payload,alias)).json().data.id).toBe(receipt.id);
  expect((await post(owner,{...payload,reason:'另一说明'},key)).statusCode).toBe(409);
  expect((await post(owner,{...payload,reason:'另一说明'},alias)).statusCode).toBe(409);
  expect((await list(owner)).json().data.items).toHaveLength(1);expect((await list(other)).json().data.items).toHaveLength(0);expect((await read(other,receipt.id)).statusCode).toBe(404);
  expect((await read(owner,receipt.id)).json().data).toEqual(receipt);expect((await read(owner,receipt.id,{'x-expected-account':other.id})).statusCode).toBe(412);
  await db.query("INSERT INTO catalog_correction_decisions(correction_id,admin_id,expected_version,state,public_result,request_hash) VALUES($1,$2,1,'NEEDS_INFO','请补充来源',$3)",[receipt.id,reviewer,hash]);
  expect((await read(owner,receipt.id)).json().data).toMatchObject({state:'NEEDS_INFO',result:'请补充来源',version:2});
  await expect(db.query('UPDATE catalog_corrections SET proposed_value=$2 WHERE id=$1',[receipt.id,'tampered'])).rejects.toThrow();
  await expect(db.query('DELETE FROM catalog_corrections WHERE id=$1',[receipt.id])).rejects.toThrow();
  await expect(db.query('DELETE FROM catalog_correction_keys WHERE owner_id=$1 AND key=$2',[owner.id,key])).rejects.toThrow();
  await expect(db.query("UPDATE catalog_correction_cases SET state='ACCEPTED' WHERE correction_id=$1",[receipt.id])).rejects.toThrow();
  const publicEntry=await app.inject({method:'GET',url:'/api/v1/catalog/'+entries[0]});expect(publicEntry.statusCode).toBe(200);expect(publicEntry.body).not.toContain('私密建议唯一标记');expect(publicEntry.body).not.toContain('请补充来源');
  const publicHistory=await app.inject({method:'GET',url:'/api/v1/catalog/'+entries[0]+'/revisions'});expect(publicHistory.statusCode).toBe(200);expect(publicHistory.body).not.toContain('私密建议唯一标记');
  const fresh=await account(),next=await makePublication(entries[0]!,2,publication);expect((await post(owner,payload,key)).json().data.id).toBe(receipt.id);
  expect((await post(fresh,{...payload,reason:'过期版本'})).statusCode).toBe(409);publication=next;
 });
 it('limits only new submissions while duplicate bodies remain retrievable',async()=>{
  const owner=await account(),first=input(entries[1]!,otherPublication),firstKey=randomUUID();expect((await post(owner,first,firstKey)).statusCode).toBe(200);
  for(let i=1;i<10;i++)expect((await post(owner,{...first,proposedValue:String(i)})).statusCode).toBe(200);
  expect((await post(owner,{...first,proposedValue:'10'})).statusCode).toBe(429);
  expect((await post(owner,first,firstKey)).statusCode).toBe(200);
  const alias=randomUUID();expect((await post(owner,first,alias)).statusCode).toBe(200);expect((await post(owner,{...first,reason:'different'},alias)).statusCode).toBe(409);
 });
 it('rolls back input and idempotency key if the case insert fails',async()=>{
  const owner=await account(),key=randomUUID();
  await db.query("CREATE FUNCTION qa_correction_case_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'qa_failure'; END; $$",[]);
  await db.query('CREATE TRIGGER qa_correction_case_fail BEFORE INSERT ON catalog_correction_cases FOR EACH ROW EXECUTE FUNCTION qa_correction_case_fail()',[]);
  try{expect((await post(owner,input(),key)).statusCode).toBe(500);expect((await list(owner)).json().data.items).toHaveLength(0);expect((await db.query('SELECT id FROM catalog_corrections WHERE owner_id=$1',[owner.id])).rows).toHaveLength(0);expect((await db.query('SELECT key FROM catalog_correction_keys WHERE owner_id=$1',[owner.id])).rows).toHaveLength(0);}finally{await db.query('DROP TRIGGER qa_correction_case_fail ON catalog_correction_cases',[]);await db.query('DROP FUNCTION qa_correction_case_fail()',[]);}
  expect((await post(owner,input(),key)).statusCode).toBe(200);
 });
 it('pages only the owner records and binds cursors to the account',async()=>{
  const owner=await account(),other=await account();
  for(let i=0;i<21;i++){const h=createHash('sha256').update(owner.id+':'+i).digest('hex'),row=await db.query("INSERT INTO catalog_corrections(owner_id,entry_id,publication_id,field,proposed_value,reason,evidence_url,request_hash,created_at) VALUES($1,$2,$3,'attack',$4,'旧建议',$5,$6,clock_timestamp()-interval '2 hours') RETURNING id",[owner.id,entries[1],otherPublication,String(i),evidence,h]);await db.query('INSERT INTO catalog_correction_cases(correction_id) VALUES($1)',[(row.rows[0] as {id:string}).id]);}
  const first=await list(owner);expect(first.statusCode,first.body).toBe(200);const page=first.json().data;expect(page.items).toHaveLength(20);expect(page.hasMore).toBe(true);const next=await list(owner,page.nextCursor);expect(next.statusCode,next.body).toBe(200);expect(next.json().data.items).toHaveLength(1);expect(next.json().data.hasMore).toBe(false);
  expect((await list(other,page.nextCursor)).statusCode).toBe(400);const fake=page.nextCursor.slice(0,-1)+(page.nextCursor.endsWith('a')?'b':'a');expect((await list(owner,fake)).statusCode).toBe(400);
  expect((await app.inject({method:'GET',url:'/api/v1/me/catalog-corrections?unknown=1',headers:{cookie:owner.cookie,'x-expected-account':owner.id}})).statusCode).toBe(400);
  expect((await app.inject({method:'GET',url:'/api/v1/me/catalog-corrections?cursor=a&cursor=b',headers:{cookie:owner.cookie,'x-expected-account':owner.id}})).statusCode).toBe(400);
 });
});
