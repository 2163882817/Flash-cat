import {HttpException} from '@nestjs/common';
import {decodeClientInteractionInput,decodeClientInteractionReceipt,decodeObjectId} from '@lumi/contracts';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import type {PublicQuestionService} from '../questions/public-question.service.js';
const fail=(status:number):never=>{throw new HttpException('交互记录未完成',status);};
export class ClientInteractionService {
 constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,private readonly posts:PublicQuestionService){}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 async submit(cookie:string|undefined,expected:unknown,body:unknown){
  const raw=this.auth.readCookie(cookie,'lumi_session'),first=await this.auth.session(raw);if(!first)return fail(401);
  let owner:string,input:ReturnType<typeof decodeClientInteractionInput>;try{owner=decodeObjectId(expected);input=decodeClientInteractionInput(body);}catch{return fail(400);}if(owner!==first.id)return fail(412);
  const postId=input.kind==='POST_VIEWED'?input.postId:null,hint=postId?await this.db.query('SELECT author_id FROM posts WHERE id=$1',[postId]):{rows:[]};
  const author=(hint.rows[0] as {author_id:string}|undefined)?.author_id,ids=[...new Set([owner,...(author?[author]:[])])].sort();
  return this.db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);
   const old=await tx.query('SELECT kind,post_id FROM analytics_client_events WHERE actor_id=$1 AND event_id=$2',[owner,input.eventId]);
   if(old.rows.length){const saved=old.rows[0] as {kind:string;post_id:string|null};if(saved.kind!==input.kind||saved.post_id!==postId)return fail(409);return decodeClientInteractionReceipt({eventId:input.eventId,accepted:true});}
   if(postId){await this.posts.read(postId,tx);const blocked=await tx.query('SELECT id FROM blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocked_id=$1 AND blocker_id=$2) LIMIT 1',[owner,author??null]);if(blocked.rows.length)return fail(404);}
   const rate=await tx.query("SELECT count(*)::int AS count FROM analytics_client_events WHERE actor_id=$1 AND occurred_at>clock_timestamp()-interval '1 minute'",[owner]);if(Number((rate.rows[0] as {count:number}).count)>=60)return fail(429);
   const excluded=await tx.query('SELECT user_id FROM analytics_account_exclusions WHERE user_id=ANY($1::uuid[]) LIMIT 1',[ids]),outcome=excluded.rows.length?'EXCLUDED':'RECORDED';
   await tx.query('INSERT INTO analytics_client_events(actor_id,event_id,kind,post_id,outcome) VALUES($1,$2,$3,$4,$5)',[owner,input.eventId,input.kind,postId,outcome]);return decodeClientInteractionReceipt({eventId:input.eventId,accepted:true});
  });
 }
}
