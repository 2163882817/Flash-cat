import {HttpException} from '@nestjs/common';
import {decodeObjectId,decodeRecommendationWrite,decodeRecommendationSettings} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {AdminAuthService} from './admin-service.js';
import {audit} from './admin-service.js';
import {publicQuestionFrom} from '../questions/public-question.service.js';
import type {PublicQuestionService} from '../questions/public-question.service.js';
import {readRecommendationConfig,recommendationConfigDto,recommendationConfigSelect} from '../questions/recommendation-config.js';
const fail=(status:number):never=>{throw new HttpException('推荐配置请求未完成',status);};
export class AdminRecommendationService {
 constructor(_db:AuthDatabase,private readonly auth:AdminAuthService,private readonly posts:PublicQuestionService){}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 async #actor<T>(cookie:string|undefined,expected:unknown,run:(tx:DatabaseSqlClient,permit:{adminId:string;userId:string})=>Promise<T>,requestId?:string){
  if(typeof expected!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(expected))return fail(400);
  return this.auth.withPermission(this.auth.readCookie(cookie),'MANAGE_RECOMMENDATION',[],async(tx,permit)=>{
   const account=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);if((account.rows[0] as {login_name:string}|undefined)?.login_name!==expected)return fail(412);
   return run(tx,permit);
  },requestId);
 }
 async #settings(tx:DatabaseSqlClient){const current=await readRecommendationConfig(tx),history=await tx.query(recommendationConfigSelect+' ORDER BY r.revision DESC LIMIT 10',[]);return decodeRecommendationSettings({current,history:history.rows.map(row=>recommendationConfigDto(row as Parameters<typeof recommendationConfigDto>[0]))});}
 read(cookie:string|undefined,expected:unknown){return this.#actor(cookie,expected,tx=>this.#settings(tx));}
 preview(cookie:string|undefined,expected:unknown,value:unknown){let id:string;try{id=decodeObjectId(value);}catch{return fail(404);}return this.#actor(cookie,expected,tx=>this.posts.read(id,tx));}
 save(cookie:string|undefined,expected:unknown,body:unknown,requestId?:string){
  let input:ReturnType<typeof decodeRecommendationWrite>;try{input=decodeRecommendationWrite(body);}catch{return fail(400);}
  return this.#actor(cookie,expected,async(tx,permit)=>{
   const previous=await readRecommendationConfig(tx,'UPDATE');if(previous.revision!==input.expectedRevision)return fail(409);
   if(input.featured.length){
    const rows=await tx.query('SELECT p.id,p.published_revision '+publicQuestionFrom+' AND p.id=ANY($1::uuid[])',[input.featured.map(post=>post.id)]);
    const active=new Map((rows.rows as {id:string;published_revision:number}[]).map(row=>[row.id,row.published_revision]));
    if(input.featured.some(post=>active.get(post.id)!==post.revision))return fail(409);
   }
   if(JSON.stringify(previous.weights)===JSON.stringify(input.weights)&&JSON.stringify(previous.featured)===JSON.stringify(input.featured))return fail(422);
   const revision=previous.revision+1;
   await tx.query('INSERT INTO recommendation_revisions(revision,weights,featured,reason,admin_id) VALUES($1,$2,$3,$4,$5)',[revision,JSON.stringify(input.weights),JSON.stringify(input.featured),input.reason,permit.adminId]);
   await tx.query('UPDATE recommendation_head SET revision=$1 WHERE id=1',[revision]);
   await audit(tx,permit.adminId,permit.userId,'RECOMMENDATION_UPDATED','SUCCESS',`推荐规则 ${previous.revision} → ${revision}：${input.reason}`,requestId);
   return this.#settings(tx);
  },requestId);
 }
}
