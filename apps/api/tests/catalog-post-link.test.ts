import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {publishQuestion} from '../../worker/src/publication.mjs';
import {QuestionService} from '../src/questions/question.service.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import type {EmailAuthService} from '../src/identity/email-auth.js';
import {createSearchFixture} from './fixtures/public-search.js';

let fixture:Awaited<ReturnType<typeof createSearchFixture>>,writer:QuestionService,reader:PublicQuestionService,owner:string,moderator:string;
let a:string,b:string,unpublished:string,postId:string,firstPublication:string;
const key=randomBytes(32),content={type:'QUESTION',title:'与资料名称无关的帖子',body:'这里是关联测试中足够长度的正文。',version:'测试版本'};
async function approve(id:string,revision:number){
 await fixture.db.transaction(async tx=>{
  const found=await tx.query('SELECT id,version FROM post_review_cases WHERE post_id=$1 AND revision_no=$2',[id,revision]);
  const row=found.rows[0] as {id:string;version:number};
  await tx.query("UPDATE post_review_cases SET version=$2,state='APPROVED',last_reason='隔离测试',last_admin_id=$3 WHERE id=$1",[row.id,row.version+1,moderator]);
  await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,$2,'approve','PENDING_REVIEW','APPROVED','隔离测试',$3)",[row.id,row.version+1,moderator]);
  await publishQuestion(tx,id);
 });
}
const list=(catalog:string,cursor?:string)=>reader.list({sort:'latest',catalog,...(cursor?{cursor}:{})});
const create=(catalogEntryId:string,keyId=randomUUID())=>writer.submit(undefined,{...content,catalogEntryId},keyId,owner);
beforeAll(async()=>{
 fixture=await createSearchFixture();owner=await fixture.user();
 const admin=await fixture.db.query("SELECT id FROM admin_accounts WHERE login_name='search-test-moderator'",[]);moderator=(admin.rows[0] as {id:string}).id;
 [a,b,unpublished]=fixture.catalogIds as [string,string,string];
 firstPublication=await fixture.publishCatalog(a);await fixture.publishCatalog(b);
 const auth={readCookie:()=>'',session:async()=>({id:owner})} as unknown as EmailAuthService;
 writer=new QuestionService(fixture.db,auth,key,'catalog-link');reader=new PublicQuestionService(fixture.db,key,'catalog-link');
},120000);
afterAll(async()=>{await fixture?.close();});
describe('资料ID与公开帖子关联',()=>{
 it('提交只接受当前已发布资料，重试一致且更改关联发生幂等冲突',async()=>{
  for(const target of [unpublished,randomUUID()])await expect(create(target)).rejects.toMatchObject({status:422});
  const idempotency=randomUUID(),first=await create(a,idempotency);postId=first.id;
  expect(first.catalogEntryId).toBe(a);expect((await create(a,idempotency)).id).toBe(postId);
  await expect(create(b,idempotency)).rejects.toMatchObject({status:409});
  expect((await list(a)).items).toEqual([]);await approve(postId,1);
  expect((await list(a)).items).toEqual([expect.objectContaining({id:postId,catalogEntryId:a})]);
  expect((await list(b)).items).toEqual([]);
 });
 it('改名后按稳定ID保留关联，标题提及不形成关联',async()=>{
  await fixture.publishCatalog(a,2,firstPublication,'新名字');
  const titleOnly=await fixture.post('新名字');
  const result=await list(a);expect(result.items.map(item=>item.id)).toContain(postId);expect(result.items.map(item=>item.id)).not.toContain(titleOnly);
 });
 it('待审和驳回修订不改变旧关联，批准新修订后原子切换',async()=>{
  const change={...content,catalogEntryId:b},idem=randomUUID();
  const revision=await writer.revise(undefined,postId,change,idem,'"1"',owner);expect(revision.catalogEntryId).toBe(b);
  await expect(writer.revise(undefined,postId,{...change,catalogEntryId:a},idem,'"1"',owner)).rejects.toMatchObject({status:409});
  expect((await list(a)).items.map(item=>item.id)).toContain(postId);expect((await list(b)).items.map(item=>item.id)).not.toContain(postId);
  const row=await fixture.db.query('SELECT id FROM post_review_cases WHERE post_id=$1 AND revision_no=2',[postId]);
  await fixture.db.transaction(async tx=>{
   const caseId=(row.rows[0] as {id:string}).id;
   await tx.query("UPDATE post_review_cases SET state='REJECTED',version=2,last_reason='隔离驳回',last_admin_id=$2 WHERE id=$1",[caseId,moderator]);
   await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,2,'reject','PENDING_REVIEW','REJECTED','隔离驳回',$2)",[caseId,moderator]);
  });
  expect((await list(a)).items.map(item=>item.id)).toContain(postId);expect((await list(b)).items.map(item=>item.id)).not.toContain(postId);
  await writer.revise(undefined,postId,{...change,title:'批准的新关联'},randomUUID(),'"2"',owner);await approve(postId,3);
  expect((await list(a)).items.map(item=>item.id)).not.toContain(postId);expect((await list(b)).items.map(item=>item.id)).toContain(postId);
 });
 it('隐藏和作者停用即时撤销关联，资料撤回后不暴露结果',async()=>{
  await fixture.db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[postId]);expect((await list(b)).items.map(item=>item.id)).not.toContain(postId);
  const actor=await fixture.user(),alternateAuth={readCookie:()=>'',session:async()=>({id:actor})} as unknown as EmailAuthService;
  const otherWriter=new QuestionService(fixture.db,alternateAuth,key,'catalog-link');
  const second=await otherWriter.submit(undefined,{...content,catalogEntryId:b},randomUUID(),actor);await approve(second.id,1);
  expect((await list(b)).items.map(item=>item.id)).toContain(second.id);
  await fixture.db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[actor]);expect((await list(b)).items.map(item=>item.id)).not.toContain(second.id);
  // The current product has no unpublish operation. Simulate loss of the public
  // pointer only in this in-memory database to verify the public-root boundary.
  await fixture.db.query('ALTER TABLE catalog_entries DISABLE TRIGGER catalog_pointer_guard',[]);
  try{await fixture.db.query('UPDATE catalog_entries SET published_publication_id=NULL WHERE id=$1',[b]);}
  finally{await fixture.db.query('ALTER TABLE catalog_entries ENABLE TRIGGER catalog_pointer_guard',[]);}
  await expect(list(b)).rejects.toMatchObject({status:404});
 });
 it('跨页无遗漏，游标不能跨资料使用',async()=>{
  const ids:string[]=[];
  for(let i=0;i<21;i++){const value=await create(a);ids.push(value.id);await approve(value.id,1);}
  const first=await list(a);expect(first.items).toHaveLength(20);expect(first.nextCursor).toBeTruthy();
  const second=await list(a,first.nextCursor!);expect(second.items).toHaveLength(1);
  expect(new Set([...first.items,...second.items].map(item=>item.id))).toEqual(new Set(ids));
  // Publish a second visible catalog again before testing the cursor signature.
  await fixture.publishCatalog(unpublished);await expect(list(unpublished,first.nextCursor!)).rejects.toMatchObject({status:400});
 });
});
