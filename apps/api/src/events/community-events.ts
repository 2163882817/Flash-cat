import {Controller,Get,Header,HttpException,Inject,Module,Param,Query} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import {decodeCommunityEventState} from '@lumi/contracts';
import type {CommunityEventInput,CommunityEventState,PublicCommunityEvent,PublicCommunityEventPage} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import {eventId} from './event-id.js';
import {CommunityEventSubscriptionController,CommunityEventSubscriptionService} from './event-subscriptions.js';

type PublicRow = {
  id:string;
  publication:CommunityEventInput;
  published_version:number;
  state:CommunityEventState;
  cancellation_reason:string|null;
};

function publicEvent(row:PublicRow):PublicCommunityEvent {
  return {...row.publication,id:row.id,version:row.published_version,state:row.state,
    ...(row.cancellation_reason===null?{}:{cancellationReason:row.cancellation_reason})};
}

const startsAt = "(publication->>'startsAt')::timestamptz";
const select = `SELECT id,publication,published_version,cancellation_reason,${startsAt} AS starts_at,
  CASE WHEN cancelled_at IS NOT NULL THEN 'CANCELLED'
    WHEN ${startsAt}>statement_timestamp() THEN 'UPCOMING'
    WHEN (publication->>'endsAt')::timestamptz<=statement_timestamp() THEN 'ENDED'
    ELSE 'ONGOING' END AS state
  FROM community_events WHERE publication IS NOT NULL`;

export class CommunityEventService {
  constructor(private readonly db:DatabaseSqlClient) {}

  async list(after:unknown,state:unknown):Promise<PublicCommunityEventPage> {
    const cursor=after===undefined?null:eventId(after);
    let selected:CommunityEventState|undefined;
    if (state!==undefined) {
      try {selected=decodeCommunityEventState(state);} catch {throw new HttpException('活动状态无效',400);}
    }
    const direction=selected==='UPCOMING'?'ASC':'DESC';
    const comparator=selected==='UPCOMING'?'>':'<';
    const result=selected===undefined
      ? await this.db.query(select+' AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 21',[cursor])
      : await this.db.query(`WITH public_events AS (${select})
          SELECT id,publication,published_version,state,cancellation_reason FROM public_events
          WHERE state=$2 AND ($1::uuid IS NULL OR (starts_at,id) ${comparator}
            (SELECT starts_at,id FROM public_events WHERE id=$1))
          ORDER BY starts_at ${direction},id ${direction} LIMIT 21`,[cursor,selected]);
    const rows=result.rows as PublicRow[];
    return {items:rows.slice(0,20).map(publicEvent),nextCursor:rows.length>20?rows[19].id:null};
  }

  async read(value:string) {
    const result=await this.db.query(select+' AND id=$1',[eventId(value)]);
    const row=result.rows[0] as PublicRow|undefined;
    if (!row) throw new HttpException('活动暂不可用',404);
    return publicEvent(row);
  }
}

@Controller('events')
class CommunityEventController {
  constructor(@Inject(CommunityEventService) private readonly service:CommunityEventService) {}

  @Get()
  @Header('Cache-Control','no-store')
  list(@Query('after') after:unknown,@Query('state') state:unknown) {return this.service.list(after,state);}

  @Get(':id')
  @Header('Cache-Control','no-store')
  read(@Param('id') id:string) {return this.service.read(id);}
}

@Module({})
export class CommunityEventModule {
  static configure(service?:CommunityEventService,subscriptions?:CommunityEventSubscriptionService):DynamicModule {
    return {module:CommunityEventModule,controllers:[
      ...(service?[CommunityEventController]:[]),...(subscriptions?[CommunityEventSubscriptionController]:[])],
      providers:[...(service?[{provide:CommunityEventService,useValue:service}]:[]),
        ...(subscriptions?[{provide:CommunityEventSubscriptionService,useValue:subscriptions}]:[])]};
  }
}
