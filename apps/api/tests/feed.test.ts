import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {recordRoleGrant} from '@lumi/database';
import {publishQuestion} from '../../worker/src/publication.mjs';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase} from '../src/identity/auth-types.js';
import {provisionAdmin} from '../src/admin/admin-service.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';

let db:AuthDatabase,app:Awaited<ReturnType<typeof createApiApplication>>,owner:string,adminId:string;
const version='列表测试版本',gameplay='列表测试玩法';
let publishedIds:string[]=[];

async function createPost(author:string,opts:{publish?:boolean;version?:string;gameplay?:string;title?:string}={}){
 const id=randomUUID(),body='内容流隔离测试正文，满足提问的长度限制。';
 await db.transaction(async tx=>{
  await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)',[id,author]);
  await tx.query('INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label,template_data) VALUES($1,$2,$3,$4,$5,$6)',
   [id,opts.title??'公开分享',body,JSON.stringify({type:'plain-text',text:body}),opts.version??version,JSON.stringify({gameplay:opts.gameplay??gameplay})]);
  if(opts.publish!==false){
   const c=await tx.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(c.rows[0] as {id:string}).id;
   await tx.query("UPDATE post_review_cases SET version=2,state='APPROVED',last_reason='测试',last_admin_id=$2 WHERE id=$1",[caseId,adminId]);
   await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,2,'approve','PENDING_REVIEW','APPROVED','测试',$2)",[caseId,adminId]);
   await publishQuestion(tx,id);
  }
 });
 return id;
}
async function get(query=''){return app.inject({method:'GET',url:'/api/v1/posts'+(query?'?'+query:'')});}
const params=(extra:Record<string,string>={})=>new URLSearchParams({type:'QUESTION',version,gameplay,...extra}).toString();

beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});
 owner=randomUUID();const moderator=randomUUID();
 for(const id of [owner,moderator]){await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'测试玩家']);}
 await recordRoleGrant(db,{userId:moderator,grantedById:moderator,roleCode:'OPERATOR',scope:'GLOBAL',grantReason:'测试授权'});
 adminId=(await provisionAdmin(db,{userId:moderator,loginName:'feed-reviewer',password:'IsolatedReview#2026pass',reason:'隔离测试'})).id;
 app=await createApiApplication(AppModule.configure({channel:'disabled'},undefined,undefined,undefined,undefined,undefined,new PublicQuestionService(db,randomBytes(32),'feed-test')));
 for(let i=0;i<24;i++)publishedIds.push(await createPost(owner));
 // Fixture timestamps intentionally exercise PostgreSQL microseconds and equal-time UUID ties.
 await db.query('ALTER TABLE post_publications DISABLE TRIGGER publication_immutable',[]);
 try{
  for(let i=0;i<publishedIds.length;i++)await db.query('UPDATE post_publications SET published_at=$2::timestamptz WHERE post_id=$1',[publishedIds[i],i<4?'2026-11-08T10:00:00.123457Z':'2026-11-08T10:00:00.123456Z']);
 }finally{await db.query('ALTER TABLE post_publications ENABLE TRIGGER publication_immutable',[]);}
},60000);
afterAll(async()=>{await app?.close();await db?.close();});

