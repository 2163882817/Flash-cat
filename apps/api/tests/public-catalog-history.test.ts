import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {importWikiCatalog,readCatalogEntry,recordRoleGrant} from '@lumi/database';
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
const password='IsolatedCatalog#2026',source='https://wiki.biligame.com/lumi/fire',key=randomBytes(32),hash='a'.repeat(64);
let db:AuthDatabase,admin:Awaited<ReturnType<typeof createApiApplication>>,app:typeof admin,otherNamespace:typeof admin,csrf:string,fixture:Snapshot,entries:string[],editors:Actor[],reviewer:Actor;
const publications:string[]=[],submissions:string[]=[],reviews:string[]=[];
type Actor={userId:string;adminId:string;login:string;cookie:string};
async function actor(login:string):Promise<Actor>{
 const userId=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[userId]);await recordRoleGrant(db,{userId,grantedById:userId,roleCode:'DATA_EDITOR',scope:'GLOBAL',boardId:null,grantReason:'隔离测试'});
 const account=await provisionAdmin(db,{userId,loginName:login,password,reason:'隔离测试'});
 const response=await admin.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:'lumi_admin_csrf='+csrf},payload:{loginName:login,password}});expect(response.statusCode,response.body).toBe(200);
 const header=response.headers['set-cookie'],cookies=Array.isArray(header)?header:[String(header)];return {userId,adminId:account.id,login,cookie:cookies.find(c=>c.startsWith('lumi_admin_session='))!.split(';')[0]!};
}
function post(who:Actor,path:string,body:Record<string,unknown>,extra:Record<string,string>={}){return admin.inject({method:'POST',url:'/api/admin/v1/'+path,headers:{origin:settings.origin,'x-csrf-token':csrf,cookie:who.cookie+'; lumi_admin_csrf='+csrf,'x-expected-admin':who.login,...extra},payload:body});}
const fields=(version:number)=>({name:'隔离历史 '+version,attributes:['火'],stage:1,category:null,acquisition:null,stats:{attack:version===1?null:version,defense:0,health:2,work:null},gameVersion:null});
async function submit(who:Actor,index:number,expectedVersion:number,base=1){const version=expectedVersion+1,response=await post(who,`catalog/${entries[index]}/edits`,{expectedVersion,baseRevisionNo:base,fields:fields(version),reason:'隔离修改',evidenceUrl:source},{'idempotency-key':randomUUID()});expect(response.statusCode,response.body).toBe(200);return response.json().data.id as string;}
async function approve(submission:string,version:number,base=1){const response=await post(reviewer,`catalog-edit-reviews/${submission}/decide`,{expectedVersion:version,baseRevisionNo:base,action:'approve',reason:'隔离独立复核'});expect(response.statusCode,response.body).toBe(200);return response.json().data.submission.review.id as string;}
async function publish(who:Actor,submission:string,version:number,previous:string|null,base=1){const response=await post(who,`catalog-edit-publications/${submission}/publish`,{expectedVersion:version,baseRevisionNo:base,expectedPublicationId:previous,reason:'隔离发布'});expect(response.statusCode,response.body).toBe(200);return response.json().data.publication.id as string;}
const get=(path:string,instance=app)=>instance.inject({method:'GET',url:'/api/v1/catalog/'+path});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});const auth=new AdminAuthService(db,settings),catalog=new AdminCatalogService(auth,settings.signingKey,settings.namespace);
 admin=await createApiApplication(AdminModule.configure(auth,undefined,undefined,undefined,undefined,undefined,undefined,undefined,catalog,new AdminCatalogReviewService(auth,settings.signingKey,settings.namespace)),undefined,'api/admin/v1');
 app=await createApiApplication(PublicCatalogModule.configure(new PublicCatalogService(db,key,'history-test')));otherNamespace=await createApiApplication(PublicCatalogModule.configure(new PublicCatalogService(db,key,'other-namespace')));
 csrf=(await admin.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
 fixture=JSON.parse(await readFile(new URL('../../../apps/client/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;
 const initial=structuredClone(fixture);initial.entries=[initial.entries.find(e=>e.id==='fire')!,initial.entries.find(e=>e.id==='leaf')!,initial.entries.find(e=>e.id==='capy')!];initial.assets={};fixture=initial;await importWikiCatalog(db,initial);
 entries=[];for(const item of initial.entries)entries.push((await readCatalogEntry(db,String(item.id)))!.entryId);
 editors=[];for(let i=0;i<3;i++)editors.push(await actor('history-editor-'+i));reviewer=await actor('history-independent');
 let previous:string|null=null;
 for(let version=1;version<=23;version++){
  const editor=editors[(version-1)%editors.length]!,submission=await submit(editor,0,version-1);submissions.push(submission);
  if(version===2)continue; // An unapproved, superseded submission must never enter published history.
  const review=await approve(submission,version),publication=await publish(editor,submission,version,previous);reviews.push(review);publications.push(publication);previous=publication;
 }
},120000);
afterAll(async()=>{await otherNamespace?.close();await app?.close();await admin?.close();await db?.close();});

describe('public catalog publication history',()=>{
 it('returns only the current publication chain, ordered and bounded, including alias resolution',async()=>{
  const first=await get('fire/revisions');expect(first.statusCode,first.body).toBe(200);const page=first.json().data;
  expect(Object.keys(page).sort()).toEqual(['entryId','currentPublicationId','items','hasMore','nextCursor'].sort());expect(page.entryId).toBe(entries[0]);expect(page.currentPublicationId).toBe(publications.at(-1));expect(page.items).toHaveLength(20);expect(page.hasMore).toBe(true);
  expect(page.items.map((row:{version:number})=>row.version)).toEqual(Array.from({length:20},(_,i)=>23-i));
  const second=await get(`${entries[0]}/revisions?cursor=${encodeURIComponent(page.nextCursor)}`);expect(second.statusCode,second.body).toBe(200);const rest=second.json().data;
  expect(rest.items.map((row:{version:number})=>row.version)).toEqual([3,1]);expect(rest.hasMore).toBe(false);expect(rest.nextCursor).toBeNull();
  const combined=[...page.items,...rest.items];expect(combined.map((row:{publicationId:string})=>row.publicationId)).not.toContain(submissions[1]);
  for(const row of combined){expect(Object.keys(row).sort()).toEqual(['id','publicationId','version','baseRevisionNo','fields','sourceUrl','evidenceUrl','sourceCheckedAt','publishedAt'].sort());expect(row.id).toBe(entries[0]);expect(row.sourceCheckedAt).toBe(fixture.checkedAt);expect(row.fields.stats.defense).toBe(0);}
  expect(rest.items[1].fields.stats.attack).toBeNull();expect((await get(`${entries[1]}/revisions`)).statusCode).toBe(404);
 });
 it('returns only named published revisions without exposing drafts, review IDs or other entries',async()=>{
  const current=(await get('fire')).json().data,old=await get(`fire/revisions/${publications[0]}`);expect(old.statusCode,old.body).toBe(200);const data=old.json().data;
  expect(Object.keys(data).sort()).toEqual(['entry','currentPublicationId'].sort());expect(data.entry.version).toBe(1);expect(data.entry.fields.stats.attack).toBeNull();expect(data.entry.fields.stats.defense).toBe(0);expect(data.currentPublicationId).toBe(current.publicationId);
  expect((await get(`fire/revisions/${submissions[1]}`)).statusCode).toBe(404);expect((await get(`fire/revisions/${reviews[0]}`)).statusCode).toBe(404);expect((await get(`${entries[1]}/revisions/${publications[0]}`)).statusCode).toBe(404);expect((await get('fire/revisions/not-a-uuid')).statusCode).toBe(404);
  expect((await admin.inject({method:'GET',url:`/api/admin/v1/catalog/${entries[0]}/revisions/${publications[0]}`})).statusCode).toBe(404);
  expect((await get('fire')).json().data).toEqual(current);
 });
 it('binds cursors to entry, head and namespace and rejects malformed requests',async()=>{
  const page=(await get('fire/revisions')).json().data,cursor=page.nextCursor as string;
  for(const path of [`fire/revisions?cursor=${encodeURIComponent(cursor.slice(0,-1)+(cursor.endsWith('a')?'b':'a'))}`,'fire/revisions?cursor=bad','fire/revisions?unknown=1','fire/revisions?cursor=a&cursor=b',`fire/revisions/${publications[0]}?unknown=1`])expect((await get(path)).statusCode,path).toBe(400);
  expect((await get('fire/revisions?cursor='+encodeURIComponent(cursor),otherNamespace)).statusCode).toBe(400);
  const other=await submit(editors[0]!,1,0);await approve(other,1);const otherPublication=await publish(editors[0]!,other,1,null);expect((await get(`${entries[1]}/revisions/${publications[0]}`)).statusCode).toBe(404);expect((await get(`fire/revisions/${otherPublication}`)).statusCode).toBe(404);
  expect((await get(`${entries[1]}/revisions?cursor=${encodeURIComponent(cursor)}`)).statusCode).toBe(400);
 });
 it('invalidates old page cursors when a new version is published and leaves old source immutable',async()=>{
  const previousPage=(await get('fire/revisions')).json().data,cursor=previousPage.nextCursor as string,previous=previousPage.currentPublicationId as string;
  const submission=await submit(editors[2]!,0,23);await approve(submission,24);const latest=await publish(editors[2]!,submission,24,previous);expect((await get('fire/revisions?cursor='+encodeURIComponent(cursor))).statusCode).toBe(400);
  const page=(await get('fire/revisions')).json().data;expect(page.currentPublicationId).toBe(latest);expect(page.items[0].version).toBe(24);
  const current=(await get('fire')).json().data,old=(await get(`fire/revisions/${publications[0]}`)).json().data.entry;
  const next=structuredClone(fixture),item=next.entries[0]!;item.revision=Number(item.revision)+1;item.name=String(item.name)+' changed';next.entries=[item];next.catalogRevision++;next.checkedAt=new Date(Date.parse(fixture.checkedAt)+120000).toISOString();await importWikiCatalog(db,next);
  expect((await get('fire')).json().data).toEqual(current);expect((await get(`fire/revisions/${publications[0]}`)).json().data.entry).toEqual(old);expect(old.sourceCheckedAt).toBe(fixture.checkedAt);
 });
 it('does not disclose a same-entry publication outside the current pointer chain',async()=>{
  // Isolated PGlite only: simulate a corrupted/unreachable row by disabling the pointer trigger,
  // while leaving all other production guards enabled, then restore the trigger immediately.
  const current=(await get('fire')).json().data,editor=editors[0]!,submission=await submit(editor,0,24,2),review=await approve(submission,25,2);let orphan='';
  await db.query('ALTER TABLE catalog_publications DISABLE TRIGGER catalog_publish_pointer',[]);
  try{const result=await db.query("INSERT INTO catalog_publications(entry_id,submission_id,review_id,previous_publication_id,admin_id,reason,request_hash) VALUES($1,$2,$3,$4,$5,'隔离孤立记录',$6) RETURNING id",[entries[0],submission,review,current.publicationId,editor.adminId,hash]);orphan=(result.rows[0] as {id:string}).id;}
  finally{await db.query('ALTER TABLE catalog_publications ENABLE TRIGGER catalog_publish_pointer',[]);}
  expect((await get(`fire/revisions/${orphan}`)).statusCode).toBe(404);const page=(await get('fire/revisions')).json().data;expect(page.currentPublicationId).toBe(current.publicationId);expect(page.items.some((x:{publicationId:string})=>x.publicationId===orphan)).toBe(false);
 });
});
