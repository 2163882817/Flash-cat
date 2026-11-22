import {Body,Controller,Get,Header,HttpCode,HttpException,Inject,Module,Param,Post,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import {decodeCommentDecision,decodeObjectId} from '@lumi/contracts';
import type {RecruitmentMessageReview,RecruitmentMessageStatus} from '@lumi/contracts';
import type {FastifyRequest} from 'fastify';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import {recruitmentMessageCursor} from '../recruitments/collaboration.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';

const fail=(status:number):never=>{throw new HttpException('招募留言审核未完成',status);};
type Row={id:string;recruitment_id:string;author_id:string;title:string;body:string;sequence:string;
  status:RecruitmentMessageStatus;version:number;created_at:Date};
function review(row:Row):RecruitmentMessageReview {
  return {id:row.id,recruitmentId:row.recruitment_id,title:row.title,body:row.body,status:row.status,
    version:row.version,createdAt:new Date(row.created_at).toISOString()};
}
const select=`SELECT m.*,m.sequence::text AS sequence,r.title FROM recruitment_messages m JOIN recruitments r ON r.id=m.recruitment_id`;

export class AdminRecruitmentMessageService {
  constructor(private readonly db:AuthDatabase,private readonly auth:AdminAuthService) {}

  guard(request:FastifyRequest) {
    const headers=request.headers;
    this.auth.authorize(headers.origin,headers['x-csrf-token'],headers.cookie);
  }

  private async expectedAdmin(tx:DatabaseSqlClient,adminId:string,expected:unknown) {
    const result=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[adminId]);
    if (!expected || (result.rows[0] as {login_name:string}|undefined)?.login_name!==expected) return fail(412);
  }

  list(request:FastifyRequest,state:unknown,after:unknown) {
    const status=state??'PENDING_REVIEW';
    if (status!=='PENDING_REVIEW' && status!=='PUBLISHED') return fail(400);
    const cursor=recruitmentMessageCursor(after);
    return this.auth.withPermission(this.auth.readCookie(request.headers.cookie),'REVIEW_POSTS',[],async(tx,permit)=>{
      await this.expectedAdmin(tx,permit.adminId,request.headers['x-expected-admin']);
      const result=await tx.query(select+` WHERE m.status=$1 AND ($2::bigint IS NULL OR m.sequence>$2)
        AND ($1<>'PENDING_REVIEW' OR r.closed_at IS NULL) ORDER BY m.sequence LIMIT 21`,[status,cursor]);
      const rows=result.rows as Row[];
      return {items:rows.slice(0,20).map(review),nextCursor:rows.length>20?rows[19].sequence:null};
    },request.id);
  }

  async decide(request:FastifyRequest,value:unknown,action:string,body:unknown) {
    const token=this.auth.readCookie(request.headers.cookie);
    await this.auth.requirePermission(token,'REVIEW_POSTS',undefined,request.id);
    if (action!=='approve' && action!=='reject' && action!=='hide') return fail(400);
    let id:string,input:ReturnType<typeof decodeCommentDecision>;
    try {id=decodeObjectId(value);input=decodeCommentDecision(body);} catch {return fail(400);}
    const hints=await this.db.query(`SELECT m.author_id,m.recruitment_id,r.author_id AS host_id
      FROM recruitment_messages m JOIN recruitments r ON r.id=m.recruitment_id WHERE m.id=$1`,[id]);
    const hint=hints.rows[0] as {author_id:string;recruitment_id:string;host_id:string}|undefined;
    if (!hint) return fail(404);
    return this.auth.withPermission(token,'REVIEW_POSTS',[hint.author_id,hint.host_id],async(tx,permit)=>{
      await this.expectedAdmin(tx,permit.adminId,request.headers['x-expected-admin']);
      if (permit.userId===hint.author_id) return fail(403);
      const recruitment=await tx.query('SELECT closed_at FROM recruitments WHERE id=$1 FOR UPDATE',[hint.recruitment_id]);
      const found=await tx.query(select+' WHERE m.id=$1 FOR UPDATE OF m',[id]);
      const row=found.rows[0] as Row|undefined;
      if (!row) return fail(404);
      if (row.version!==input.expectedVersion || row.status!==(action==='hide'?'PUBLISHED':'PENDING_REVIEW')) return fail(409);
      if (action==='approve' && (recruitment.rows[0] as {closed_at:Date|null}).closed_at) return fail(409);
      const status=action==='approve'?'PUBLISHED':action==='reject'?'REJECTED':'HIDDEN';
      await tx.query('UPDATE recruitment_messages SET status=$2,decision_reason=$3,version=version+1 WHERE id=$1',[id,status,input.reason]);
      await audit(tx,permit.adminId,permit.userId,'RECRUITMENT_MESSAGE_REVIEWED','SUCCESS',
        '招募留言 '+id+' '+action,request.id,{published:row.status==='PUBLISHED'},{published:status==='PUBLISHED'});
      return review({...row,status,version:row.version+1});
    },request.id);
  }
}

@Controller('recruitment-message-reviews')
class AdminRecruitmentMessageController {
  constructor(@Inject(AdminRecruitmentMessageService) private readonly service:AdminRecruitmentMessageService) {}

  @Get()
  @Header('Cache-Control','private, no-store')
  list(@Req()request:FastifyRequest,@Query('state')state:unknown,@Query('after')after:unknown) {
    return this.service.list(request,state,after);
  }

  @Post(':id/:action')
  @Header('Cache-Control','private, no-store')
  @HttpCode(200)
  decide(@Req()request:FastifyRequest,@Param('id')id:string,@Param('action')action:string,@Body()body:unknown) {
    this.service.guard(request);
    return this.service.decide(request,id,action,body);
  }
}

@Module({})
export class AdminRecruitmentMessageModule {
  static configure(service?:AdminRecruitmentMessageService):DynamicModule {
    return {module:AdminRecruitmentMessageModule,controllers:service?[AdminRecruitmentMessageController]:[],
      providers:service?[{provide:AdminRecruitmentMessageService,useValue:service}]:[]};
  }
}
