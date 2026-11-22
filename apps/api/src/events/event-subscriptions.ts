import {Body,Controller,Get,Header,HttpException,Inject,Param,Put,Req} from '@nestjs/common';
import {decodeCommunityEventSubscriptionInput} from '@lumi/contracts';
import type {CommunityEventReminder,CommunityEventSubscription} from '@lumi/contracts';
import type {FastifyRequest} from 'fastify';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import {eventId} from './event-id.js';

const fail=(status:number):never=>{throw new HttpException('活动订阅请求未完成',status);};
type Row={
  reminder:CommunityEventReminder|null;
  version:number|null;
  can_start:boolean;
  can_end:boolean;
  enabled:boolean;
};
const dto=(row:Row):CommunityEventSubscription=>({reminder:row.reminder,version:row.version??0,
  canRemindBeforeStart:row.can_start,canRemindBeforeEnd:row.can_end,notificationsEnabled:row.enabled});

export class CommunityEventSubscriptionService {
  constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService) {}

  guard(request:FastifyRequest) {
    const {origin,cookie}=request.headers;
    this.auth.authorize(origin,request.headers['x-csrf-token'],cookie);
  }

  private async withEvent<T>(request:FastifyRequest,value:string,task:(tx:DatabaseSqlClient,id:string,user:string)=>Promise<T>) {
    const token=this.auth.readCookie(request.headers.cookie,'lumi_session');
    const first=await this.auth.session(token);
    if (!first) return fail(401);
    if (first.id!==request.headers['x-expected-account']) return fail(412);
    const id=eventId(value);
    return this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[first.id]);
      const current=await this.auth.session(token,tx,true);
      if (!current) return fail(401);
      if (current.id!==first.id) return fail(412);
      const event=await tx.query('SELECT id FROM community_events WHERE id=$1 AND publication IS NOT NULL FOR SHARE',[id]);
      if (!event.rows.length) return fail(404);
      return task(tx,id,current.id);
    });
  }

  private async subscription(tx:DatabaseSqlClient,id:string,user:string) {
    const result=await tx.query(`SELECT s.reminder,s.version,
        (e.cancelled_at IS NULL AND lumi_event_reminder_target(e.publication,'BEFORE_START')>clock_timestamp()) AS can_start,
        (e.cancelled_at IS NULL AND COALESCE(lumi_event_reminder_target(e.publication,'BEFORE_END')>clock_timestamp(),false)) AS can_end,
        (NOT u.notifications_suspended AND COALESCE(p.event_enabled,true)) AS enabled
      FROM community_events e JOIN users u ON u.id=$2
      LEFT JOIN community_event_subscriptions s ON s.event_id=e.id AND s.user_id=u.id
      LEFT JOIN notification_preferences p ON p.owner_id=u.id WHERE e.id=$1`,[id,user]);
    return dto(result.rows[0] as Row);
  }

  read(request:FastifyRequest,value:string) {
    return this.withEvent(request,value,(tx,id,user)=>this.subscription(tx,id,user));
  }

  change(request:FastifyRequest,value:string,body:unknown) {
    return this.withEvent(request,value,async(tx,id,user)=>{
      let input:ReturnType<typeof decodeCommunityEventSubscriptionInput>;
      try {input=decodeCommunityEventSubscriptionInput(body);} catch {return fail(400);}
      const current=await this.subscription(tx,id,user);
      const same=input.reminder===current.reminder;
      if (same && (current.version===input.expectedVersion || current.version===input.expectedVersion+1)) return current;
      if (current.version!==input.expectedVersion || current.version===2147483647) return fail(409);
      if ((input.reminder==='BEFORE_START'&&!current.canRemindBeforeStart) ||
          (input.reminder==='BEFORE_END'&&!current.canRemindBeforeEnd)) return fail(409);
      await tx.query(`INSERT INTO community_event_subscriptions(event_id,user_id,reminder,event_version,target_at,version)
        SELECT id,$2,$3,published_version,lumi_event_reminder_target(publication,$3),1 FROM community_events WHERE id=$1
        ON CONFLICT (event_id,user_id) DO UPDATE SET reminder=EXCLUDED.reminder,event_version=EXCLUDED.event_version,
          target_at=EXCLUDED.target_at,version=community_event_subscriptions.version+1`,[id,user,input.reminder]);
      return this.subscription(tx,id,user);
    });
  }
}

@Controller('events/:id/subscription')
export class CommunityEventSubscriptionController {
  constructor(@Inject(CommunityEventSubscriptionService) private readonly service:CommunityEventSubscriptionService) {}

  @Get()
  @Header('Cache-Control','private, no-store')
  read(@Req() request:FastifyRequest,@Param('id') id:string) {return this.service.read(request,id);}

  @Put()
  @Header('Cache-Control','private, no-store')
  change(@Req() request:FastifyRequest,@Param('id') id:string,@Body() body:unknown) {
    this.service.guard(request);
    return this.service.change(request,id,body);
  }
}
