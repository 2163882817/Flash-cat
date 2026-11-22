import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession,followUser,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {QuestionService} from '../src/questions/question.service.js';
import {PostDraftService} from '../src/drafts/post-draft.service.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {FollowService} from '../src/relationships/follow.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminPostReviewService} from '../src/admin/admin-post-review.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';
const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]}),password='IsolatedReview#2026pass';
let db:AuthDatabase,app:Awaited<ReturnType<typeof createApiApplication>>,backend:typeof app,csrf:string,adminCsrf:string,operator:Reviewer,author:Actor,boardA:string,boardB:string,tagA:string,tagB:string;
async function account(){const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'营地冒险家']);const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});return {id,cookie:'lumi_session='+credential.reveal()};}
type Actor=Awaited<ReturnType<typeof account>>;
async function reviewer(){const u=await account(),login='taxonomy-op';await recordRoleGrant(db,{userId:u.id,grantedById:u.id,roleCode:'OPERATOR',scope:'GLOBAL',grantReason:'隔离测试'});const provisioned=await provisionAdmin(db,{userId:u.id,loginName:login,password,reason:'隔离测试'});const res=await backend.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:'lumi_admin_csrf='+adminCsrf},payload:{loginName:login,password}});expect(res.statusCode).toBe(200);const h=res.headers['set-cookie'],cookies=Array.isArray(h)?h:[String(h)];return {id:provisioned.id,login,cookie:cookies.find(x=>x.startsWith('lumi_admin_session='))!.split(';')[0]};}
type Reviewer=Awaited<ReturnType<typeof reviewer>>;
const headers=(a:Actor,key=randomUUID())=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:a.cookie+'; lumi_csrf='+csrf,'idempotency-key':key,'x-expected-account':a.id});
const post=(a:Actor,payload:Record<string,unknown>,key=randomUUID())=>app.inject({method:'POST',url:'/api/v1/posts',headers:headers(a,key),payload});
const original={type:'QUESTION',title:'隔离分类测试',body:'这是足够长度的隔离分类测试正文。',version:'测试版本'};
async function approve(id:string,revision=1){const row=((await db.query('SELECT id FROM post_review_cases WHERE post_id=$1 AND revision_no=$2',[id,revision])).rows[0] as {id:string});return backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${row.id}/approve`,headers:{origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:operator.cookie+'; lumi_admin_csrf='+adminCsrf,'x-expected-admin':operator.login},payload:{expectedVersion:1,reason:'隔离审核'}});}
const publicRead=(id:string)=>app.inject({method:'GET',url:'/api/v1/posts/'+id});
const publicList=(query:URLSearchParams)=>app.inject({method:'GET',url:'/api/v1/posts?'+query});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});const auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings),publicPosts=new PublicQuestionService(db,settings.sourceKey,settings.namespace);
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,undefined,new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,publicPosts,undefined,new PostDraftService(db,auth,settings.sourceKey,settings.namespace),new FollowService(db,auth,publicPosts)));
 backend=await createApiApplication(AdminModule.configure(new AdminAuthService(db,adminSettings),undefined,new AdminPostReviewService(db,new AdminAuthService(db,adminSettings))),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
 operator=await reviewer();author=await account();
 const boards=await db.query("SELECT id,slug FROM boards WHERE slug IN ('guide','question')",[]),tags=await db.query("SELECT id,slug FROM post_taxonomy_tags WHERE slug IN ('beginner','exploration')",[]);
 const mapping=(rows:unknown[],slug:string)=>(rows as {id:string;slug:string}[]).find(row=>row.slug===slug)!.id;
 boardA=mapping(boards.rows,'guide');boardB=mapping(boards.rows,'question');tagA=mapping(tags.rows,'beginner');tagB=mapping(tags.rows,'exploration');
},30000);
afterAll(async()=>{await backend?.close();await app?.close();});

describe('板块标签与真实公开修订',()=>{
 it('公开字典只展示受控字典、已停用仍可读，不暴露历史非目录板块',async()=>{
  const legacy=randomUUID();await db.query('INSERT INTO boards(id,slug,name) VALUES($1,$2,$3)',[legacy,'legacy-fixture','旧测试板块']);
  const response=await app.inject({method:'GET',url:'/api/v1/post-taxonomy'});expect(response.statusCode).toBe(200);const data=response.json().data;
  expect(data.boards).toEqual(expect.arrayContaining([expect.objectContaining({id:boardA,enabled:true}),expect.objectContaining({id:boardB,enabled:true})]));
  expect(data.tags).toEqual(expect.arrayContaining([expect.objectContaining({id:tagA,enabled:true}),expect.objectContaining({id:tagB,enabled:true})]));
  expect(response.body).not.toContain(legacy);
  await db.query('UPDATE post_taxonomy_tags SET enabled=false WHERE id=$1',[tagB]);
  try{expect((await app.inject({method:'GET',url:'/api/v1/post-taxonomy'})).json().data.tags).toEqual(expect.arrayContaining([expect.objectContaining({id:tagB,enabled:false})]));}
  finally{await db.query('UPDATE post_taxonomy_tags SET enabled=true WHERE id=$1',[tagB]);}
 });
 it('新分类先审，待审时旧分类筛选和公开快照保留，批准后整体切换',async()=>{
  const created=await post(author,{...original,boardId:boardA,tagIds:[tagA]});expect(created.statusCode).toBe(201);const id=created.json().data.id;expect((await approve(id)).statusCode).toBe(200);
  expect((await publicRead(id)).json().data).toMatchObject({boardId:boardA,tagIds:[tagA],taxonomy:{board:{id:boardA},tags:[{id:tagA}]}});
  const edit=await app.inject({method:'POST',url:'/api/v1/me/posts/'+id+'/revisions',headers:{...headers(author),'if-match':'"1"'},payload:{...original,boardId:boardB,tagIds:[tagB]}});expect(edit.statusCode).toBe(201);
  expect((await publicRead(id)).json().data).toMatchObject({boardId:boardA,tagIds:[tagA]});
  expect((await publicList(new URLSearchParams({board:boardA,tag:tagA}))).json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id})]));
  expect((await publicList(new URLSearchParams({board:boardB,tag:tagB}))).body).not.toContain(id);
  expect((await approve(id,2)).statusCode).toBe(200);expect((await publicRead(id)).json().data).toMatchObject({boardId:boardB,tagIds:[tagB]});
  expect((await publicList(new URLSearchParams({board:boardA,tag:tagA}))).body).not.toContain(id);
  expect((await publicList(new URLSearchParams({board:boardB,tag:tagB}))).json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id})]));
 });
 it('标签顺序对幂等重放无影响；停用后历史可读、旧键可重放、新写和修订不可使用',async()=>{
  const key=randomUUID(),content={...original,boardId:boardA,tagIds:[tagB,tagA]},first=await post(author,content,key);expect(first.statusCode).toBe(201);const id=first.json().data.id;
  expect((await post(author,{...content,tagIds:[tagA,tagB]},key)).json().data.id).toBe(id);expect((await approve(id)).statusCode).toBe(200);
  await db.query('UPDATE post_taxonomy_tags SET enabled=false WHERE id=$1',[tagB]);
  try{
   expect((await post(author,content,key)).json().data.id).toBe(id);expect((await publicRead(id)).json().data).toMatchObject({boardId:boardA,tagIds:expect.arrayContaining([tagA,tagB])});
   expect((await post(author,content)).statusCode).toBe(422);
   expect((await app.inject({method:'POST',url:'/api/v1/me/posts/'+id+'/revisions',headers:{...headers(author),'if-match':'"1"'},payload:content})).statusCode).toBe(422);
  }finally{await db.query('UPDATE post_taxonomy_tags SET enabled=true WHERE id=$1',[tagB]);}
 });
 it('新建及修订云草稿保留分类，跨账号不可读',async()=>{
  const other=await account(),draftId=randomUUID(),submissionKey=randomUUID(),payload={kind:'CREATE',type:'QUESTION',title:'',body:'未完成草稿',version:'',boardId:boardA,tagIds:[tagA,tagB],submissionKey};
  const save=await app.inject({method:'PUT',url:'/api/v1/me/drafts/'+draftId,headers:{...headers(author),'if-none-match':'*'},payload:{operationId:randomUUID(),payload}});expect(save.statusCode).toBe(200);
  const read=await app.inject({method:'GET',url:'/api/v1/me/drafts/'+draftId,headers:{cookie:author.cookie,'x-expected-account':author.id}});expect(read.json().data.payload).toMatchObject({boardId:boardA,tagIds:expect.arrayContaining([tagA,tagB])});
  expect((await app.inject({method:'GET',url:'/api/v1/me/drafts/'+draftId,headers:{cookie:other.cookie,'x-expected-account':other.id}})).statusCode).toBe(404);
  const created=await post(author,{...original,boardId:boardA,tagIds:[tagA]});expect(created.statusCode).toBe(201);const id=created.json().data.id;expect((await approve(id)).statusCode).toBe(200);
  const revisionId=randomUUID(),revisionPayload={...payload,kind:'REVISION',postId:id,baseRevision:1};
  const r=await app.inject({method:'PUT',url:'/api/v1/me/drafts/'+revisionId,headers:{...headers(author),'if-none-match':'*'},payload:{operationId:randomUUID(),payload:revisionPayload}});expect(r.statusCode).toBe(200);expect(r.json().data.payload).toMatchObject({kind:'REVISION',boardId:boardA,tagIds:expect.arrayContaining([tagA,tagB])});
 });
 it('未知分类不会落库，已提交的历史修订不能追加或修改标签关系',async()=>{
  const unknownBoard=await post(author,{...original,boardId:randomUUID()}),unknownTag=await post(author,{...original,tagIds:[randomUUID()]});
  expect(unknownBoard.statusCode).toBe(422);expect(unknownTag.statusCode).toBe(422);
  const created=await post(author,{...original,boardId:boardA,tagIds:[tagA]});expect(created.statusCode).toBe(201);const id=created.json().data.id;
  await expect(db.transaction(tx=>tx.query('INSERT INTO post_revision_tags(post_id,revision_no,tag_id) VALUES($1,1,$2)',[id,tagB]))).rejects.toThrow();
  await expect(db.query('DELETE FROM post_revision_tags WHERE post_id=$1 AND revision_no=1',[id])).rejects.toThrow();
  expect((await db.query('SELECT tag_id FROM post_revision_tags WHERE post_id=$1 AND revision_no=1',[id])).rows).toEqual([{tag_id:tagA}]);
 });
 it('最新、推荐、关注流按板块和标签AND组合筛选，跨筛选游标签名无效',async()=>{
  const viewer=await account();await followUser(db,{actorId:viewer.id,targetId:author.id});
  for(let i=0;i<21;i++){const response=await post(author,{...original,title:'分页分类 '+i,boardId:boardA,tagIds:[tagA]});expect(response.statusCode).toBe(201);expect((await approve(response.json().data.id)).statusCode).toBe(200);}
  for(const sort of ['latest','recommended','following']){
   const qs=new URLSearchParams({sort,board:boardA,tag:tagA});
   const get=(query:URLSearchParams)=>sort==='following'?app.inject({method:'GET',url:'/api/v1/me/feed?'+query,headers:{cookie:viewer.cookie,'x-expected-account':viewer.id}}):publicList(query);
   const first=await get(qs);expect(first.statusCode).toBe(200);const page=first.json().data;expect(page.items).toHaveLength(20);expect(page.nextCursor).toBeTruthy();
   for(const item of page.items)expect(item).toMatchObject({boardId:boardA,tagIds:expect.arrayContaining([tagA])});
   const second=new URLSearchParams(qs);second.set('cursor',page.nextCursor);expect((await get(second)).statusCode).toBe(200);
   second.set('tag',tagB);expect((await get(second)).statusCode).toBe(400);
   second.set('tag',tagA);second.set('board',boardB);expect((await get(second)).statusCode).toBe(400);
  }
 },60000);
});
