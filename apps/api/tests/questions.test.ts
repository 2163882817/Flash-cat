import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {QuestionService} from '../src/questions/question.service.js';
import {createApiApplication} from '../src/application.js';
import {AppModule} from '../src/app.module.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
const original={title:'怎么搭配阵容',body:'请问这个阵容应该如何搭配伙伴？',version:'版本未说明'};
let db:AuthDatabase,auth:EmailAuthService,app:Awaited<ReturnType<typeof createApiApplication>>,csrf:string;
beforeAll(async()=>{
  db=await createAuthDatabase({driver:'pglite',environment:'test'});
  auth=new EmailAuthService(db,{async send(){throw Error('unexpected mail');}},settings);
  app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,undefined,new QuestionService(db,auth,settings.sourceKey,settings.namespace)));
  csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;
},30000);
afterAll(async()=>{await app?.close();});
async function account(){
  const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'营地冒险家']);
  const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
  return {id,raw:credential.reveal(),cookie:`lumi_session=${credential.reveal()}`};
}
type Actor=Awaited<ReturnType<typeof account>>;
const headers=(a:Actor,key=randomUUID())=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:a.cookie+'; lumi_csrf='+csrf,'idempotency-key':key,'x-expected-account':a.id});
const create=(a:Actor,payload:unknown=original,key=randomUUID())=>app.inject({method:'POST',url:'/api/v1/questions',headers:headers(a,key),payload:payload as Record<string,unknown>});
const get=(a:Actor,id:string)=>app.inject({method:'GET',url:'/api/v1/me/questions/'+id,headers:{cookie:a.cookie}});
const list=(a:Actor,suffix='')=>app.inject({method:'GET',url:'/api/v1/me/questions'+suffix,headers:{cookie:a.cookie}});

