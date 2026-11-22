import {HttpException} from '@nestjs/common';
import {decodeObjectId} from '@lumi/contracts';
import {followUser,unfollowUser,readRelationshipState,RelationshipError} from '@lumi/database';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import type {PublicQuestionService} from '../questions/public-question.service.js';
const fail=(status:number):never=>{throw new HttpException('关注请求未完成',status);};
export class FollowService {
 constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,private readonly feed:PublicQuestionService){}
 authorize(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #id(value:unknown){try{return decodeObjectId(value);}catch{return fail(400);}}
 async #actor<T>(cookie:string|undefined,expected:unknown,target:string|undefined,run:(tx:DatabaseSqlClient,owner:string)=>Promise<T>){
  const owner=this.#id(expected),raw=this.auth.readCookie(cookie,'lumi_session'),initial=await this.auth.session(raw);
  if(!initial)return fail(401);if(initial.id!==owner)return fail(412);if(target===owner)return fail(400);
  return this.db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id IN ($1,$2) ORDER BY id FOR UPDATE',[owner,target??owner]);
   const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);
   return run(tx,owner);
  });
 }
 status(cookie:string|undefined,expected:unknown,value:unknown){const target=this.#id(value);return this.#actor(cookie,expected,target,async(tx,owner)=>({following:(await readRelationshipState(tx,{actorId:owner,targetId:target})).following}));}
 change(cookie:string|undefined,expected:unknown,value:unknown,body:unknown,following:boolean){
  if(body!==undefined&&(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length))return fail(400);
  const target=this.#id(value);
  return this.#actor(cookie,expected,target,async(tx,owner)=>{
   if(following){
    const available=await tx.query(`SELECT u.id FROM users u JOIN profiles p ON p.user_id=u.id JOIN profile_publications r ON r.id=p.public_revision_id AND r.user_id=p.user_id WHERE u.id=$1 AND u.status='ACTIVE' AND u.deleted_at IS NULL`,[target]);
    if(!available.rows.length)return fail(404);
    try{await followUser(tx,{actorId:owner,targetId:target});}catch(error){if(error instanceof RelationshipError)return fail(error.code==='RELATIONSHIP_BLOCKED'?403:404);throw error;}
   }else await unfollowUser(tx,{actorId:owner,targetId:target});
   // Return only the caller's outgoing state; no reverse-block or follower data.
   return {following};
  });
 }
 list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){return this.#actor(cookie,expected,undefined,(tx,owner)=>this.feed.listFollowing(tx,owner,query));}
}
