import {Body,Controller,Get,Header,HttpCode,HttpException,Inject,Module,Param,Post,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import {decodeCommunityEventCancellation,decodeCommunityEventInput} from '@lumi/contracts';
import type {AdminCommunityEvent,CommunityEventInput} from '@lumi/contracts';
import type {FastifyRequest} from 'fastify';
import type {DatabaseSqlClient} from '@lumi/database';
import {eventId} from '../events/event-id.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';

const fail=(status:number,message='活动运营请求未完成'):never=>{throw new HttpException(message,status);};
type Row={id:string;draft:CommunityEventInput;version:number;published_version:number|null;published_at:Date|null;
  cancelled_at:Date|null;cancellation_reason:string|null};
const columns='id,draft,version,published_version,published_at,cancelled_at,cancellation_reason';

function event(row:Row):AdminCommunityEvent {
  return {id:row.id,draft:row.draft,version:row.version,publishedVersion:row.published_version,
    publishedAt:row.published_at===null?null:new Date(row.published_at).toISOString(),
    ...(row.cancelled_at && row.cancellation_reason ? {cancelledAt:new Date(row.cancelled_at).toISOString(),
      cancellationReason:row.cancellation_reason} : {})};
}

function operation(body:unknown,save:boolean) {
  if (!body || typeof body!=='object' || Array.isArray(body)) return fail(400);
  const row=body as Record<string,unknown>;
  const version=row.expectedVersion;
  if (typeof version!=='number' || !Number.isSafeInteger(version) || version<(save?0:1) || version>=2147483647 ||
    Object.keys(row).length!==(save?2:1) || (save && !Object.hasOwn(row,'draft'))) return fail(400);
  return {version,draft:row.draft};
}

export class AdminCommunityEventService {
  constructor(private readonly auth:AdminAuthService) {}

  guard(request:FastifyRequest) {
    const {origin,cookie}=request.headers;
    this.auth.authorize(origin,request.headers['x-csrf-token'],cookie);
  }

  private run<T>(request:FastifyRequest,task:(tx:DatabaseSqlClient,permit:{adminId:string;userId:string})=>Promise<T>) {
    return this.auth.withPermission(this.auth.readCookie(request.headers.cookie),'MANAGE_EVENTS',[],async(tx,permit)=>{
      const result=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);
      const login=(result.rows[0] as {login_name:string}|undefined)?.login_name;
      if (!login || login!==request.headers['x-expected-admin']) return fail(412);
      return task(tx,permit);
    },request.id);
  }

  list(request:FastifyRequest,after:unknown) {
    return this.run(request,async tx=>{
      const result=await tx.query(`SELECT ${columns} FROM community_events
        WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 21`,[after===undefined?null:eventId(after)]);
      const rows=result.rows as Row[];
      return {items:rows.slice(0,20).map(event),nextCursor:rows.length>20?rows[19].id:null};
    });
  }

  save(request:FastifyRequest,value:string,body:unknown) {
    return this.run(request,async(tx,permit)=>{
      const id=eventId(value);
      const {version,draft}=operation(body,true);
      let input:CommunityEventInput;
      try {input=decodeCommunityEventInput(draft);} catch {return fail(400,'请核对活动来源、范围和时间');}
      const clock=await tx.query('SELECT statement_timestamp() >= $1::timestamptz AS valid',[input.checkedAt]);
      if (!(clock.rows[0] as {valid:boolean}).valid) return fail(400,'核对时间不能晚于当前时间');
      const stored=JSON.stringify(input);
      const result=version===0
        ? await tx.query(`INSERT INTO community_events(id,draft) VALUES ($1,$2::jsonb)
            ON CONFLICT (id) DO NOTHING RETURNING ${columns}`,[id,stored])
        : await tx.query(`UPDATE community_events SET draft=$2::jsonb,version=version+1
            WHERE id=$1 AND version=$3 AND cancelled_at IS NULL AND draft<>$2::jsonb RETURNING ${columns}`,[id,stored,version]);
      const row=result.rows[0] as Row|undefined;
      if (!row) {
        const found=await tx.query(`SELECT ${columns},draft=$2::jsonb AS matches FROM community_events WHERE id=$1`,[id,stored]);
        const current=found.rows[0] as (Row&{matches:boolean})|undefined;
        if (!current) return fail(404);
        if (current.cancelled_at) return fail(409);
        if (current.matches && (current.version===version || current.version===version+1)) return event(current);
        return fail(409);
      }
      await audit(tx,permit.adminId,permit.userId,'COMMUNITY_EVENT_DRAFT_SAVED','SUCCESS',
        `保存活动草稿 ${id} 版本 ${row.version}`,request.id);
      return event(row);
    });
  }

  publish(request:FastifyRequest,value:string,body:unknown) {
    return this.run(request,async(tx,permit)=>{
      const id=eventId(value);
      const {version}=operation(body,false);
      const found=await tx.query(`SELECT ${columns} FROM community_events WHERE id=$1 FOR UPDATE`,[id]);
      const current=found.rows[0] as Row|undefined;
      if (!current) return fail(404);
      if (current.version!==version || current.cancelled_at) return fail(409);
      if (current.published_version===version) return event(current);
      const result=await tx.query(`UPDATE community_events SET publication=draft,published_version=version,
        published_at=statement_timestamp() WHERE id=$1 RETURNING ${columns}`,[id]);
      await tx.query(`UPDATE community_event_subscriptions SET event_version=$2,
        target_at=lumi_event_reminder_target((SELECT publication FROM community_events WHERE id=$1),reminder)
        WHERE event_id=$1 AND reminder IS NOT NULL`,[id,version]);
      await audit(tx,permit.adminId,permit.userId,'COMMUNITY_EVENT_PUBLISHED','SUCCESS',
        `发布活动 ${id} 版本 ${version}`,request.id,{published:current.published_version!==null},{published:true});
      return event(result.rows[0] as Row);
    });
  }

  cancel(request:FastifyRequest,value:string,body:unknown) {
    return this.run(request,async(tx,permit)=>{
      const id=eventId(value);
      if (!body || typeof body!=='object' || Array.isArray(body)) return fail(400);
      const input=body as Record<string,unknown>;
      if (Object.keys(input).length!==2) return fail(400);
      const {version}=operation({expectedVersion:input.expectedVersion},false);
      let reason:string;
      try {reason=decodeCommunityEventCancellation(input.reason);} catch {return fail(400);}
      const found=await tx.query(`SELECT ${columns} FROM community_events WHERE id=$1 FOR UPDATE`,[id]);
      const current=found.rows[0] as Row|undefined;
      if (!current) return fail(404);
      if (current.cancelled_at && current.version===version+1 && current.cancellation_reason===reason) return event(current);
      if (current.cancelled_at || current.published_version===null || current.version!==version) return fail(409);
      const result=await tx.query(`UPDATE community_events SET cancelled_at=statement_timestamp(),
        cancellation_reason=$2,version=version+1,published_version=version+1 WHERE id=$1 RETURNING ${columns}`,[id,reason]);
      await audit(tx,permit.adminId,permit.userId,'COMMUNITY_EVENT_CANCELLED','SUCCESS',
        `取消活动 ${id} 版本 ${version+1}`,request.id,{cancelled:false},{cancelled:true});
      return event(result.rows[0] as Row);
    });
  }
}