describe('真实首页公开内容流',()=>{
 it('按微秒发布时间和 UUID 降序跨页，游标签名绑定筛选',async()=>{
  const first=await get(params());expect(first.statusCode).toBe(200);const a=first.json().data;
  expect(a.items).toHaveLength(20);expect(a.hasMore).toBe(true);expect(a.nextCursor).toBeTruthy();
  const second=await get(params({cursor:a.nextCursor}));expect(second.statusCode).toBe(200);const b=second.json().data;
  expect(b.hasMore).toBe(false);expect(b.nextCursor).toBeNull();
  const actual=[...a.items,...b.items].map((x:{id:string})=>x.id);
  const expected=[...publishedIds.slice(0,4).sort().reverse(),...publishedIds.slice(4).sort().reverse()];
  expect(actual).toEqual(expected);expect(new Set(actual).size).toBe(24);
  const altered=a.nextCursor.slice(0,-1)+(a.nextCursor.endsWith('a')?'b':'a');
  expect((await get(params({cursor:altered}))).statusCode).toBe(400);
  expect((await get(params({cursor:a.nextCursor,version:'另一版本'}))).statusCode).toBe(400);
  expect((await get(params({cursor:a.nextCursor,gameplay:'另一玩法'}))).statusCode).toBe(400);
  expect((await get(params({cursor:a.nextCursor,type:'CHAT'}))).statusCode).toBe(400);
 },30000);
 it('筛选和摘要使用最新合规公开修订，不读取待审修订',async()=>{
  const id=await createPost(owner,{version:'公开旧版',gameplay:'公开旧玩法',title:'公开旧标题'});
  await db.transaction(async tx=>{
   const body='这是等待审核的新正文，不应公开展示。';
   await tx.query('INSERT INTO post_revisions(post_id,revision_no,title,plain_text,body_json,version_label,template_data) VALUES($1,2,$2,$3,$4,$5,$6)',[id,'待审新标题',body,JSON.stringify({type:'plain-text',text:body}),'待审新版',JSON.stringify({gameplay:'待审新玩法'})]);
   await tx.query('UPDATE posts SET revision=2 WHERE id=$1',[id]);
  });
  const old=await get(new URLSearchParams({version:'公开旧版',gameplay:'公开旧玩法'}).toString());expect(old.statusCode).toBe(200);
  expect(old.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id,title:'公开旧标题',version:'公开旧版',gameplay:'公开旧玩法'})]));
  expect(old.body).not.toContain('待审新标题');expect(old.body).not.toContain('待审新玩法');
  const pending=await get(new URLSearchParams({version:'待审新版',gameplay:'待审新玩法'}).toString());expect(pending.statusCode).toBe(200);expect(pending.body).not.toContain(id);
 });
 it('待审和已停用作者的内容不进入筛选结果',async()=>{
  const unavailableAuthor=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[unavailableAuthor]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[unavailableAuthor,'隔离玩家']);
  const hiddenByAuthor=await createPost(unavailableAuthor,{version:'仅隔离版本'}),pending=await createPost(owner,{publish:false,version:'仅隔离版本'});
  await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[unavailableAuthor]);
  const response=await get(new URLSearchParams({version:'仅隔离版本'}).toString());expect(response.statusCode).toBe(200);expect(response.body).not.toContain(hiddenByAuthor);expect(response.body).not.toContain(pending);
 });
 it('作者只展示公开资料昵称，未公开昵称与简介不会进入摘要',async()=>{
  const author=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[author]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[author,'营地冒险家']);
  const id=await createPost(author,{version:'作者资料隔离'});
  await db.query('UPDATE profiles SET nickname=$1,bio=$2 WHERE user_id=$3',['未审核昵称','私密个人简介',author]);
  const response=await get(new URLSearchParams({version:'作者资料隔离'}).toString());expect(response.statusCode).toBe(200);
  expect(response.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id,author:{userId:author,nickname:'营地冒险家'}})]));
  expect(response.body).not.toContain('未审核昵称');expect(response.body).not.toContain('私密个人简介');
 });
 it('拒绝重复、未知或非法筛选参数',async()=>{
  for(const query of ['type=QUESTION&type=GUIDE','sort=popular','type=UNKNOWN','version=%20','gameplay=%00','unknown=x','version='+encodeURIComponent('界'.repeat(61))])expect((await get(query)).statusCode).toBe(400);
 });
 it('标题查询把百分号、下划线和反斜线作为字面字符，排除待审及隐藏内容',async()=>{
  const percent=await createPost(owner,{title:'搜字面 100% 检索'}),underscore=await createPost(owner,{title:'搜字面 a_b 检索'}),slash=await createPost(owner,{title:'搜字面 a\\b 检索'});
  await createPost(owner,{title:'搜字面 100x 检索'});await createPost(owner,{title:'搜字面 axb 检索'});
  const pending=await createPost(owner,{title:'搜字面 100% 待审',publish:false});
  const hidden=await createPost(owner,{title:'搜字面 100% 已隐藏'});await db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[hidden]);
  for(const [q,expected] of [['100%',percent],['a_b',underscore],['a\\b',slash]]){
   const response=await get(new URLSearchParams({q}).toString());expect(response.statusCode).toBe(200);
   expect(response.json().data.items.map((item:{id:string})=>item.id)).toEqual([expected]);expect(response.body).not.toContain(pending);expect(response.body).not.toContain(hidden);
  }
 });
 it('标题查询仅查已发布修订，并且分页游标不能跨关键词复用',async()=>{
  const id=await createPost(owner,{title:'搜公开修订原名称'}),body='等待审核的新版内容不应出现在公开检索。';
  await db.transaction(async tx=>{
   await tx.query('INSERT INTO post_revisions(post_id,revision_no,title,plain_text,body_json,version_label,template_data) VALUES($1,2,$2,$3,$4,$5,$6)',[id,'搜待审修订新名称',body,JSON.stringify({type:'plain-text',text:body}),version,JSON.stringify({gameplay})]);
   await tx.query('UPDATE posts SET revision=2 WHERE id=$1',[id]);
  });
  expect((await get(new URLSearchParams({q:'搜待审修订新名称'}).toString())).json().data.items).toEqual([]);
  expect((await get(new URLSearchParams({q:'搜公开修订原名称'}).toString())).json().data.items.map((x:{id:string})=>x.id)).toEqual([id]);
  for(const sort of ['latest','recommended']){
   const first=(await get(params({sort,q:'公开分享'}))).json().data;expect(first.items).toHaveLength(20);expect(first.nextCursor).toBeTruthy();
   const second=await get(params({sort,q:'公开分享',cursor:first.nextCursor}));expect(second.statusCode).toBe(200);
   const ids=[...first.items,...second.json().data.items].map((x:{id:string})=>x.id);expect(new Set(ids).size).toBe(24);
   expect((await get(params({sort,q:'其他词',cursor:first.nextCursor}))).statusCode).toBe(400);
  }
 });
 it('关注流标题检索继续限制关注关系，推荐流保留未筛选的公开帖子',async()=>{
  const viewer=randomUUID(),other=randomUUID();for(const id of [viewer,other]){await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'测试玩家']);}
  await db.query('INSERT INTO follows(follower_id,followee_id) VALUES($1,$2)',[viewer,owner]);
  const visible=await createPost(owner,{title:'关注检索独有标题'}),unfollowed=await createPost(other,{title:'关注检索独有标题'});
  const service=new PublicQuestionService(db,randomBytes(32),'feed-follow-search');
  const result=await db.transaction(tx=>service.listFollowing(tx,viewer,{q:'关注检索独有标题'}));
  expect(result.items.map(item=>item.id)).toEqual([visible]);expect(result.items.some(item=>item.id===unfollowed)).toBe(false);
  const recommended=await get(new URLSearchParams({sort:'recommended',q:'关注检索独有标题'}).toString());expect(recommended.statusCode).toBe(200);expect(recommended.json().data.items.map((item:{id:string})=>item.id)).toEqual(expect.arrayContaining([visible,unfollowed]));
 });
});
