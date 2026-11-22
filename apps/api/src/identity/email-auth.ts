import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { decodeEmailAddress, decodeObjectId } from '@lumi/contracts';
import { appendConsentRecord, createStoredSession, findEmailLoginIdentity, rotateStoredSession, storeEmailLoginIdentity } from '@lumi/database';
import type { DatabaseSqlClient } from '@lumi/database';
import type { AuthDatabase, AuthSettings, EmailPurpose, EmailSender } from './auth-types.js';
import { createCredentialIssuer } from './credentials.js';
import { createEmailProtector } from './email-protection.js';

export interface AuthUser {id:string;nickname:string}
const reject=(status=422):never=>{throw new HttpException('身份请求无法完成',status);};
function object(value:unknown,keys:readonly string[]):Record<string,unknown> {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))return reject(400);
  return value as Record<string,unknown>;
}
function address(value:unknown):string {try{return decodeEmailAddress(value);}catch{return reject(400);}}
const equal=(a:string,b:string)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
type Challenge={id:string;code_hash:string;usable:boolean};
export class EmailAuthService {
  readonly #db:AuthDatabase;
  readonly #sender:EmailSender;
  readonly #settings:AuthSettings;
  readonly #protector;
  readonly #issuer;
  #closed=false;
  constructor(db:AuthDatabase,sender:EmailSender,settings:AuthSettings){
    this.#db=db;this.#sender=sender;this.#settings=settings;
    this.#protector=createEmailProtector({namespace:settings.namespace,activeEncryptionKeyId:'v1',encryptionKeys:[{id:'v1',secret:settings.encryptionKey}],lookupKey:{id:'v1',secret:settings.lookupKey}});
    this.#issuer=createCredentialIssuer({namespace:settings.namespace,activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
  }
  async onModuleDestroy(){if(!this.#closed){this.#closed=true;try{await this.#sender.close?.();}finally{await this.#db.close();}}}
  #hash(key:Uint8Array,parts:readonly string[]){return createHmac('sha256',key).update(JSON.stringify(parts)).digest('hex');}
  configuration(){
    const nonce=randomBytes(32).toString('base64url'),expires=String(Math.floor(Date.now()/1000)+3600);
    const csrfToken=`${nonce}.${expires}.${this.#hash(this.#settings.csrfKey,['csrf-v1',nonce,expires])}`;
    return {enabled:true,channel:this.#settings.channel,development:['development','test'].includes(this.#settings.environment),policy:this.#settings.policy,csrfToken};
  }
  cookie(name:'lumi_session'|'lumi_csrf',value:string,maxAge:number){return `${name}=${value}; Path=/api/v1; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${this.#settings.secureCookie?'; Secure':''}`;}
  readCookie(header:string|undefined,name:string):string|null {
    const matches=(header??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
    return matches.length===1?matches[0].slice(name.length+1):null;
  }
  authorize(origin:unknown,token:unknown,cookie:string|undefined){
    if(typeof origin!=='string'||!this.#settings.origins.includes(origin)||typeof token!=='string'||token.length>180||token!==this.readCookie(cookie,'lumi_csrf'))return reject(403);
    const parts=token.split('.');
    if(parts.length!==3||!/^[A-Za-z0-9_-]{43}$/.test(parts[0])||!/^\d{10}$/.test(parts[1])||!/^[0-9a-f]{64}$/.test(parts[2]))return reject(403);
    const expires=Number(parts[1]),now=Math.floor(Date.now()/1000);
    if(expires<=now||expires>now+3600||!equal(parts[2],this.#hash(this.#settings.csrfKey,['csrf-v1',parts[0],parts[1]])))return reject(403);
  }
  async #lock(tx:DatabaseSqlClient,key:string){await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);}
  async #source(source:string){
    const key=this.#hash(this.#settings.sourceKey,['source-v1',source]);
    const limited=await this.#db.transaction(async tx=>{
      await this.#lock(tx,'source:'+key);
      await tx.query("DELETE FROM auth_rate_events WHERE created_at<clock_timestamp()-interval '24 hours'",[]);
      const result=await tx.query(`SELECT count(*)::int AS day,count(*) FILTER(WHERE created_at>clock_timestamp()-interval '1 hour')::int AS hour,count(*) FILTER(WHERE created_at>clock_timestamp()-interval '1 minute')::int AS minute FROM auth_rate_events WHERE bucket='SOURCE' AND bucket_key=$1`,[key]);
      const row=result.rows[0] as {day:number;hour:number;minute:number};
      if(row.day>=40||row.hour>=20||row.minute>=10)return true;
      await tx.query("INSERT INTO auth_rate_events(bucket,bucket_key) VALUES('SOURCE',$1)",[key]);return false;
    });
    if(limited)return reject(429);
  }
  async request(value:unknown,source:string){return this.#request(value,source,['REGISTER','LOGIN']);}
  async #request(value:unknown,source:string,allowed:readonly EmailPurpose[],ownerRaw?:string|null){
    await this.#source(source);
    const data=object(value,['email','purpose']),email=address(data.email);
    if(!allowed.includes(data.purpose as EmailPurpose))return reject(400);
    if(this.#settings.channel==='isolated-test'&&!/^player[1-5]@example\.test$/.test(email))return reject(400);
    const purpose=data.purpose as EmailPurpose,index=this.#protector.lookup(email),id=randomUUID(),code=String(randomInt(0,1_000_000)).padStart(6,'0');
    const codeHash=this.#hash(this.#settings.otpKey,['email-otp-v1',index,purpose,id,code]);
    const expiresAt=await this.#db.transaction(async tx=>{
      await this.#lock(tx,'email:'+index);
      if(purpose==='DELETE'){
        const caller=await this.session(ownerRaw??null,tx),identity=await findEmailLoginIdentity(tx,{identifierHmac:index});
        if(!caller)return reject(401);
        if(identity?.userId!==caller.id)return reject();
      }
      const result=await tx.query(`SELECT count(*)::int AS day,count(*) FILTER(WHERE created_at>clock_timestamp()-interval '1 hour')::int AS hour,count(*) FILTER(WHERE created_at>clock_timestamp()-interval '60 seconds')::int AS recent FROM auth_rate_events WHERE bucket='ADDRESS' AND bucket_key=$1 AND created_at>clock_timestamp()-interval '24 hours'`,[index]);
      const row=result.rows[0] as {day:number;hour:number;recent:number};
      if(row.day>=10||row.hour>=5||row.recent>0)return null;
      await tx.query("INSERT INTO auth_rate_events(bucket,bucket_key) VALUES('ADDRESS',$1)",[index]);
      await tx.query("UPDATE auth_email_challenges SET invalidated_at=clock_timestamp() WHERE identifier_hmac=$1 AND purpose=$2 AND consumed_at IS NULL AND invalidated_at IS NULL",[index,purpose]);
      // Derive both timestamps in one statement so the five minute constraint is exact.
      const inserted=await tx.query(`INSERT INTO auth_email_challenges(id,identifier_hmac,purpose,code_hash,created_at,expires_at) SELECT $1,$2,$3,$4,t,t+interval '300 seconds' FROM (SELECT clock_timestamp() AS t) clock RETURNING expires_at`,[id,index,purpose,codeHash]);
      await tx.query("DELETE FROM auth_email_challenges WHERE expires_at<clock_timestamp()-interval '24 hours'",[]);
      return new Date((inserted.rows[0] as {expires_at:Date}).expires_at).toISOString();
    });
    if(!expiresAt)return reject(429);
    try{
      await this.#sender.send({email,code,challengeId:id,purpose,expiresAt});
      const delivered=await this.#db.query('UPDATE auth_email_challenges SET delivered_at=clock_timestamp() WHERE id=$1 AND invalidated_at IS NULL AND expires_at>clock_timestamp() RETURNING id',[id]);
      if(delivered.rows.length!==1)throw Error('邮件请求已失效');
    }catch{
      await this.#db.query('UPDATE auth_email_challenges SET invalidated_at=clock_timestamp() WHERE id=$1',[id]);return reject(503);
    }
    return {challengeId:id,expiresAt,resendAfterSeconds:60};
  }
  async authenticate(value:unknown,purpose:'REGISTER'|'LOGIN',source:string){
    if(purpose!=='REGISTER'&&purpose!=='LOGIN')return reject(400);
    await this.#source(source);
    const data=object(value,purpose==='REGISTER'?['email','challengeId','code','acceptedUserAgreement','acceptedPrivacyPolicy','ageBand','userAgreementVersion','privacyPolicyVersion']:['email','challengeId','code']);
    const email=address(data.email),index=this.#protector.lookup(email);
    let id:string;try{id=decodeObjectId(data.challengeId);}catch{return reject(400);}
    if(typeof data.code!=='string'||!/^\d{6}$/.test(data.code))return reject(400);
    const policy=this.#settings.policy;
    if(purpose==='REGISTER'&&(data.acceptedUserAgreement!==true||data.acceptedPrivacyPolicy!==true||data.ageBand!=='AT_LEAST_14'||data.userAgreementVersion!==policy.userAgreementVersion||data.privacyPolicyVersion!==policy.privacyPolicyVersion))return reject();
    const codeHash=this.#hash(this.#settings.otpKey,['email-otp-v1',index,purpose,id,data.code]);
    const result=await this.#db.transaction(async tx=>{
      await this.#lock(tx,'email:'+index);
      const selected=await tx.query(`SELECT id,code_hash,(delivered_at IS NOT NULL AND consumed_at IS NULL AND invalidated_at IS NULL AND failed_attempts<5 AND expires_at>clock_timestamp()) AS usable FROM auth_email_challenges WHERE id=$1 AND identifier_hmac=$2 AND purpose=$3 FOR UPDATE`,[id,index,purpose]);
      const challenge=selected.rows[0] as Challenge|undefined;
      if(!challenge?.usable)return null;
      if(!equal(challenge.code_hash,codeHash)){
        await tx.query('UPDATE auth_email_challenges SET failed_attempts=failed_attempts+1,invalidated_at=CASE WHEN failed_attempts>=4 THEN clock_timestamp() ELSE invalidated_at END WHERE id=$1',[id]);
        return null; // Commit the failed attempt before returning the public error.
      }
      const identity=await findEmailLoginIdentity(tx,{identifierHmac:index});
      if(purpose==='REGISTER'&&identity){await tx.query('UPDATE auth_email_challenges SET consumed_at=clock_timestamp() WHERE id=$1',[id]);return null;}
      let user:AuthUser;
      if(purpose==='REGISTER'){
        const userId=randomUUID(),nickname='营地冒险家';
        await tx.query("INSERT INTO users(id,age_band) VALUES($1,'AT_LEAST_14')",[userId]);
        await tx.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[userId,nickname]);
        await storeEmailLoginIdentity(tx,{userId,...this.#protector.seal(userId,email).storage()});
        await appendConsentRecord(tx,{userId,documentType:'USER_AGREEMENT',documentVersion:policy.userAgreementVersion,decision:'ACCEPTED'});
        await appendConsentRecord(tx,{userId,documentType:'PRIVACY_POLICY',documentVersion:policy.privacyPolicyVersion,decision:'ACCEPTED'});
        user={id:userId,nickname};
      }else{
        const rows=identity?await tx.query("SELECT u.id,p.nickname FROM users u JOIN profiles p ON p.user_id=u.id WHERE u.id=$1 AND u.status='ACTIVE' AND u.deleted_at IS NULL FOR UPDATE OF u",[identity.userId]):{rows:[]};
        if(rows.rows.length!==1){await tx.query('UPDATE auth_email_challenges SET consumed_at=clock_timestamp() WHERE id=$1',[id]);return null;}
        user=rows.rows[0] as AuthUser;
      }
      const credential=this.#issuer.issue('WEB_SESSION');
      await createStoredSession(tx,{userId:user.id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:2_592_000});
      await tx.query('UPDATE auth_email_challenges SET consumed_at=clock_timestamp() WHERE id=$1',[id]);
      return {user,credential};
    });
    if(!result)return reject();
    return result;
  }
  async requestDeletionCode(value:unknown,raw:string|null,source:string){
    const data=object(value,['email']);
    return this.#request({email:data.email,purpose:'DELETE'},source,['DELETE'],raw);
  }
  async requestRestoreCode(value:unknown,source:string){
    const data=object(value,['email']);
    // Same response/delivery policy for all valid addresses; no account lookup
    // is exposed until the owner proves control with the RESTORE challenge.
    return this.#request({email:data.email,purpose:'RESTORE'},source,['RESTORE']);
  }
  async submitDeletion(value:unknown,raw:string|null,source:string){
    return this.#accountAction(value,'DELETE',source,raw);
  }
  async restoreDeletion(value:unknown,source:string){
    return this.#accountAction(value,'RESTORE',source,null);
  }
  async #accountAction(value:unknown,purpose:'DELETE'|'RESTORE',source:string,raw:string|null){
    await this.#source(source);
    const initial=purpose==='DELETE'?await this.session(raw):null;
    if(purpose==='DELETE'&&!initial)return reject(401);
    const data=object(value,purpose==='DELETE'?['email','challengeId','code','confirmed']:['email','challengeId','code']);
    const email=address(data.email),index=this.#protector.lookup(email);
    let id:string;try{id=decodeObjectId(data.challengeId);}catch{return reject(400);}
    if(typeof data.code!=='string'||!/^\d{6}$/.test(data.code)||(purpose==='DELETE'&&data.confirmed!==true))return reject(400);
    const codeHash=this.#hash(this.#settings.otpKey,['email-otp-v1',index,purpose,id,data.code]);
    const result=await this.#db.transaction(async tx=>{
      await this.#lock(tx,'email:'+index);
      const found=await tx.query(`SELECT id,code_hash,created_at,(delivered_at IS NOT NULL AND consumed_at IS NULL AND invalidated_at IS NULL AND failed_attempts<5 AND expires_at>clock_timestamp()) AS usable
        FROM auth_email_challenges WHERE id=$1 AND identifier_hmac=$2 AND purpose=$3 FOR UPDATE`,[id,index,purpose]);
      const challenge=found.rows[0] as (Challenge&{created_at:Date})|undefined;
      if(!challenge?.usable)return null;
      if(!equal(challenge.code_hash,codeHash)){
        await tx.query('UPDATE auth_email_challenges SET failed_attempts=failed_attempts+1,invalidated_at=CASE WHEN failed_attempts>=4 THEN clock_timestamp() ELSE invalidated_at END WHERE id=$1',[id]);
        return null;
      }
      const identity=await findEmailLoginIdentity(tx,{identifierHmac:index});
      // Never lock another account's session after the email owner's user row.
      // The preliminary identity is only a lock hint, rechecked below.
      if(purpose==='DELETE'&&identity?.userId!==initial!.id)return null;
      const users=identity?await tx.query('SELECT id,status,deleted_at FROM users WHERE id=$1 FOR UPDATE',[identity.userId]):{rows:[]};
      const owner=users.rows[0] as {id:string;status:string;deleted_at:Date|null}|undefined;
      if(purpose==='DELETE'){
        const caller=await this.session(raw,tx,true);
        if(!caller)return {error:401};
        if(!owner||owner.id!==caller.id)return null;
      }
      // Correct proof is consumed even if the account is ineligible. Database
      // failures still roll back consumption and every state change together.
      // Waiting for another user transaction must not extend the OTP lifetime.
      const consumed=await tx.query(`UPDATE auth_email_challenges SET consumed_at=clock_timestamp()
        WHERE id=$1 AND expires_at>clock_timestamp() AND consumed_at IS NULL AND invalidated_at IS NULL
        AND delivered_at IS NOT NULL AND failed_attempts<5 RETURNING id`,[id]);
      if(!consumed.rows.length)return null;
      if(!owner||owner.deleted_at!==null)return null;
      if(purpose==='DELETE'){
        if(owner.status!=='ACTIVE')return null;
        const pending=await tx.query("SELECT id FROM account_deletion_requests WHERE user_id=$1 AND status='PENDING' FOR UPDATE",[owner.id]);
        if(pending.rows.length)return null;
        const inserted=await tx.query(`INSERT INTO account_deletion_requests(user_id,requested_at,withdraw_until)
          SELECT $1,t,t+interval '7 days' FROM (SELECT clock_timestamp() AS t) clock RETURNING withdraw_until`,[owner.id]);
        await tx.query("UPDATE users SET status='DELETION_PENDING',notifications_suspended=true,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[owner.id]);
        // No pre-existing login/restore code may revive this new window.
        await tx.query('UPDATE auth_email_challenges SET invalidated_at=clock_timestamp() WHERE identifier_hmac=$1 AND consumed_at IS NULL AND invalidated_at IS NULL',[index]);
        return {withdrawUntil:new Date((inserted.rows[0] as {withdraw_until:Date}).withdraw_until).toISOString()};
      }
      if(owner.status!=='DELETION_PENDING')return null;
      const pending=await tx.query("SELECT id,requested_at FROM account_deletion_requests WHERE user_id=$1 AND status='PENDING' FOR UPDATE",[owner.id]);
      const window=pending.rows[0] as {id:string;requested_at:Date}|undefined;
      if(!window||new Date(challenge.created_at)<new Date(window.requested_at))return null;
      const withdrawn=await tx.query(`WITH moment AS MATERIALIZED (SELECT clock_timestamp() AS t)
        UPDATE account_deletion_requests SET status='WITHDRAWN',withdrawn_at=moment.t FROM moment
        WHERE id=$1 AND status='PENDING' AND withdraw_until>moment.t RETURNING id`,[window.id]);
      if(!withdrawn.rows.length)return null;
      await tx.query("UPDATE users SET status='ACTIVE',notifications_suspended=false,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[owner.id]);
      await tx.query('UPDATE auth_email_challenges SET invalidated_at=clock_timestamp() WHERE identifier_hmac=$1 AND consumed_at IS NULL AND invalidated_at IS NULL',[index]);
      // Revoked community/admin sessions are deliberately never resurrected.
      return {restored:true};
    });
    if(!result)return reject();
    if('error' in result)return reject(result.error);
    return result;
  }
  async session(raw:string|null,client:DatabaseSqlClient=this.#db,lock=false):Promise<AuthUser|null>{
    const hash=this.#issuer.readHash('WEB_SESSION',raw);if(!hash)return null;
    const result=await client.query(`SELECT u.id,p.nickname FROM session_refresh_tokens t JOIN sessions s ON s.id=t.session_id JOIN users u ON u.id=s.user_id JOIN profiles p ON p.user_id=u.id WHERE t.refresh_hash=$1 AND t.consumed_at IS NULL AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND u.status='ACTIVE' AND u.deleted_at IS NULL${lock?' FOR UPDATE OF s':''}`,[hash]);
    return result.rows.length===1?result.rows[0] as AuthUser:null;
  }
  async refresh(value:unknown,raw:string|null){
    object(value,[]); // Credentials, ownership and expiry come only from the server.
    const hash=this.#issuer.readHash('WEB_SESSION',raw);if(!hash)return reject(401);
    const credential=this.#issuer.issue('WEB_SESSION');
    const result=await this.#db.transaction(async tx=>{
      // Include consumed tokens: filtering them out would bypass replay detection.
      const found=await tx.query(`SELECT s.id AS session_id,s.user_id,p.nickname
        FROM session_refresh_tokens t JOIN sessions s ON s.id=t.session_id
        JOIN profiles p ON p.user_id=s.user_id WHERE t.refresh_hash=$1`,[hash]);
      if(found.rows.length!==1)return null;
      const owner=found.rows[0] as {session_id:string;user_id:string;nickname:string};
      const rotated=await rotateStoredSession(tx,{userId:owner.user_id,sessionId:owner.session_id,refreshHash:hash,nextRefreshHash:credential.storageHash()});
      // A replay revokes the family inside SQL. Commit before mapping to HTTP 401.
      if(rotated.status!=='ROTATED')return null;
      const remaining=await tx.query(`SELECT floor(extract(epoch FROM (expires_at-clock_timestamp())))::int AS remaining_seconds
        FROM sessions WHERE id=$1`,[owner.session_id]);
      const maxAge=(remaining.rows[0] as {remaining_seconds:number}).remaining_seconds;
      if(maxAge<1)return null;
      return {user:{id:owner.user_id,nickname:owner.nickname},credential,expiresAt:rotated.session.expiresAt,maxAge:Math.min(maxAge,2_592_000)};
    });
    if(!result)return reject(401);
    return result;
  }
  async logout(raw:string|null){
    const hash=this.#issuer.readHash('WEB_SESSION',raw);if(!hash)return;
    await this.#db.query('UPDATE sessions SET revoked_at=statement_timestamp() WHERE id IN (SELECT session_id FROM session_refresh_tokens WHERE refresh_hash=$1) AND revoked_at IS NULL',[hash]);
  }
}
