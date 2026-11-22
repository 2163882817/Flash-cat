import {commentSelect,commentDto} from '../comments/comment.service.js';
import type {CommentRow} from '../comments/comment.service.js';
import {HttpException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {DEFAULT_NOTIFICATION_QUIET_HOURS,decodeNotificationCategory,decodeNotificationPreferences,decodeNotificationPreferencesInput,
 decodeObjectId,decodeNotification,decodeNotificationPage,decodeNotificationOpen,decodeNotificationUpdates} from '@lumi/contracts';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import type {DatabaseSqlClient} from '@lumi/database';
import {categoryConditions,inboxRows,individualRows,interactionSelect,likeRows} from './notification-queries.js';
import type {NotificationCategory,NotificationKind} from '@lumi/contracts';
const fail=(s:number):never=>{throw new HttpException('站内消息请求未完成',s);};
type Row={kind:NotificationKind;id:string;sequence:string;created_at:Date;read_at:Date|null;
 post_id:string|null;comment_id:string|null;recruitment_id:string|null;activity_id:string|null;cancellation_reason:string|null;
 like_bucket:string|null;like_count:number;available:boolean};
const dto=(r:Row)=>decodeNotification({kind:r.kind,id:r.id,createdAt:new Date(r.created_at).toISOString(),available:r.available,
 unread:r.available&&!r.read_at,...(r.available && r.kind==='EVENT_CANCELLED'?{cancellationReason:r.cancellation_reason}:{}),
 ...(r.available&&r.kind==='POST_LIKES'?{likeCount:r.like_count}:{})});
export class NotificationService {
 constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,private readonly key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('消息游标配置无效');}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #id(v:unknown){try{return decodeObjectId(v);}catch{return fail(400);}}
 #sign(owner:string,unread:boolean,sequence:string,category?:NotificationCategory){
  const scope=['inbox-v1',this.namespace,owner,unread,sequence,...(category?[category]:[])];
  return createHmac('sha256',this.key).update(JSON.stringify(scope)).digest('hex');
 }
 #syncSign(owner:string,unread:boolean,sequence:string,category?:NotificationCategory){
  return createHmac('sha256',this.key)
   .update(JSON.stringify(['inbox-sync-v1',this.namespace,owner,category??null,unread,sequence])).digest('hex');
 }

 #syncDto(row:Row,owner:string) {
  const syncKey=row.kind==='POST_LIKES'
   ?createHmac('sha256',this.key).update(JSON.stringify(['inbox-like-group-v1',this.namespace,owner,row.post_id,
    String(row.like_bucket),row.read_at===null,row.available])).digest('hex')
   :undefined;
  return {...dto(row),syncPosition:row.sequence,...(syncKey?{syncKey}:{})};
 }

 async #watermarks(tx:DatabaseSqlClient,owner:string,category:NotificationCategory) {
  const inCategory=categoryConditions[category];
  const result=await tx.query(`SELECT COALESCE(max(sequence),0)::text AS newest,
    COALESCE(max(sequence) FILTER (WHERE ${inCategory}),0)::text AS category_sequence,
    COALESCE(bool_or(read_at IS NULL) FILTER (WHERE ${inCategory}),false) AS has_unread
    FROM inbox_notifications WHERE owner_id=$1`,[owner]);
  return result.rows[0] as {newest:string;category_sequence:string;has_unread:boolean};
 }
 #readSign(owner: string, sequence: string, category:NotificationCategory) {
  return createHmac('sha256', this.key)
   .update(JSON.stringify(['inbox-read-all-v1', this.namespace, owner, category, sequence]))
   .digest('hex');
 }

 #readSequence(owner: string, token: unknown, category:NotificationCategory) {
  if (typeof token !== 'string' || token.length > 128) return fail(400);
  const parts = token.split('.');
  const [sequence, signature] = parts;
  if (parts.length !== 2 || !sequence || !/^(0|[1-9][0-9]{0,18})$/.test(sequence)
   || BigInt(sequence) > 9223372036854775807n
   || !signature || !/^[a-f0-9]{64}$/.test(signature)
   || !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(this.#readSign(owner, sequence, category), 'hex'))) {
   return fail(400);
  }
  return sequence;
 }

 readAll(cookie: string | undefined, expected: unknown, body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400);
  const input = body as Record<string, unknown>;
  if (Object.keys(input).length !== 2 || !Object.hasOwn(input, 'readThrough')) return fail(400);
  let category:NotificationCategory;
  try {category=decodeNotificationCategory(input.category);} catch {return fail(400);}

  return this.#actor(cookie, expected, async (transaction, owner) => {
   const through = this.#readSequence(owner, input.readThrough,category);
   const result = await transaction.query(`
    WITH changed AS (
     UPDATE inbox_notifications notification
     SET read_at = clock_timestamp()
     WHERE notification.owner_id = $1
      AND notification.sequence <= $2::bigint
      AND notification.read_at IS NULL
      AND ${categoryConditions[category]}
     RETURNING notification.id
    )
    SELECT count(*)::int AS count FROM changed
   `, [owner, through]);
   return {markedCount: (result.rows[0] as {count: number}).count};
  });
 }

 async #preferences(transaction: DatabaseSqlClient, owner: string) {
  const found = await transaction.query(`SELECT reply_enabled,accepted_enabled,event_enabled,like_enabled,recruitment_enabled,
   system_enabled,quiet_enabled,quiet_start,quiet_end,quiet_time_zone,version FROM notification_preferences WHERE owner_id=$1`, [owner]);
  const row=found.rows[0] as {reply_enabled:boolean;accepted_enabled:boolean;event_enabled:boolean;like_enabled:boolean;
    recruitment_enabled:boolean;system_enabled:boolean;quiet_enabled:boolean;quiet_start:string;quiet_end:string;
    quiet_time_zone:string;version:number}|undefined;
  if(!row)return decodeNotificationPreferences({replyEnabled:true,acceptedEnabled:true,version:0});
  const quietHours={enabled:row.quiet_enabled,start:row.quiet_start,end:row.quiet_end,timeZone:row.quiet_time_zone};
  return decodeNotificationPreferences({replyEnabled:row.reply_enabled,acceptedEnabled:row.accepted_enabled,version:row.version,
    ...(row.event_enabled?{}:{eventEnabled:false}),...(row.like_enabled?{}:{likeEnabled:false}),
    ...(row.recruitment_enabled?{}:{recruitmentEnabled:false}),...(row.system_enabled?{}:{systemEnabled:false}),
    ...(JSON.stringify(quietHours)===JSON.stringify(DEFAULT_NOTIFICATION_QUIET_HOURS)?{}:{quietHours})});
 }

 preferences(cookie: string | undefined, expected: unknown) {
  return this.#actor(cookie, expected, (transaction, owner) => this.#preferences(transaction, owner));
 }

 savePreferences(cookie: string | undefined, expected: unknown, body: unknown) {
  let input: ReturnType<typeof decodeNotificationPreferencesInput>;
  try { input = decodeNotificationPreferencesInput(body); } catch { return fail(400); }
  return this.#actor(cookie, expected, async (transaction, owner) => {
   const current = await this.#preferences(transaction, owner);
   const enabled=current.eventEnabled??true,likes=current.likeEnabled??true,recruitment=current.recruitmentEnabled??true;
   const system=current.systemEnabled??true,quiet=current.quietHours??DEFAULT_NOTIFICATION_QUIET_HOURS;
   const eventEnabled=input.eventEnabled??enabled,likeEnabled=input.likeEnabled??likes;
   const recruitmentEnabled=input.recruitmentEnabled??recruitment,systemEnabled=input.systemEnabled??system;
   const quietHours=input.quietHours??quiet;
   const matches = current.replyEnabled===input.replyEnabled && current.acceptedEnabled===input.acceptedEnabled &&
    enabled===eventEnabled && likes===likeEnabled && recruitment===recruitmentEnabled && system===systemEnabled &&
    JSON.stringify(quiet)===JSON.stringify(quietHours);
   if (current.version !== input.expectedVersion) {
    if (matches && current.version === input.expectedVersion + 1) return current;
    return fail(409);
   }
   if (matches) return current;
   if (current.version === 2147483647) return fail(409);
   await transaction.query(`
    INSERT INTO notification_preferences(owner_id,reply_enabled,accepted_enabled,event_enabled,like_enabled,
     recruitment_enabled,system_enabled,quiet_enabled,quiet_start,quiet_end,quiet_time_zone,version)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1)
    ON CONFLICT(owner_id) DO UPDATE SET
     reply_enabled=EXCLUDED.reply_enabled, accepted_enabled=EXCLUDED.accepted_enabled,event_enabled=EXCLUDED.event_enabled,
     like_enabled=EXCLUDED.like_enabled,recruitment_enabled=EXCLUDED.recruitment_enabled,system_enabled=EXCLUDED.system_enabled,
     quiet_enabled=EXCLUDED.quiet_enabled,quiet_start=EXCLUDED.quiet_start,quiet_end=EXCLUDED.quiet_end,quiet_time_zone=EXCLUDED.quiet_time_zone,
     version=notification_preferences.version+1
   `, [owner,input.replyEnabled,input.acceptedEnabled,eventEnabled,likeEnabled,recruitmentEnabled,systemEnabled,
      quietHours.enabled,quietHours.start,quietHours.end,quietHours.timeZone]);
   return this.#preferences(transaction, owner);
  });
 }
 async #actor<T>(cookie:string|undefined,expected:unknown,run:(tx:DatabaseSqlClient,owner:string)=>Promise<T>){const owner=this.#id(expected),raw=this.auth.readCookie(cookie,'lumi_session'),first=await this.auth.session(raw);if(!first)return fail(401);if(first.id!==owner)return fail(412);return this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);return run(tx,owner);});}
 summary(cookie:string|undefined,expected:unknown){
  return this.#actor(cookie,expected,async(tx,owner)=>{
   const result=await tx.query('SELECT count(*)::int AS count FROM ('+inboxRows+') q WHERE q.available AND q.read_at IS NULL',[owner]);
   return {unreadCount:(result.rows[0] as {count:number}).count};
  });
 }

 list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){
  if(Object.keys(query).some(k=>!['cursor','unread','category'].includes(k))||
    (query.unread!==undefined&&query.unread!=='true'&&query.unread!=='false'))return fail(400);
  const unread=query.unread==='true',cursor=query.cursor;
  let category:NotificationCategory|undefined;
  if(query.category!==undefined){
   try {category=decodeNotificationCategory(query.category);} catch {return fail(400);}
  }
  const selected=category??'INTERACTION';
  return this.#actor(cookie,expected,async(tx,owner)=>{
   let after:string|null=null;
   if(cursor!==undefined){
    if(typeof cursor!=='string'||cursor.length>128)return fail(400);
    const [seq,sig,...rest]=cursor.split('.');
    if(rest.length||!seq||!/^[1-9][0-9]{0,18}$/.test(seq)||BigInt(seq)>9223372036854775807n||
      !sig||!/^[a-f0-9]{64}$/.test(sig)||!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(this.#sign(owner,unread,seq,category),'hex')))return fail(400);
    after=seq;
   }
   const {newest,category_sequence,has_unread}=await this.#watermarks(tx,owner,selected);
   const found=await tx.query(`SELECT * FROM (${inboxRows}) q
    WHERE ($2::bigint IS NULL OR q.sequence::bigint<$2) AND ($3::text IS NULL OR q.category=$3)`+
     (unread?' AND q.available AND q.read_at IS NULL':'')+' ORDER BY q.sequence::bigint DESC LIMIT 21',[owner,after,category??null]);
   const rows=(found.rows as Row[]).slice(0,20),last=rows.at(-1),hasMore=found.rows.length>20;
   return decodeNotificationPage({...(category?{categoryUnread:has_unread}:{interactionUnread:has_unread}),
    readThrough:category_sequence+'.'+this.#readSign(owner,category_sequence,selected),
    syncCursor:newest+'.'+this.#syncSign(owner,unread,newest,category),items:rows.map(row=>this.#syncDto(row,owner)),hasMore,
    nextCursor:hasMore&&last?last.sequence+'.'+this.#sign(owner,unread,last.sequence,category):null});
  });
 }

 updates(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){
  const {since,known}=query;
  if(Object.keys(query).some(key=>!['since','known','unread','category'].includes(key))||
   (query.unread!==undefined&&query.unread!=='true'&&query.unread!=='false')||
   typeof since!=='string'||since.length>128)return fail(400);
  const [position,signature,...rest]=since.split('.');
  if(rest.length||!position||!/^(0|[1-9][0-9]{0,18})$/.test(position)||BigInt(position)>9223372036854775807n||
   !signature||!/^[a-f0-9]{64}$/.test(signature))return fail(400);
  let category:NotificationCategory|undefined,ids:string[]=[];
  try{
   if(query.category!==undefined)category=decodeNotificationCategory(query.category);
   if(known!==undefined){
    if(typeof known!=='string'||known.length>1849)return fail(400);
    ids=[...new Set(known.split(',').map(decodeObjectId))];
   }
  }catch{return fail(400);}
  const unread=query.unread==='true',selected=category??'INTERACTION';
  return this.#actor(cookie,expected,async(tx,owner)=>{
   const correct=this.#syncSign(owner,unread,position,category);
   if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(correct,'hex')))return fail(400);
   const {newest,category_sequence,has_unread}=await this.#watermarks(tx,owner,selected);
   if(BigInt(position)>BigInt(newest))return fail(400);
   const scoped=`SELECT * FROM (${inboxRows}) q WHERE ($2::text IS NULL OR q.category=$2)`+
    (unread?' AND q.available AND q.read_at IS NULL':'');
   const found=await tx.query(`WITH scoped AS (${scoped}),
    added AS (SELECT * FROM scoped WHERE sequence::bigint>$3 AND sequence::bigint<=$4
      ORDER BY sequence::bigint LIMIT 21),
    known_like_groups AS (
      SELECT e.post_id,e.bucket FROM inbox_notifications n JOIN post_like_notifications e ON e.id=n.like_notification_id
      WHERE n.owner_id=$1 AND n.id=ANY($5::uuid[])
    )
    SELECT added.*,false AS refreshed FROM added
    UNION ALL
    SELECT q.*,true AS refreshed FROM scoped q WHERE q.id=ANY($5::uuid[])
      OR (q.kind='POST_LIKES' AND EXISTS (
       SELECT 1 FROM known_like_groups g WHERE g.post_id=q.post_id AND g.bucket=q.like_bucket))`,
    [owner,category??null,position,newest,ids]);
   const all=found.rows as (Row&{refreshed:boolean})[];
   const added=all.filter(row=>!row.refreshed).sort((a,b)=>BigInt(a.sequence)<BigInt(b.sequence)?-1:1);
   const items=added.slice(0,20),hasMore=added.length>20;
   const through=hasMore?items[19].sequence:newest;
   return decodeNotificationUpdates({items:items.map(row=>this.#syncDto(row,owner)),
    refreshed:all.filter(row=>row.refreshed).map(row=>this.#syncDto(row,owner)),
    syncCursor:through+'.'+this.#syncSign(owner,unread,through,category),hasMore,
    readThrough:category_sequence+'.'+this.#readSign(owner,category_sequence,selected),categoryUnread:has_unread});
  });
 }
 target(cookie:string|undefined,expected:unknown,value:unknown){const id=this.#id(value);return this.#actor(cookie,expected,async(tx,owner)=>{const found=await tx.query(commentSelect+' WHERE c.id=(SELECT e.comment_id FROM inbox_notifications n JOIN reply_notification_events e ON e.id=n.event_id WHERE n.owner_id=$1 AND n.id=$2) AND EXISTS(SELECT 1 FROM ('+interactionSelect+') current_notification WHERE current_notification.id=$2 AND current_notification.available)',[owner,id]);if(!found.rows.length)return fail(404);return commentDto(found.rows[0] as CommentRow);});}
 change(cookie:string|undefined,expected:unknown,value:unknown,body:unknown,open=false){
  const id=this.#id(value);
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)return fail(400);
  return this.#actor(cookie,expected,async(tx,owner)=>{
   const rows=await tx.query('SELECT * FROM ('+individualRows+') q WHERE q.id=$2',[owner,id]);
   const row=rows.rows[0] as Row|undefined;
   if(!row)return fail(404);
   if(row.kind==='POST_LIKES'&&!row.read_at){
    const receipts=await tx.query(`UPDATE inbox_notifications SET read_at=clock_timestamp()
     WHERE id IN (SELECT id FROM (${likeRows}) q WHERE q.post_id=$2 AND q.like_bucket=$3 AND q.sequence::bigint<=$4
       AND q.read_at IS NULL AND q.available=$5) RETURNING id`,[owner,row.post_id,row.like_bucket,row.sequence,row.available]);
    row.like_count=receipts.rows.length;
   } else {
    await tx.query('UPDATE inbox_notifications SET read_at=COALESCE(read_at,clock_timestamp()) WHERE id=$1 AND owner_id=$2',[id,owner]);
   }
   if(!open)return {...dto(row),unread:false};
   if(!row.available)return decodeNotificationOpen({available:false});
   if(row.kind==='POST_LIKES')return decodeNotificationOpen({available:true,likedPostId:row.post_id});
   if(row.kind==='SYSTEM_POST_APPROVED'||row.kind==='SYSTEM_POST_REJECTED')return decodeNotificationOpen({available:true,ownPostId:row.post_id});
   if(row.activity_id)return decodeNotificationOpen({available:true,eventId:row.activity_id});
   return decodeNotificationOpen(row.recruitment_id?{available:true,recruitmentId:row.recruitment_id}
    :{available:true,postId:row.post_id,commentId:row.comment_id});
  });
 }
}