@Controller('events')
class AdminCommunityEventController {
  constructor(@Inject(AdminCommunityEventService) private readonly service:AdminCommunityEventService) {}

  @Get()
  @Header('Cache-Control','private, no-store')
  list(@Req() request:FastifyRequest,@Query('after') after:unknown) {return this.service.list(request,after);}

  @Post(':id/draft')
  @Header('Cache-Control','private, no-store')
  @HttpCode(200)
  save(@Req() request:FastifyRequest,@Param('id') id:string,@Body() body:unknown) {
    this.service.guard(request);
    return this.service.save(request,id,body);
  }

  @Post(':id/publish')
  @Header('Cache-Control','private, no-store')
  @HttpCode(200)
  publish(@Req() request:FastifyRequest,@Param('id') id:string,@Body() body:unknown) {
    this.service.guard(request);
    return this.service.publish(request,id,body);
  }

  @Post(':id/cancel')
  @Header('Cache-Control','private, no-store')
  @HttpCode(200)
  cancel(@Req() request:FastifyRequest,@Param('id') id:string,@Body() body:unknown) {
    this.service.guard(request);
    return this.service.cancel(request,id,body);
  }
}

@Module({})
export class AdminCommunityEventModule {
  static configure(auth?:AdminAuthService):DynamicModule {
    return {module:AdminCommunityEventModule,controllers:auth?[AdminCommunityEventController]:[],
      providers:auth?[{provide:AdminCommunityEventService,useValue:new AdminCommunityEventService(auth)}]:[]};
  }
}
