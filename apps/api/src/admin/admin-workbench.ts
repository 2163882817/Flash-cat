import {Controller,Get,Header,HttpException,Inject,Module,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import {decodeAdminWorkbench} from '@lumi/contracts';
import type {AdminWorkbenchQueue} from '@lumi/contracts';
import type {FastifyRequest} from 'fastify';
import {adminLoginName,AdminAuthService} from './admin-service.js';

const active="u.status='ACTIVE' AND u.deleted_at IS NULL";
const openCases="status IN ('SUBMITTED','PROCESSING')";
const failing="state='PENDING' AND last_error IS NOT NULL";
const queues:Record<AdminWorkbenchQueue,{scope:'profile'|'operations'|'catalog';source:string}>={
  postReviews:{scope:'operations',source:`post_review_cases c JOIN posts p ON p.id=c.post_id
    JOIN users u ON u.id=p.author_id WHERE c.state='PENDING_REVIEW' AND p.status<>'DELETED'
    AND c.revision_no IN (p.revision,p.published_revision) AND ${active}`},
  commentReviews:{scope:'operations',source:"comments WHERE status='PENDING_REVIEW'"},
  profileReviews:{scope:'profile',source:`profile_revisions r JOIN profiles p ON p.user_id=r.user_id
    WHERE r.status='PENDING_REVIEW'`},
  lineupReviews:{scope:'operations',source:`lineup_revisions r JOIN lineups l ON l.id=r.lineup_id
    JOIN users u ON u.id=l.author_id LEFT JOIN lineup_review_decisions d ON d.revision_id=r.id
    WHERE d.revision_id IS NULL AND ${active}`},
  recruitmentMessageReviews:{scope:'operations',source:`recruitment_messages m JOIN recruitments r ON r.id=m.recruitment_id
    WHERE m.status='PENDING_REVIEW' AND r.closed_at IS NULL`},
  postReports:{scope:'operations',source:`post_report_cases WHERE ${openCases}`},
  commentReports:{scope:'operations',source:`comment_report_cases WHERE ${openCases}`},
  commentAppeals:{scope:'operations',source:`comment_appeals WHERE ${openCases}`},
  catalogReviews:{scope:'catalog',source:`catalog_edit_submissions s
    WHERE s.version=(SELECT max(latest.version) FROM catalog_edit_submissions latest WHERE latest.entry_id=s.entry_id)
    AND NOT EXISTS(SELECT 1 FROM catalog_edit_reviews r WHERE r.submission_id=s.id)`},
  catalogCorrections:{scope:'catalog',source:"catalog_correction_cases WHERE state IN ('SUBMITTED','NEEDS_INFO')"},
  endedEvents:{scope:'operations',source:`community_events WHERE publication IS NOT NULL AND cancelled_at IS NULL
    AND (publication->>'endsAt')::timestamptz<=statement_timestamp()`},
  publicationFailures:{scope:'operations',source:`outbox_events WHERE ${failing}`},
  interactionNotificationFailures:{scope:'operations',source:`reply_notification_events WHERE ${failing}`},
  recruitmentNotificationFailures:{scope:'operations',source:`recruitment_notification_events WHERE ${failing}`},
  searchFailures:{scope:'operations',source:'search_index_objects WHERE last_error IS NOT NULL'},
};

export class AdminWorkbenchService {
  constructor(private readonly auth:AdminAuthService,private readonly available:readonly AdminWorkbenchQueue[]) {}

  read(cookie:string|undefined,expected:unknown,requestId?:string) {
    const login=adminLoginName(expected);
    return this.auth.withPermission(this.auth.readCookie(cookie),'REVIEW_PROFILE',[],async(tx,permit)=>{
      const identity=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);
      if ((identity.rows[0] as {login_name:string}|undefined)?.login_name!==login) {
        throw new HttpException('后台登录身份已变化',412);
      }
      const roles=permit.roles.filter(role=>role.scope==='GLOBAL').map(role=>role.code);
      const canOperate=roles.includes('OPERATOR')||roles.includes('SUPER_ADMIN');
      const canCatalog=roles.includes('DATA_EDITOR')||roles.includes('SUPER_ADMIN');
      const scoped=this.available.filter(key=>{
        const scope=queues[key].scope;
        return scope==='profile'||(scope==='operations'?canOperate:canCatalog);
      });
      const pairs=scoped.map(key=>`'${key}',(SELECT count(*) FROM ${queues[key].source})`).join(',');
      const result=await tx.query(`SELECT statement_timestamp() AS captured_at,jsonb_build_object(${pairs}) AS counts`,[]);
      const row=result.rows[0] as {captured_at:Date|string;counts:unknown};
      return decodeAdminWorkbench({capturedAt:new Date(row.captured_at).toISOString(),counts:row.counts});
    },requestId);
  }
}

@Controller('workbench')
class WorkbenchController {
  constructor(@Inject(AdminWorkbenchService) private readonly service:AdminWorkbenchService) {}

  @Get()
  @Header('Cache-Control','private, no-store')
  read(@Req() request:FastifyRequest) {
    return this.service.read(request.headers.cookie,request.headers['x-expected-admin'],request.id);
  }
}

@Module({})
export class AdminWorkbenchModule {
  static configure(auth?:AdminAuthService,available:readonly AdminWorkbenchQueue[]=[]):DynamicModule {
    return auth ? {module:AdminWorkbenchModule,controllers:[WorkbenchController],
      providers:[{provide:AdminWorkbenchService,useValue:new AdminWorkbenchService(auth,available)}]}
      : {module:AdminWorkbenchModule};
  }
}
