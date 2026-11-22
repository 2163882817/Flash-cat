import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {createSearchFixture} from './fixtures/public-search.js';

let fixture:Awaited<ReturnType<typeof createSearchFixture>>;
type Projection={kind:string;id:string;generation:number;document:null|Record<string,unknown>};
let readProjection:(db:typeof fixture.db,kind:string,id:string)=>Promise<Projection|null>;
let rebuild:(db:typeof fixture.db)=>Promise<{queued:number}>;

beforeAll(async()=>{
 const modulePath='../../worker/src/search-projection.mjs';
 const projection=await import(modulePath);readProjection=projection.readSearchProjection;rebuild=projection.requestSearchRebuild;
 fixture=await createSearchFixture();
},120000);
afterAll(async()=>{await fixture?.close();});
async function state(kind:string,id:string){const result=await fixture.db.query('SELECT generation,applied_generation,priority FROM search_index_objects WHERE kind=$1 AND target_id=$2',[kind,id]);return result.rows[0] as {generation:number;applied_generation:number;priority:number};}

describe('search index migration and current public projection',()=>{
 it('enqueues identities without copying an unpublished draft into the index projection',async()=>{
  const id=await fixture.post('隔离私人草稿',undefined,false),row=await state('posts',id),projection=await readProjection(fixture.db,'posts',id);
  expect(row.generation).toBeGreaterThan(0);expect(row.applied_generation).toBe(0);expect(projection?.document).toBeNull();
  expect(JSON.stringify(row)).not.toContain('隔离私人草稿');
  const catalog=await readProjection(fixture.db,'catalog',fixture.catalogIds[1]!);expect(catalog?.document).toBeNull();
 });
 it('projects only the current published post and increments its generation on hide',async()=>{
  const id=await fixture.post('隔离公开内容');const before=await readProjection(fixture.db,'posts',id);
  expect(before?.document).toMatchObject({id,title:'隔离公开内容',revision:1,generation:before?.generation,documentId:`posts_${id}_${before?.generation}`});
  await fixture.db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[id]);
  const after=await readProjection(fixture.db,'posts',id);expect(after!.generation).toBeGreaterThan(before!.generation);expect(after?.document).toBeNull();expect((await state('posts',id)).priority).toBe(100);
 });
 it('rolls queue changes back with the associated business transaction',async()=>{
  const id=await fixture.post('隔离事务帖子'),before=await readProjection(fixture.db,'posts',id);
  await expect(fixture.db.transaction(async tx=>{await tx.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[id]);throw Error('rollback');})).rejects.toThrow('rollback');
  const after=await readProjection(fixture.db,'posts',id);expect(after).toEqual(before);
 });
 it('allows unbound image upload, processing and deletion without creating a null-target search job',async()=>{
  const owner=await fixture.user(),id=randomUUID();
  const before=await fixture.db.query('SELECT count(*)::int AS count FROM search_index_objects',[]);
  await fixture.db.query("INSERT INTO question_images(id,owner_id,purpose,declared_type,declared_bytes,token_hash) VALUES($1,$2,'POST_IMAGE','image/png',1,$3)",[id,owner,'a'.repeat(64)]);
  await fixture.db.query("UPDATE question_images SET status='PROCESSING',source_bytes=decode('00','hex') WHERE id=$1",[id]);
  await fixture.db.query("UPDATE question_images SET status='FAILED' WHERE id=$1",[id]);
  await fixture.db.query('DELETE FROM question_images WHERE id=$1',[id]);
  const after=await fixture.db.query('SELECT count(*)::int AS count FROM search_index_objects',[]);expect(after.rows).toEqual(before.rows);
  expect((await fixture.db.query('SELECT target_id FROM search_index_objects WHERE target_id IS NULL',[])).rows).toEqual([]);
 });
 it('enqueues the affected post when a processed upload is bound to it',async()=>{
  const owner=await fixture.user(),post=await fixture.post('等待图片的草稿',owner,false),image=randomUUID(),before=await state('posts',post);
  await fixture.db.query("INSERT INTO question_images(id,owner_id,purpose,declared_type,declared_bytes,token_hash) VALUES($1,$2,'POST_IMAGE','image/png',1,$3)",[image,owner,'b'.repeat(64)]);
  await fixture.db.query("UPDATE question_images SET status='PROCESSING',source_bytes=decode('00','hex'),display_bytes=decode('01','hex'),thumbnail_bytes=decode('02','hex'),width=1,height=1,actual_type='image/png',post_id=$2 WHERE id=$1",[image,post]);
  expect((await state('posts',post)).generation).toBeGreaterThan(before.generation);expect((await readProjection(fixture.db,'posts',post))?.document).toBeNull();
 });
 it('enqueues all affected author posts and stops projecting them when the author becomes inactive',async()=>{
  const owner=await fixture.user(),a=await fixture.post('隔离作者甲',owner),b=await fixture.post('隔离作者乙',owner),other=await fixture.post('隔离其他作者');
  const before=await Promise.all([a,b,other].map(id=>state('posts',id)));
  await fixture.db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[owner]);
  const after=await Promise.all([a,b,other].map(id=>state('posts',id)));
  expect(after[0]!.generation).toBeGreaterThan(before[0]!.generation);expect(after[1]!.generation).toBeGreaterThan(before[1]!.generation);expect(after[2]!.generation).toBe(before[2]!.generation);
  expect((await readProjection(fixture.db,'posts',a))?.document).toBeNull();expect((await readProjection(fixture.db,'posts',b))?.document).toBeNull();
 });
 it('updates the current catalog publication while retaining stable entry identity',async()=>{
  const id=fixture.catalogIds[0]!,first=await fixture.publishCatalog(id),before=await readProjection(fixture.db,'catalog',id);
  expect(before?.document).toMatchObject({id,revision:first,title:'隔离资料1'});
  const second=await fixture.publishCatalog(id,2,first),updated=await readProjection(fixture.db,'catalog',id);
  expect(updated!.generation).toBeGreaterThan(before!.generation);expect(updated?.document).toMatchObject({id,revision:second,title:'隔离资料2'});
  expect(JSON.stringify(updated?.document)).not.toContain('隔离资料1');
 });
 it('enqueues a valid newly registered alias without publishing its unpublished entry',async()=>{
  const id=randomUUID();await fixture.db.query("INSERT INTO catalog_entries(id,provider,source_page_id) VALUES($1,'BWIKI',652)",[id]);
  const before=await state('catalog',id);await fixture.db.query("INSERT INTO catalog_aliases(alias,entry_id) VALUES('fire',$1)",[id]);
  const after=await state('catalog',id);expect(after.generation).toBeGreaterThan(before.generation);expect((await readProjection(fixture.db,'catalog',id))?.document).toBeNull();
 });
 it('rebuild increments all current identities and retained tombstones without storing content in the queue',async()=>{
  const id=randomUUID();await fixture.db.query("INSERT INTO search_index_objects(kind,target_id) VALUES('posts',$1)",[id]);
  const before=await state('posts',id),result=await rebuild(fixture.db),after=await state('posts',id);
  expect(result.queued).toBeGreaterThan(1);expect(after.generation).toBe(before.generation+1);expect(after.priority).toBe(100);
  expect((await readProjection(fixture.db,'posts',id))?.document).toBeNull();
  const cols=await fixture.db.query("SELECT column_name FROM information_schema.columns WHERE table_name='search_index_objects'",[]);
  expect((cols.rows as {column_name:string}[]).map(row=>row.column_name)).not.toContain('body');
 });
});
