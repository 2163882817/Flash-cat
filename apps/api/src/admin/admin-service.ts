import {HttpException} from '@nestjs/common';
import {createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {decodeAdminAuditPage,decodeAdminIdentity,decodeObjectId} from '@lumi/contracts';
import type {AdminAction,AdminIdentity,AdminRole} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {AdminSettings} from './admin-config.js';
import {checkAdminPassword,hashAdminPassword,validAdminPassword} from './admin-crypto.js';

async function query<T>(tx:DatabaseSqlClient,sql:string,values:unknown[]=[]){const result=await tx.query(sql,values);return {...result,rows:result.rows as T[]};}
const fail=(status:number):never=>{throw new HttpException('后台身份验证未通过',status);};
const input=(value:unknown,keys:string[])=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))return fail(400);return value as Record<string,unknown>;};
export const adminLoginName=(value:unknown)=>{if(typeof value!=='string'||! /^[a-z0-9][a-z0-9_.-]{2,47}$/.test(value.trim().toLowerCase()))return fail(400);return value.trim().toLowerCase();};
const equal=(a:string,b:string)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
type Account={id:string;user_id:string;login_name:string;password_hash:string;credential_version:number;enabled:boolean};
type Session={id:string;admin_id:string;token_hash:string;credential_version:number;created_at:Date;expires_at:Date;last_seen_at:Date;password_verified_at:Date;revoked_at:Date|null};
type AdminContext={account:Account;session:Session;roles:AdminRole[];time:Date};
export type AdminPermission='OWN_AUDIT'|'MODERATE_BOARD'|'REVIEW_PROFILE'|'REVIEW_POSTS'|'MANAGE_USERS'|'LIFT_PERMANENT_SANCTION'|'MANAGE_ADMINS'|'MANAGE_RECOMMENDATION'|'MANAGE_EVENTS'|'READ_CATALOG'|'EDIT_CATALOG'|'REVIEW_CATALOG'|'PUBLISH_CATALOG'|'READ_METRICS';
async function roles(tx:DatabaseSqlClient,userId:string):Promise<AdminRole[]>{
  const result=await tx.query(`SELECT r.code,g.scope,g.board_id AS "boardId",b.name AS "boardName" FROM user_roles g
    JOIN roles r ON r.id=g.role_id JOIN users u ON u.id=g.user_id LEFT JOIN boards b ON b.id=g.board_id
    WHERE g.user_id=$1 AND g.revoked_at IS NULL AND u.status='ACTIVE' AND u.deleted_at IS NULL ORDER BY g.id`,[userId]);
  return result.rows as AdminRole[];
}
export async function audit(tx:DatabaseSqlClient,adminId:string|null,actor:string|null,action:AdminAction,outcome:'SUCCESS'|'FAILURE'|'DENIED',reason:string,requestId:string|undefined,before:Record<string,boolean>={},after:Record<string,boolean>={}){
  await tx.query('INSERT INTO admin_audit_events(admin_id,actor_user_id,action,outcome,reason,request_id,before_summary,after_summary) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[adminId,actor,action,outcome,reason,requestId??null,JSON.stringify(before),JSON.stringify(after)]);
}
export class AdminAuthService{
  #busy=0;
  #db:AuthDatabase;#settings:AdminSettings;#now:()=>Date;
  constructor(db:AuthDatabase,settings:AdminSettings,now:()=>Date=()=>new Date()){this.#db=db;this.#now=now;this.#settings={...settings,sessionKey:Buffer.from(settings.sessionKey),signingKey:Buffer.from(settings.signingKey)};}
  #hash(kind:string,...values:string[]){return createHmac('sha256',kind==='session'?this.#settings.sessionKey:this.#settings.signingKey).update(JSON.stringify(['lumi-admin-v1',this.#settings.namespace,kind,...values])).digest('hex');}
  #token(){const raw='lumi.admin1.'+this.#settings.namespace+'.'+randomBytes(32).toString('base64url');return {raw,hash:this.#hash('session',raw)};}
  #digest(raw:string|null){return raw&&new RegExp('^lumi\\.admin1\\.'+this.#settings.namespace+'\\.[A-Za-z0-9_-]{43}$').test(raw)?this.#hash('session',raw):null;}
  readCookie(header:string|undefined,name='lumi_admin_session'){const found=(header??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(name+'='));return found.length===1?found[0].slice(name.length+1):null;}
  cookie(name:'lumi_admin_session'|'lumi_admin_csrf',value:string,maxAge:number){return `${name}=${value}; Path=/api/admin/v1; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${this.#settings.secureCookie?'; Secure':''}`;}
  configuration(){const nonce=randomBytes(24).toString('base64url'),expires=String(Math.floor(this.#now().getTime()/1000)+3600);return {enabled:true,csrfToken:[nonce,expires,this.#hash('csrf',nonce,expires)].join('.')};}
  authorize(origin:unknown,token:unknown,cookie:string|undefined){
    if(origin!==this.#settings.origin||typeof token!=='string'||token.length>160||token!==this.readCookie(cookie,'lumi_admin_csrf'))return fail(403);
    const parts=token.split('.'),time=Number(parts[1]),now=Math.floor(this.#now().getTime()/1000);
    if(parts.length!==3||!/^[A-Za-z0-9_-]{32}$/.test(parts[0])||!/^\d{10}$/.test(parts[1])||!/^[a-f0-9]{64}$/.test(parts[2])||time<=now||time>now+3600||!equal(parts[2],this.#hash('csrf',parts[0],parts[1])))return fail(403);
  }
  async #reserve(login:string,source:string){
    const buckets=[['LOGIN',this.#hash('login-budget',login),5],['SOURCE',this.#hash('source-budget',source),30]] as const;
    const accepted=await this.#db.transaction(async tx=>{
      for(const [bucket,key]of buckets)await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['admin-rate:'+bucket+':'+key]);
      for(const [bucket,key,limit]of buckets){const result=await query<{count:number}>(tx,"SELECT count(*)::int AS count FROM admin_auth_rate_events WHERE bucket=$1 AND bucket_key=$2 AND created_at>clock_timestamp()-interval '15 minutes'",[bucket,key]);if(result.rows[0].count>=limit)return false;}
      for(const [bucket,key]of buckets)await tx.query('INSERT INTO admin_auth_rate_events(bucket,bucket_key) VALUES($1,$2)',[bucket,key]);return true;
    });
    if(!accepted)return fail(429);
  }
  async #account(tx:DatabaseSqlClient,id:string){
    const user=await query<{user_id:string}>(tx,'SELECT user_id FROM admin_accounts WHERE id=$1',[id]);if(!user.rows[0])return null;
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.rows[0].user_id]);
    const result=await query<Account>(tx,'SELECT * FROM admin_accounts WHERE id=$1 FOR UPDATE',[id]);const account=result.rows[0];if(!account?.enabled)return null;
    return account;
  }
  async #current(tx:DatabaseSqlClient,raw:string|null){
    const hash=this.#digest(raw);if(!hash)return null;
    const found=await query<{admin_id:string}>(tx,'SELECT admin_id FROM admin_sessions WHERE token_hash=$1',[hash]);if(!found.rows[0])return null;
    const account=await this.#account(tx,found.rows[0].admin_id);if(!account)return null;
    const result=await query<Session>(tx,'SELECT * FROM admin_sessions WHERE token_hash=$1 FOR UPDATE',[hash]),session=result.rows[0],time=this.#now();
    if(!session||session.revoked_at||session.credential_version!==account.credential_version||new Date(session.expires_at)<=time||new Date(session.last_seen_at).getTime()<=time.getTime()-30*60*1000)return null;
    const active=await roles(tx,account.user_id);
    if(!active.length){await tx.query('UPDATE admin_sessions SET revoked_at=greatest($1,created_at) WHERE id=$2',[time,session.id]);return null;}
    return {account,session,roles:active,time};
  }
  #identity(context:AdminContext):AdminIdentity{return decodeAdminIdentity({loginName:context.account.login_name,roles:context.roles,expiresAt:new Date(context.session.expires_at).toISOString(),freshPasswordUntil:new Date(new Date(context.session.password_verified_at).getTime()+5*60*1000).toISOString()});}
  // 待审队列游标：签名绑定具体修订 id，拒绝筣改；与审计游标同一密钥派生但用途标签不同。
  reviewCursor(id:string){return id+'.'+this.#hash('review-cursor',id);}
  postReviewCursor(id:string,state:string,login:string){return id+'.'+this.#hash('post-review-cursor',login,state,id);}
  parsePostReviewCursor(value:unknown,state:string,login:string){
    if(typeof value!=='string'||value.length!==101)return null;
    const [id,signature]=value.split('.');try{decodeObjectId(id);}catch{return null;}
    return /^[a-f0-9]{64}$/.test(signature??'')&&equal(signature,this.#hash('post-review-cursor',login,state,id))?id:null;
  }
  parseReviewCursor(value:unknown):string|null{
    if(typeof value!=='string'||value.length>110)return null;
    const [id,signature,...extra]=value.split('.');
    if(extra.length||!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id??'')||!/^[a-f0-9]{64}$/.test(signature??''))return null;
    return equal(signature,this.#hash('review-cursor',id))?id.toLowerCase():null;
  }
  async status(raw:string|null){return this.#db.transaction(async tx=>{const current=await this.#current(tx,raw);if(!current)return {authenticated:false as const};return {authenticated:true as const,identity:this.#identity(current)};});}
  async #issue(tx:DatabaseSqlClient,account:Account,time:Date,expiresAt:Date,createdAt=time){
    const token=this.#token();const inserted=await query<Session>(tx,'INSERT INTO admin_sessions(admin_id,token_hash,credential_version,created_at,expires_at,last_seen_at,password_verified_at) VALUES($1,$2,$3,$4,$5,$6,$6) RETURNING *',[account.id,token.hash,account.credential_version,createdAt,expiresAt,time]);return {credential:token.raw,session:inserted.rows[0]};
  }
  async login(value:unknown,source:string,requestId?:string){
    const data=input(value,['loginName','password']),login=adminLoginName(data.loginName);if(!validAdminPassword(data.password))return fail(400);
    if(this.#busy>=2)return fail(429);this.#busy++;
    try{
      await this.#reserve(login,source);
      const found=await query<Account>(this.#db,'SELECT * FROM admin_accounts WHERE login_name=$1',[login]),candidate=found.rows[0];
      const valid=await checkAdminPassword(data.password,candidate?.password_hash);
      const result=await this.#db.transaction(async tx=>{
        const account=candidate?await this.#account(tx,candidate.id):null,time=this.#now(),active=account?await roles(tx,account.user_id):[];
        if(!account||!valid||account.password_hash!==candidate?.password_hash||!active.length){await audit(tx,account?.id??null,null,'ADMIN_LOGIN','FAILURE','身份验证失败',requestId);return null;}
        const issued=await this.#issue(tx,account,time,new Date(time.getTime()+8*3600*1000));
        await audit(tx,account.id,account.user_id,'ADMIN_LOGIN','SUCCESS','管理员账号密码认证',requestId,{authenticated:false},{authenticated:true,passwordVerified:true});
        return {credential:issued.credential,identity:this.#identity({account,session:issued.session,roles:active,time}),maxAge:8*3600};
      });
      if(!result)return fail(401);return result;
    }finally{this.#busy--;}
  }
  async logout(raw:string|null,requestId?:string){return this.#db.transaction(async tx=>{const current=await this.#current(tx,raw);if(!current)return {authenticated:false};await tx.query('UPDATE admin_sessions SET revoked_at=greatest($1,created_at) WHERE id=$2',[current.time,current.session.id]);await audit(tx,current.account.id,current.account.user_id,'ADMIN_LOGOUT','SUCCESS','退出后台',requestId,{authenticated:true},{authenticated:false});return {authenticated:false};});}
  async reauthenticate(raw:string|null,value:unknown,source:string,requestId?:string){
    const data=input(value,['password']);if(!validAdminPassword(data.password))return fail(400);
    const initial=await this.#db.transaction(tx=>this.#current(tx,raw));if(!initial)return fail(401);
    if(this.#busy>=2)return fail(429);this.#busy++;
    try{
      await this.#reserve(initial.account.login_name,source);const valid=await checkAdminPassword(data.password,initial.account.password_hash);
      const result=await this.#db.transaction(async tx=>{
        const current=await this.#current(tx,raw);if(!current)return null;
        const {account,time}=current;
        if(!valid||account.password_hash!==initial.account.password_hash){await audit(tx,account.id,null,'ADMIN_REAUTH','FAILURE','重新认证失败',requestId);return null;}
        await tx.query('UPDATE admin_sessions SET revoked_at=greatest($1,created_at) WHERE id=$2',[time,current.session.id]);
        const issued=await this.#issue(tx,account,time,new Date(current.session.expires_at),new Date(current.session.created_at));await audit(tx,account.id,account.user_id,'ADMIN_REAUTH','SUCCESS','重新验证管理员密码',requestId,{authenticated:true,passwordVerified:false},{authenticated:true,passwordVerified:true});
        return {credential:issued.credential,maxAge:Math.floor((new Date(issued.session.expires_at).getTime()-time.getTime())/1000),identity:this.#identity({...current,session:issued.session})};
      });if(!result)return fail(401);return result;
    }finally{this.#busy--;}
  }
  async #permission(tx:DatabaseSqlClient,raw:string|null,permission:AdminPermission,boardId?:string,requestId?:string){
      const current=await this.#current(tx,raw);if(!current)return null;
      const global=(codes:string[])=>current.roles.some(role=>role.scope==='GLOBAL'&&codes.includes(role.code));
      const freshPassword=current.time.getTime()<new Date(current.session.password_verified_at).getTime()+5*60*1000;
      const allowed=permission==='OWN_AUDIT'||(permission==='READ_CATALOG'||permission==='EDIT_CATALOG'||permission==='REVIEW_CATALOG'||permission==='PUBLISH_CATALOG')&&global(['DATA_EDITOR','SUPER_ADMIN'])||(permission==='MANAGE_RECOMMENDATION'||permission==='MANAGE_EVENTS'||permission==='MANAGE_USERS'||permission==='READ_METRICS')&&global(['OPERATOR','SUPER_ADMIN'])||permission==='LIFT_PERMANENT_SANCTION'&&global(['OPERATOR','SUPER_ADMIN'])&&freshPassword||permission==='REVIEW_POSTS'&&global(['OPERATOR','SUPER_ADMIN'])||permission==='REVIEW_PROFILE'&&global(['DATA_EDITOR','OPERATOR','SUPER_ADMIN'])||permission==='MODERATE_BOARD'&&(global(['OPERATOR','SUPER_ADMIN'])||current.roles.some(role=>role.code==='BOARD_MODERATOR'&&role.boardId===boardId))||permission==='MANAGE_ADMINS'&&global(['SUPER_ADMIN'])&&freshPassword;
      if(!allowed){await audit(tx,current.account.id,current.account.user_id,'ADMIN_ACCESS_DENIED','DENIED','操作超出角色范围或需重新验证密码',requestId);return false;}
      await tx.query('UPDATE admin_sessions SET last_seen_at=greatest(last_seen_at,$1) WHERE id=$2',[current.time,current.session.id]);return {adminId:current.account.id,userId:current.account.user_id,roles:current.roles};
  }
  async requirePermission(raw:string|null,permission:AdminPermission,boardId?:string,requestId?:string){
    const result=await this.#db.transaction(tx=>this.#permission(tx,raw,permission,boardId,requestId));
    if(!result)return fail(result===false?403:401);return result;
  }
  // The initial permit is only a lock hint. Recheck the live credential and
  // roles under the same locks/transaction as the protected read or write.
  async withPermission<T>(raw:string|null,permission:AdminPermission,userIds:string[],operation:(tx:DatabaseSqlClient,permit:{adminId:string;userId:string;roles:readonly AdminRole[]})=>Promise<T>,requestId?:string):Promise<T>{
    const initial=await this.requirePermission(raw,permission,undefined,requestId);
    const ids=[...new Set([initial.userId,...userIds.map(decodeObjectId)])].sort();
    const result=await this.#db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
      const permit=await this.#permission(tx,raw,permission,undefined,requestId);
      // Commit a denied audit before converting the outcome to an HTTP error.
      if(!permit)return {status:permit===false?403:401} as const;
      return {status:200,value:await operation(tx,permit)} as const;
    });
    if(result.status!==200)return fail(result.status);return result.value;
  }
  async ownAudit(raw:string|null,cursor:unknown){
    return this.#db.transaction(async tx=>{const current=await this.#current(tx,raw);if(!current)return fail(401);await tx.query('UPDATE admin_sessions SET last_seen_at=greatest(last_seen_at,$1) WHERE id=$2',[current.time,current.session.id]);let after:string|null=null;
      if(cursor!==undefined){if(typeof cursor!=='string'||cursor.length>90)return fail(400);const [sequence,signature,...extra]=cursor.split('.');if(extra.length||!/^[1-9]\d{0,18}$/.test(sequence)||!/^[a-f0-9]{64}$/.test(signature??'')||!equal(signature,this.#hash('audit-cursor',current.account.id,sequence)))return fail(400);after=sequence;}
      const rows=await query<{id:string;event_sequence:string;action:AdminAction;outcome:string;reason:string;created_at:Date;before_summary:object;after_summary:object}>(tx,`SELECT id,event_sequence::text,action,outcome,reason,created_at,before_summary,after_summary FROM admin_audit_events WHERE admin_id=$1 AND ($2::bigint IS NULL OR event_sequence<$2::bigint) ORDER BY event_sequence DESC LIMIT 21`,[current.account.id,after]);
      const items=rows.rows.slice(0,20).map(row=>({id:row.id,action:row.action,outcome:row.outcome,reason:row.reason,createdAt:new Date(row.created_at).toISOString(),beforeSummary:row.before_summary,afterSummary:row.after_summary})),hasMore=rows.rows.length>20,last=rows.rows.slice(0,20).at(-1);
      return decodeAdminAuditPage({items,hasMore,nextCursor:hasMore&&last?last.event_sequence+'.'+this.#hash('audit-cursor',current.account.id,last.event_sequence):null});
    });
  }
}

// Offline trusted enrollment only: this does not grant roles or expose an HTTP API.
export async function provisionAdmin(db:AuthDatabase,value:{userId:string;loginName:string;password:string;reason:string}){
  const userId=decodeObjectId(value.userId),login=adminLoginName(value.loginName);if(!value.reason.trim()||value.reason.length>500)return fail(400);
  const password=await hashAdminPassword(value.password),id=randomUUID();
  return db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId]);if(!(await roles(tx,userId)).length)return fail(403);const exists=await tx.query('SELECT id FROM admin_accounts WHERE user_id=$1 OR login_name=$2',[userId,login]);if(exists.rows.length)return fail(409);
    await tx.query('INSERT INTO admin_accounts(id,user_id,login_name,password_hash) VALUES($1,$2,$3,$4)',[id,userId,login,password]);await audit(tx,id,null,'ADMIN_PROVISIONED','SUCCESS',value.reason,undefined,{enabled:false},{enabled:true});return {id,loginName:login};
  });
}

// Trusted offline maintenance only. Explicitly bind both the existing user and
// login; never create an account, enable a disabled user, or grant a role.
export async function resetAdminPassword(db:AuthDatabase,value:{userId:string;loginName:string;password:string;reason:string}){
  const userId=decodeObjectId(value.userId),login=adminLoginName(value.loginName);
  if(typeof value.reason!=='string'||!value.reason.trim()||value.reason.length>200)return fail(400);
  const password=await hashAdminPassword(value.password);
  return db.transaction(async tx=>{
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId]);
    const account=(await query<Account>(tx,'SELECT * FROM admin_accounts WHERE user_id=$1 AND login_name=$2 FOR UPDATE',[userId,login])).rows[0];
    if(!account?.enabled||!(await roles(tx,userId)).length)return fail(403);
    await tx.query('UPDATE admin_accounts SET password_hash=$1,credential_version=credential_version+1 WHERE id=$2',[password,account.id]);
    await audit(tx,account.id,userId,'ADMIN_PROVISIONED','SUCCESS','可信本机重设管理员独立密码：'+value.reason.trim(),undefined,{enabled:true},{enabled:true});
    return {loginName:login};
  });
}