describe('提问服务端待审',()=>{
  it('仅登录且具备有效Origin、CSRF、幂等键才能提交',async()=>{
    const a=await account(),h=headers(a);
    expect((await app.inject({method:'POST',url:'/api/v1/questions',payload:original})).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:'/api/v1/questions',headers:{...h,cookie:'lumi_csrf='+csrf},payload:original})).statusCode).toBe(401);
    expect((await app.inject({method:'POST',url:'/api/v1/questions',headers:{...h,origin:'https://evil.example'},payload:original})).statusCode).toBe(403);
    const {['idempotency-key']:unused,...withoutKey}=h;void unused;
    expect((await app.inject({method:'POST',url:'/api/v1/questions',headers:withoutKey,payload:original})).statusCode).toBe(400);
    const {['x-expected-account']:unusedOwner,...withoutOwner}=h;void unusedOwner;
    expect((await app.inject({method:'POST',url:'/api/v1/questions',headers:withoutOwner,payload:original})).statusCode).toBe(400);
  });
  it('A的表单如果在请求前切换为B的Cookie，拒绝归属变化且不写B账号',async()=>{
    const a=await account(),b=await account(),response=await app.inject({method:'POST',url:'/api/v1/questions',headers:{...headers(a),cookie:b.cookie+'; lumi_csrf='+csrf},payload:original});
    expect(response.statusCode).toBe(412);
    expect((await db.query('SELECT id FROM posts WHERE author_id=$1',[b.id])).rows).toHaveLength(0);
  });
  it('A的列表或详情请求排队期间携带B的Cookie时，412且不暴露B的内容',async()=>{
    const a=await account(),b=await account(),item=(await create(b,{...original,title:'乙账号私有标题'})).json().data;
    const requestHeaders={cookie:b.cookie,'x-expected-account':a.id};
    for(const url of ['/api/v1/me/questions','/api/v1/me/questions/'+item.id]){
      const response=await app.inject({method:'GET',url,headers:requestHeaders});
      expect(response.statusCode).toBe(412);expect(response.body).not.toContain(item.title);expect(response.body).not.toContain(item.body);
    }
    const own=await app.inject({method:'GET',url:'/api/v1/me/questions/'+item.id,headers:{cookie:b.cookie,'x-expected-account':b.id}});
    expect(own.statusCode).toBe(200);expect(own.json().data.id).toBe(item.id);
  });
  it('提交待审且作者只能从本人私有接口读取，游客及他人不可读取',async()=>{
    const a=await account(),b=await account(),response=await create(a);
    expect(response.statusCode).toBe(201);const item=response.json().data;
    expect(item).toMatchObject({...original,authorId:a.id,status:'PENDING_REVIEW',revision:1});
    expect((await get(a,item.id)).json().data).toMatchObject(item);
    expect((await get(b,item.id)).statusCode).toBe(404);
    expect((await app.inject({method:'GET',url:'/api/v1/me/questions/'+item.id})).statusCode).toBe(401);
    expect((await app.inject({method:'GET',url:'/api/v1/posts/'+item.id})).statusCode).toBe(404);
    expect((await list(b)).body).not.toContain(item.title);
  });
  it('同键同规范化内容复用ID，内容不同返回冲突',async()=>{
    const a=await account(),key=randomUUID(),first=await create(a,{title:'  怎么配队 ',body:'  第一行内容足够长\r\n第二行内容足够长 ',version:'版本未说明'},key);
    expect(first.statusCode).toBe(201);
    const replay=await create(a,{title:'怎么配队',body:'第一行内容足够长\n第二行内容足够长',version:'版本未说明'},key);
    expect(replay.statusCode).toBe(201);expect(replay.json().data.id).toBe(first.json().data.id);
    expect((await create(a,{...original,title:'其他标题'},key)).statusCode).toBe(409);
  });
  it('同一账号并发提交相同幂等键只产生一个帖子和一个修订',async()=>{
    const a=await account(),key=randomUUID(),responses=await Promise.all([create(a,original,key),create(a,original,key)]);
    expect(responses.map(response=>response.statusCode)).toEqual([201,201]);
    expect(responses[0].json().data.id).toBe(responses[1].json().data.id);
    const posts=await db.query('SELECT id FROM posts WHERE author_id=$1',[a.id]);expect(posts.rows).toHaveLength(1);
    const revisions=await db.query('SELECT id FROM post_revisions WHERE post_id=$1',[responses[0].json().data.id]);expect(revisions.rows).toHaveLength(1);
  });
  it('合法10000个emoji正文经HTTP完整保存，10001个被拒绝',async()=>{
    const a=await account(),body='😀'.repeat(10000),response=await create(a,{title:'字数边界',body,version:'版本未说明'});
    expect(response.statusCode).toBe(201);expect(response.json().data.body).toBe(body);
    expect((await create(a,{title:'字数边界',body:body+'😀',version:'版本未说明'})).statusCode).toBe(400);
  });
  it('脚本样式文本按纯文本保存，不生成HTML结构',async()=>{
    const a=await account(),body='<script>alert(1)</script>只是文本',response=await create(a,{...original,body});
    expect(response.statusCode).toBe(201);expect(response.json().data.body).toBe(body);
    const row=(await db.query('SELECT plain_text,body_json FROM post_revisions WHERE post_id=$1',[response.json().data.id])).rows[0];
    expect(row).toEqual({plain_text:body,body_json:{type:'plain-text',text:body}});
  });
  it('相同幂等键在不同账号的提交相互独立',async()=>{
    const a=await account(),b=await account(),key=randomUUID();
    const first=await create(a,original,key),second=await create(b,original,key);
    expect(first.statusCode).toBe(201);expect(second.statusCode).toBe(201);
    expect(first.json().data.id).not.toBe(second.json().data.id);
    expect(first.json().data.authorId).toBe(a.id);expect(second.json().data.authorId).toBe(b.id);
  });
  it('已存修订不能修改，文章归属不能转移',async()=>{
    const a=await account(),b=await account(),item=(await create(a)).json().data;
    await expect(db.query('UPDATE post_revisions SET title=$1 WHERE post_id=$2',['篡改标题',item.id])).rejects.toThrow('POST_REVISION_IMMUTABLE');
    await expect(db.query('DELETE FROM post_revisions WHERE post_id=$1',[item.id])).rejects.toThrow('POST_REVISION_IMMUTABLE');
    await expect(db.query('UPDATE posts SET author_id=$1 WHERE id=$2',[b.id,item.id])).rejects.toThrow('POST_OWNER_IMMUTABLE');
    expect((await get(a,item.id)).json().data.title).toBe(original.title);
  });
  it('写入幂等记录失败时帖子、修订和幂等记录均回滚',async()=>{
    const a=await account(),key=randomUUID();
    const failing:AuthDatabase={...db,transaction:run=>db.transaction(tx=>run({query:(sql,values)=>{
      if(sql.includes('INSERT INTO post_submission_keys'))throw Error('injected question write failure');
      return tx.query(sql,values);
    }}))};
    const svc=new QuestionService(failing,auth,settings.sourceKey,settings.namespace);
    await expect(svc.submit(a.cookie,original,key,a.id)).rejects.toThrow('injected question write failure');
    expect((await db.query('SELECT id FROM posts WHERE author_id=$1',[a.id])).rows).toHaveLength(0);
    expect((await db.query('SELECT key FROM post_submission_keys WHERE author_id=$1',[a.id])).rows).toHaveLength(0);
    expect((await create(a,original,key)).statusCode).toBe(201);
  });
  it('缺少正文修订的帖子无法提交事务',async()=>{
    const a=await account(),id=randomUUID();
    await expect(db.transaction(async tx=>{await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)',[id,a.id]);})).rejects.toThrow();
    expect((await db.query('SELECT id FROM posts WHERE id=$1',[id])).rows).toHaveLength(0);
  });
  it('作者待审列表分页不泄露正文，游标与账号绑定且防篡改',async()=>{
    const a=await account(),b=await account();
    for(let i=0;i<21;i++)expect((await create(a,{...original,title:'第'+i+'条问题'})).statusCode).toBe(201);
    const page=(await list(a)).json().data;
    expect(page.items).toHaveLength(20);expect(page.hasMore).toBe(true);expect(page.nextCursor).toBeTypeOf('string');
    for(const item of page.items){expect(item).not.toHaveProperty('body');expect(item).not.toHaveProperty('authorId');}
    const next=await list(a,'?cursor='+encodeURIComponent(page.nextCursor));expect(next.statusCode).toBe(200);
    expect(next.json().data.items).toHaveLength(1);expect(next.json().data.hasMore).toBe(false);
    expect((await list(b,'?cursor='+encodeURIComponent(page.nextCursor))).statusCode).toBe(400);
    expect((await list(a,'?cursor='+encodeURIComponent(page.nextCursor.slice(0,-1)+'z'))).statusCode).toBe(400);
    expect((await list(a,'?userId='+b.id)).statusCode).toBe(400);
  },30000);
  it('拒绝伪造作者、多余字段、非法控制符和不符长度',async()=>{
    const a=await account();
    for(const payload of [{...original,authorId:a.id},{...original,body:'太短'},{...original,title:' '},{...original,body:original.body+'\u0000'}])expect((await create(a,payload)).statusCode).toBe(400);
  });
  it('账号进入注销待处理后，已有会话无法再读写待审内容',async()=>{
    const a=await account(),item=(await create(a)).json().data;
    await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[a.id]);
    expect((await get(a,item.id)).statusCode).toBe(401);
    expect((await list(a)).statusCode).toBe(401);
    expect((await create(a)).statusCode).toBe(401);
  });
});
