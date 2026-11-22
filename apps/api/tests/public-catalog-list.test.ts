import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {importWikiCatalog,readCatalogEntry,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase} from '../src/identity/auth-types.js';
import {provisionAdmin} from '../src/admin/admin-service.js';
import {PublicCatalogModule,PublicCatalogService} from '../src/catalog/public-catalog.js';
import {createApiApplication} from '../src/application.js';

type Snapshot={schemaVersion:number;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:Record<string,unknown>[];assets:Record<string,unknown>};
let db:AuthDatabase,app:Awaited<ReturnType<typeof createApiApplication>>,entries:string[],fixture:Snapshot,editor:string,reviewer:string;
const hash='a'.repeat(64),origin='https://wiki.biligame.com/lumi/fire';
const fields=(n:number)=>({name:n===0?'测试 100%_伙伴':`已发布伙伴 ${n}`,attributes:[n%2?'水':'火'],stage:n%3+1,category:null,acquisition:n===0?'限时 100% 获得':'普通获得',stats:{attack:null,defense:0,health:2,work:null},gameVersion:n%2?'1.0':'2.0'});
async function actor(login:string){const userId=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[userId]);await recordRoleGrant(db,{userId,grantedById:userId,roleCode:'DATA_EDITOR',scope:'GLOBAL',boardId:null,grantReason:'隔离测试'});return (await provisionAdmin(db,{userId,loginName:login,password:'IsolatedCatalog#2026',reason:'隔离测试'})).id;}
async function submit(index:number,version=1,base=1,payload:object=fields(index)){
 const result=await db.query('INSERT INTO catalog_edit_submissions(entry_id,version,base_revision_no,admin_id,payload,reason,evidence_url,idempotency_key,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',[entries[index],version,base,editor,JSON.stringify(payload),'隔离提交',origin,randomUUID(),hash]);return (result.rows[0] as {id:string}).id;
}
async function approve(submission:string){const result=await db.query("INSERT INTO catalog_edit_reviews(submission_id,reviewer_admin_id,action,reason,request_hash) VALUES($1,$2,'approve','隔离复核',$3) RETURNING id",[submission,reviewer,hash]);return (result.rows[0] as {id:string}).id;}
async function publish(index:number,submission:string,review:string,previous:string|null=null){const result=await db.query("INSERT INTO catalog_publications(entry_id,submission_id,review_id,previous_publication_id,admin_id,reason,request_hash) VALUES($1,$2,$3,$4,$5,'隔离发布',$6) RETURNING id",[entries[index],submission,review,previous,editor,hash]);return (result.rows[0] as {id:string}).id;}
const get=(path='')=>app.inject({method:'GET',url:'/api/v1/catalog'+path});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});app=await createApiApplication(PublicCatalogModule.configure(new PublicCatalogService(db,randomBytes(32),'isolation')));
 fixture=JSON.parse(await readFile(new URL('../../../apps/mobile/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;
 const initial=structuredClone(fixture),fire=initial.entries.find(e=>e.id==='fire')!,leaf=initial.entries.find(e=>e.id==='leaf')!;
 initial.entries=[fire,leaf,...initial.entries.filter(e=>e.id!=='fire'&&e.id!=='leaf').slice(0,24)];initial.assets={};fixture=initial;
 await importWikiCatalog(db,initial);entries=[];for(const item of initial.entries)entries.push((await readCatalogEntry(db,String(item.id)))!.entryId);
 editor=await actor('catalog-list-editor');reviewer=await actor('catalog-list-reviewer');
 for(let i=0;i<22;i++){const id=await submit(i),review=await approve(id);await publish(i,id,review);}
 await submit(22,1,1,{...fields(22),name:'未复核秘密',attributes:['神'],gameVersion:'DRAFT'});
 const approved=await submit(23,1,1,{...fields(23),name:'未发布秘密',attributes:['神'],gameVersion:'PENDING'});await approve(approved);
},120000);
afterAll(async()=>{await app?.close();await db?.close();});

describe('public published catalog list and detail',()=>{
 it('returns only published entries, stable bounded pages and published facets',async()=>{
  const first=await get();expect(first.statusCode,first.body).toBe(200);const data=first.json().data;
  expect(data.items).toHaveLength(20);expect(data.hasMore).toBe(true);expect(data.nextCursor).toBeTruthy();
  expect(data.items.map((x:{id:string})=>x.id)).toEqual([...data.items.map((x:{id:string})=>x.id)].sort());
  expect(data.facets).toEqual({attributes:['水','火'],stages:[1,2,3],gameVersions:['1.0','2.0']});
  const second=await get('?cursor='+encodeURIComponent(data.nextCursor));expect(second.statusCode,second.body).toBe(200);const rest=second.json().data;
  expect(rest.items).toHaveLength(2);expect(rest.hasMore).toBe(false);expect(rest.nextCursor).toBeNull();
  const ids=[...data.items,...rest.items].map((x:{id:string})=>x.id);expect(new Set(ids).size).toBe(22);expect(ids).not.toContain(entries[22]);expect(ids).not.toContain(entries[23]);
  for(const row of [...data.items,...rest.items]){expect(Object.keys(row).sort()).toEqual(['id','publicationId','version','baseRevisionNo','fields','sourceUrl','evidenceUrl','sourceCheckedAt','publishedAt'].sort());expect(row.fields.stats).toEqual({attack:null,defense:0,health:2,work:null});expect(row.sourceCheckedAt).toBe(fixture.checkedAt);}
  expect((await get('/'+entries[22])).statusCode).toBe(404);expect((await get('/'+entries[23])).statusCode).toBe(404);
 });
 it('rejects changed, forged or malformed cursors and duplicate or unknown parameters',async()=>{
  const first=(await get()).json().data,cursor=first.nextCursor as string;
  for(const query of ['?cursor='+encodeURIComponent(cursor)+'&stage=1','?cursor='+encodeURIComponent(cursor.slice(0,-1)+(cursor.endsWith('a')?'b':'a')),'?cursor=bad','?stage=1&stage=2','?stage=4','?q=a&unknown=1','?q='+encodeURIComponent('x'.repeat(81))])expect((await get(query)).statusCode,query).toBe(400);
 });
 it('searches literals and aliases and filters only published fields',async()=>{
  const literal=await get('?q='+encodeURIComponent('%_'));expect(literal.statusCode,literal.body).toBe(200);expect(literal.json().data.items.map((x:{id:string})=>x.id)).toEqual([entries[0]]);
  const wildcard=await get('?q='+encodeURIComponent('NOTFOUND%'));expect(wildcard.json().data.items).toEqual([]);
  const alias=String(fixture.entries[0]!.id),byAlias=await get('?q='+encodeURIComponent(alias)),detail=await get('/'+alias);expect(byAlias.statusCode,byAlias.body).toBe(200);expect(byAlias.json().data.items[0].id).toBe(entries[0]);expect(detail.json().data).toEqual((await get('/'+entries[0])).json().data);
  const selection=await get('?attribute='+encodeURIComponent('水')+'&stage=2&gameVersion=1.0');expect(selection.statusCode,selection.body).toBe(200);for(const row of selection.json().data.items){expect(row.fields.attributes).toContain('水');expect(row.fields.stage).toBe(2);expect(row.fields.gameVersion).toBe('1.0');}
  expect((await get('?q='+encodeURIComponent('未发布秘密'))).json().data.items).toEqual([]);expect((await get('?attribute='+encodeURIComponent('神'))).json().data.items).toEqual([]);
 });
 it('preserves published source and data across drafts/source updates, then switches list and detail together',async()=>{
  const before=(await get('/'+entries[0])).json().data;
  const draft=await submit(0,2,1,{...fields(0),name:'第二版伙伴'});expect((await get('/'+entries[0])).json().data).toEqual(before);
  const review=await approve(draft);await publish(0,draft,review,before.publicationId);
  const after=(await get('/'+entries[0])).json().data;expect(after.version).toBe(2);expect(after.fields.name).toBe('第二版伙伴');
  const listed=(await get('?q='+encodeURIComponent('第二版伙伴'))).json().data.items;expect(listed).toEqual([after]);
  const next=structuredClone(fixture),item=next.entries[0]!;item.revision=Number(item.revision)+1;item.name=String(item.name)+' changed';next.entries=[item];next.catalogRevision++;next.checkedAt=new Date(Date.parse(fixture.checkedAt)+120000).toISOString();await importWikiCatalog(db,next);
  expect((await get('/'+entries[0])).json().data).toEqual(after);expect(after.sourceCheckedAt).toBe(fixture.checkedAt);
 });
});
