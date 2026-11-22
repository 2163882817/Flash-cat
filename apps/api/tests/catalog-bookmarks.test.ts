import {Module} from '@nestjs/common';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createStoredSession,importWikiCatalog,readCatalogEntry,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import {provisionAdmin} from '../src/admin/admin-service.js';
import {CatalogBookmarkModule,CatalogBookmarkService} from '../src/catalog/catalog-bookmarks.js';
import {PublicCatalogModule,PublicCatalogService} from '../src/catalog/public-catalog.js';
import {createApiApplication} from '../src/application.js';

@Module({}) class TestRoot {}
type Snapshot={schemaVersion:number;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:Record<string,unknown>[];assets:Record<string,unknown>};
const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:settings.namespace,activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
const evidence='https://wiki.biligame.com/lumi/fire',hash='a'.repeat(64),fields={name:'隔离资料',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
let db:AuthDatabase,auth:EmailAuthService,app:Awaited<ReturnType<typeof createApiApplication>>,otherNamespace:typeof app,csrf:string,entries:string[],editor:string,reviewer:string,publications:string[];
async function account(){const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'隔离玩家']);const credential=issuer.issue('WEB_SESSION'),raw=credential.reveal();await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});return {id,cookie:'lumi_session='+raw};}
type Actor=Awaited<ReturnType<typeof account>>;
async function admin(login:string){const userId=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[userId]);await recordRoleGrant(db,{userId,grantedById:userId,roleCode:'DATA_EDITOR',scope:'GLOBAL',boardId:null,grantReason:'隔离'});return (await provisionAdmin(db,{userId,loginName:login,password:'IsolatedCatalog#2026',reason:'隔离'})).id;}
async function publish(entry:string,version=1,previous:string|null=null){
 const row=await db.query('INSERT INTO catalog_edit_submissions(entry_id,version,base_revision_no,admin_id,payload,reason,evidence_url,idempotency_key,request_hash) VALUES($1,$2,1,$3,$4,$5,$6,$7,$8) RETURNING id',[entry,version,editor,JSON.stringify({...fields,name:'隔离资料'+version}),'隔离编辑',evidence,randomUUID(),hash]);const submission=(row.rows[0] as {id:string}).id;
 const review=await db.query("INSERT INTO catalog_edit_reviews(submission_id,reviewer_admin_id,action,reason,request_hash) VALUES($1,$2,'approve','隔离复核',$3) RETURNING id",[submission,reviewer,hash]);
 const result=await db.query("INSERT INTO catalog_publications(entry_id,submission_id,review_id,previous_publication_id,admin_id,reason,request_hash) VALUES($1,$2,$3,$4,$5,'隔离发布',$6) RETURNING id",[entry,submission,(review.rows[0] as {id:string}).id,previous,editor,hash]);return (result.rows[0] as {id:string}).id;
}
const headers=(who:Actor,key=randomUUID())=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:who.cookie+'; lumi_csrf='+csrf,'x-expected-account':who.id,'idempotency-key':key});
const change=(who:Actor,id:string,saved:boolean,expectedVersion:number,key=randomUUID(),extra:Record<string,string>={})=>app.inject({method:'POST',url:'/api/v1/me/catalog/'+id+'/bookmark',headers:{...headers(who,key),...extra},payload:{saved,expectedVersion}});
const read=(who:Actor,id:string,extra:Record<string,string>={})=>app.inject({method:'GET',url:'/api/v1/me/catalog/'+id+'/bookmark',headers:{cookie:who.cookie,'x-expected-account':who.id,...extra}});
const list=(who:Actor,cursor?:string,extra:Record<string,string>={})=>app.inject({method:'GET',url:'/api/v1/me/catalog-bookmarks'+(cursor?'?cursor='+encodeURIComponent(cursor):''),headers:{cookie:who.cookie,'x-expected-account':who.id,...extra}});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});auth=new EmailAuthService(db,{async send(){throw Error('real mail forbidden');}},settings);csrf=auth.configuration().csrfToken;
 const service=new CatalogBookmarkService(db,auth,settings.sourceKey,settings.namespace);
 app=await createApiApplication({module:TestRoot,imports:[CatalogBookmarkModule.configure(service),PublicCatalogModule.configure(new PublicCatalogService(db,settings.sourceKey,settings.namespace))]});
 otherNamespace=await createApiApplication({module:TestRoot,imports:[CatalogBookmarkModule.configure(new CatalogBookmarkService(db,auth,settings.sourceKey,'different-test-namespace'))]});
 const initial=JSON.parse(await readFile(new URL('../../../apps/mobile/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;initial.entries=initial.entries.slice(0,25);initial.assets={};await importWikiCatalog(db,initial);
 entries=[];for(const item of initial.entries)entries.push((await readCatalogEntry(db,String(item.id)))!.entryId);
 editor=await admin('bookmark-editor');reviewer=await admin('bookmark-reviewer');publications=[];for(const id of entries.slice(0,24))publications.push(await publish(id));
},120000);
afterAll(async()=>{await otherNamespace?.close();await app?.close();await auth?.onModuleDestroy();});

describe('catalog bookmark and own private list',()=>{
 it('requires session, expected identity and CSRF; isolates other accounts',async()=>{
  const owner=await account(),other=await account(),id=entries[0]!;
  expect((await app.inject({method:'GET',url:'/api/v1/me/catalog-bookmarks',headers:{'x-expected-account':owner.id}})).statusCode).toBe(401);
  expect((await read(owner,id,{'x-expected-account':other.id})).statusCode).toBe(412);
  expect((await change(owner,id,true,0,randomUUID(),{origin:'https://evil.example'})).statusCode).toBe(403);
  expect((await change(owner,id,true,0)).json().data).toEqual({entryId:id,saved:true,version:1,available:true});
  expect((await read(other,id)).json().data).toEqual({entryId:id,saved:false,version:0,available:true});
  expect((await list(other)).json().data.items).toEqual([]);
  const own=(await list(owner)).json().data;expect(own.items).toHaveLength(1);expect(JSON.stringify(own)).not.toContain(owner.id);expect(JSON.stringify(own)).not.toContain('ownerId');
  expect((await app.inject({method:'GET',url:'/api/v1/catalog/'+id})).body).not.toContain(owner.id);
  expect((await app.inject({method:'GET',url:'/api/v1/me/catalog/'+id+'/bookmark?extra=1',headers:{cookie:owner.cookie,'x-expected-account':owner.id}})).statusCode).toBe(400);
  expect((await read(owner,'not-a-uuid')).statusCode).toBe(404);
 });
 it('serializes conflicting writes and preserves current state on exact-key replay',async()=>{
  const owner=await account(),id=entries[1]!,key=randomUUID(),secondKey=randomUUID();
  const [first,second]=await Promise.all([change(owner,id,true,0,key),change(owner,id,true,0,secondKey)]);
  expect([first.statusCode,second.statusCode].sort()).toEqual([200,409]);
  const initialKey=first.statusCode===200?key:secondKey;
  expect((await change(owner,id,true,0,initialKey)).json().data.version).toBe(1);expect((await change(owner,id,false,1,initialKey)).statusCode).toBe(409);
  expect((await change(owner,entries[2]!,true,0,initialKey)).statusCode).toBe(409);
  expect((await change(owner,id,true,1)).json().data.version).toBe(1);
  expect((await change(owner,id,false,1)).json().data).toEqual({entryId:id,saved:false,version:2,available:true});
  expect((await change(owner,id,true,0,initialKey)).json().data).toEqual({entryId:id,saved:false,version:2,available:true});
  expect((await change(owner,id,true,1)).statusCode).toBe(409);
  expect((await change(owner,id,true,2)).json().data.version).toBe(3);
  expect((await db.query('SELECT count(*)::int AS n FROM catalog_bookmarks WHERE owner_id=$1 AND entry_id=$2',[owner.id,id])).rows[0]).toMatchObject({n:1});
 });
 it('serializes two different owners on one entry without merging their private states',async()=>{
  const first=await account(),second=await account(),id=entries[5]!;
  const [a,b]=await Promise.all([change(first,id,true,0),change(second,id,true,0)]);expect([a.statusCode,b.statusCode]).toEqual([200,200]);
  expect((await change(first,id,false,1)).json().data.saved).toBe(false);
  expect((await read(second,id)).json().data).toEqual({entryId:id,saved:true,version:1,available:true});
  expect((await list(first)).json().data.items).toEqual([]);expect((await list(second)).json().data.items).toHaveLength(1);
 });
 it('bounds new keys and never removes an unexpired mapping; expired keys can be reused',async()=>{
  const owner=await account(),id=entries[2]!,key=randomUUID();expect((await change(owner,id,true,0,key)).statusCode).toBe(200);
  await expect(db.query('DELETE FROM catalog_bookmark_keys WHERE owner_id=$1 AND key=$2',[owner.id,key])).rejects.toThrow();
  await expect(db.query('UPDATE catalog_bookmark_keys SET request_hash=$3 WHERE owner_id=$1 AND key=$2',[owner.id,key,'b'.repeat(64)])).rejects.toThrow();
  const expired=randomUUID();await db.query("INSERT INTO catalog_bookmark_keys(owner_id,key,entry_id,request_hash,created_at,expires_at) VALUES($1,$2,$3,$4,clock_timestamp()-interval '26 hours',clock_timestamp()-interval '2 hours')",[owner.id,expired,id,'c'.repeat(64)]);
  expect((await change(owner,id,false,1,expired)).json().data.version).toBe(2);
  for(let i=0;i<58;i++)expect((await change(owner,id,false,2)).statusCode).toBe(200);
  expect((await change(owner,id,false,2)).statusCode).toBe(429);
  expect((await change(owner,id,true,0,key)).statusCode).toBe(200);
 },120000);
 it('paginates by latest save and binds cursors to owner and namespace',async()=>{
  const owner=await account(),other=await account();for(const id of entries.slice(0,23))expect((await change(owner,id,true,0)).statusCode).toBe(200);
  const first=(await list(owner)).json().data;expect(first.items).toHaveLength(20);expect(first.hasMore).toBe(true);expect(first.nextCursor).toBeTruthy();
  const second=(await list(owner,first.nextCursor)).json().data;expect(second.items).toHaveLength(3);expect(second.hasMore).toBe(false);
  expect(new Set([...first.items,...second.items].map((v:{entryId:string})=>v.entryId)).size).toBe(23);
  expect((await list(other,first.nextCursor)).statusCode).toBe(400);
  expect((await list(owner,first.nextCursor.slice(0,-1)+(first.nextCursor.endsWith('a')?'b':'a'))).statusCode).toBe(400);
  expect((await otherNamespace.inject({method:'GET',url:'/api/v1/me/catalog-bookmarks?cursor='+encodeURIComponent(first.nextCursor),headers:{cookie:owner.cookie,'x-expected-account':owner.id}})).statusCode).toBe(400);
  expect((await app.inject({method:'GET',url:'/api/v1/me/catalog-bookmarks?cursor=x&cursor=y',headers:{cookie:owner.cookie,'x-expected-account':owner.id}})).statusCode).toBe(400);
  const old=second.items[0];expect((await change(owner,old.entryId,false,old.version)).statusCode).toBe(200);expect((await change(owner,old.entryId,true,old.version+1)).statusCode).toBe(200);
  expect((await list(owner)).json().data.items[0].entryId).toBe(old.entryId);
 },120000);
 it('tracks the current publication and preserves zero while hiding unavailable snapshots',async()=>{
  const owner=await account(),id=entries[0]!;expect((await change(owner,id,true,0)).statusCode).toBe(200);
  const latest=await publish(id,2,publications[0]);const item=(await list(owner)).json().data.items[0];
  expect(item.entry.publicationId).toBe(latest);expect(item.entry.version).toBe(2);expect(item.entry.fields.stats.defense).toBe(0);
  await db.query('ALTER TABLE catalog_entries DISABLE TRIGGER catalog_pointer_guard',[]);
  try{
   await db.query('UPDATE catalog_entries SET published_publication_id=NULL WHERE id=$1',[id]);
   const unavailable=(await list(owner)).json().data.items[0];expect(unavailable.entry).toBeNull();expect(JSON.stringify(unavailable)).not.toContain('隔离资料');
   expect((await read(owner,id)).json().data).toEqual({entryId:id,saved:true,version:1,available:false});
   const other=await account();expect((await read(other,id)).statusCode).toBe(404);expect((await change(other,id,true,0)).statusCode).toBe(404);
   expect((await change(owner,id,false,1)).json().data).toEqual({entryId:id,saved:false,version:2,available:false});
   expect((await list(owner)).json().data.items).toEqual([]);
  }finally{await db.query('UPDATE catalog_entries SET published_publication_id=$2 WHERE id=$1',[id,latest]);await db.query('ALTER TABLE catalog_entries ENABLE TRIGGER catalog_pointer_guard',[]);}
 });
 it('rolls back a failed key insert and disallows direct bookmark deletion or invalid version changes',async()=>{
  const owner=await account(),id=entries[3]!;
  await db.query("CREATE FUNCTION test_catalog_bookmark_key_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'isolated failure'; END; $$",[]);
  await db.query('CREATE TRIGGER test_catalog_bookmark_key_failure BEFORE INSERT ON catalog_bookmark_keys FOR EACH ROW EXECUTE FUNCTION test_catalog_bookmark_key_failure()',[]);
  try{expect((await change(owner,id,true,0)).statusCode).toBe(500);expect((await read(owner,id)).json().data.version).toBe(0);}
  finally{await db.query('DROP TRIGGER test_catalog_bookmark_key_failure ON catalog_bookmark_keys',[]);await db.query('DROP FUNCTION test_catalog_bookmark_key_failure()',[]);}
  expect((await change(owner,id,true,0)).statusCode).toBe(200);
  await expect(db.query('DELETE FROM catalog_bookmarks WHERE owner_id=$1 AND entry_id=$2',[owner.id,id])).rejects.toThrow();
  await expect(db.query('UPDATE catalog_bookmarks SET saved=false,version=version+2 WHERE owner_id=$1 AND entry_id=$2',[owner.id,id])).rejects.toThrow();
  expect((await read(owner,id)).json().data).toEqual({entryId:id,saved:true,version:1,available:true});
 });
 it('revalidates the session inside the write transaction and after revocation',async()=>{
  const owner=await account(),id=entries[4]!;
  const fault:AuthDatabase={...db,transaction:run=>db.transaction(async tx=>{await tx.query('UPDATE sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',[owner.id]);return run(tx);})};
  await expect(new CatalogBookmarkService(fault,auth,settings.sourceKey,settings.namespace).change(owner.cookie,owner.id,id,{saved:true,expectedVersion:0},randomUUID())).rejects.toMatchObject({status:401});
  expect((await read(owner,id)).json().data.version).toBe(0);
  await db.query('UPDATE sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',[owner.id]);expect((await read(owner,id)).statusCode).toBe(401);expect((await list(owner)).statusCode).toBe(401);
 });
});
