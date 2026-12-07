import type {AdminWorkbenchQueue} from '@lumi/contracts';
import {AdminWorkbenchModule} from './admin-workbench.js';
import {AdminMetricsModule} from './admin-metrics.js';
import {AdminLineupReviewModule} from './admin-lineup-review.js';
import type {AdminLineupReviewService} from './admin-lineup-review.js';
import {AdminReportService} from './admin-report.service.js';
import {Body,Controller,Get,HttpCode,Inject,Module,Param,Post,Query,Req,Res} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyReply,FastifyRequest} from 'fastify';
import {AdminAuthService} from './admin-service.js';
import {AdminProfileReviewService} from './admin-profile-review.js';
import {AdminPostReviewService} from './admin-post-review.js';
@Controller('auth')class AdminController{
  constructor(@Inject(AdminAuthService)private readonly service:AdminAuthService){}
  private guard(request:FastifyRequest){this.service.authorize(request.headers.origin,request.headers['x-csrf-token'],request.headers.cookie);}
  @Get('config')config(@Res({passthrough:true})reply:FastifyReply){const value=this.service.configuration();reply.header('Set-Cookie',this.service.cookie('lumi_admin_csrf',value.csrfToken,3600));return value;}
  @Post('login')@HttpCode(200)async login(@Body()body:unknown,@Req()request:FastifyRequest,@Res({passthrough:true})reply:FastifyReply){this.guard(request);const result=await this.service.login(body,request.ip,request.id);reply.header('Set-Cookie',this.service.cookie('lumi_admin_session',result.credential,result.maxAge));return {authenticated:true,identity:result.identity};}
  @Get('session')async session(@Req()request:FastifyRequest,@Res({passthrough:true})reply:FastifyReply){const result=await this.service.status(this.service.readCookie(request.headers.cookie));if(!result.authenticated)reply.header('Set-Cookie',this.service.cookie('lumi_admin_session','',0));return result;}
  @Post('logout')@HttpCode(200)async logout(@Req()request:FastifyRequest,@Res({passthrough:true})reply:FastifyReply){this.guard(request);const result=await this.service.logout(this.service.readCookie(request.headers.cookie),request.id);reply.header('Set-Cookie',this.service.cookie('lumi_admin_session','',0));return result;}
  @Post('reauthenticate')@HttpCode(200)async reauth(@Body()body:unknown,@Req()request:FastifyRequest,@Res({passthrough:true})reply:FastifyReply){this.guard(request);const result=await this.service.reauthenticate(this.service.readCookie(request.headers.cookie),body,request.ip,request.id);reply.header('Set-Cookie',this.service.cookie('lumi_admin_session',result.credential,result.maxAge));return {authenticated:true,identity:result.identity};}
  @Get('audit')audit(@Req()request:FastifyRequest,@Query()query:Record<string,unknown>){if(Object.keys(query).some(key=>key!=='cursor'))throw Object.assign(new Error('后台请求参数无效'),{statusCode:400});return this.service.ownAudit(this.service.readCookie(request.headers.cookie),query.cursor);}
}
@Controller('profile-reviews')class ProfileReviewController{
  constructor(@Inject(AdminProfileReviewService)private readonly reviews:AdminProfileReviewService){}
  private guard(request:FastifyRequest){this.reviews.guard(request.headers.origin,request.headers['x-csrf-token'],request.headers.cookie);}
  @Get()list(@Req()request:FastifyRequest,@Query()query:Record<string,unknown>){if(Object.keys(query).some(key=>key!=='cursor'))throw Object.assign(new Error('后台请求参数无效'),{statusCode:400});return this.reviews.list(request.headers.cookie,query.cursor);}
  @Get(':id/avatar/:variant')
  async avatar(@Req()request:FastifyRequest,@Param('id')id:string,@Param('variant')variant:string,@Res()reply:FastifyReply){
    const bytes=await this.reviews.avatar(request.headers.cookie,id,variant);
    return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);
  }
  @Post(':id/approve')@HttpCode(200)approve(@Req()request:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.guard(request);return this.reviews.decide(request.headers.cookie,id,'approve',body,request.id);}
  @Post(':id/reject')@HttpCode(200)reject(@Req()request:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.guard(request);return this.reviews.decide(request.headers.cookie,id,'reject',body,request.id);}
}
@Controller()class DisabledAdminController{
  @Get('auth/config')config(){return {enabled:false};}
  @Get('profile-reviews')reviews(){return {enabled:false};}
}
@Controller('post-reviews')class PostReviewController{
  constructor(@Inject(AdminPostReviewService)private readonly reviews:AdminPostReviewService){}
  @Get()list(@Req()request:FastifyRequest,@Query()query:Record<string,unknown>){return this.reviews.list(request.headers.cookie,request.headers['x-expected-admin'],query);}
  @Post(':id/:action')@HttpCode(200)decide(@Req()request:FastifyRequest,@Param('id')id:string,@Param('action')action:string,@Body()body:unknown){this.reviews.guard(request.headers.origin,request.headers['x-csrf-token'],request.headers.cookie);return this.reviews.decide(request.headers.cookie,request.headers['x-expected-admin'],id,action,body,request.id);}
  @Get(':id/images/:position')async images(@Req()request:FastifyRequest,@Param('id')id:string,@Param('position')position:string,@Res()reply:FastifyReply){const bytes=await this.reviews.preview(request.headers.cookie,request.headers['x-expected-admin'],id,position);return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);}
  @Get(':id/image')async image(@Req()request:FastifyRequest,@Param('id')id:string,@Res()reply:FastifyReply){const bytes=await this.reviews.preview(request.headers.cookie,request.headers['x-expected-admin'],id);return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);}
}
@Controller('reports')class ReportController{
 constructor(@Inject(AdminReportService)private readonly reports:AdminReportService){}
 @Get()list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.reports.list(r.headers.cookie,r.headers['x-expected-admin'],query);}
 @Post(':id/decide')@HttpCode(200)decide(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.reports.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.reports.decide(r.headers.cookie,r.headers['x-expected-admin'],id,body,r.id);}
}
@Controller()class AdminHealthController{@Get('health/live')live(){return {status:'ok'};}}
@Controller('recommendation')class RecommendationController {
 constructor(@Inject(AdminRecommendationService)private readonly rules:AdminRecommendationService){}
 @Get()read(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){if(Object.keys(query).length)throw Object.assign(new Error('推荐参数无效'),{statusCode:400});return this.rules.read(r.headers.cookie,r.headers['x-expected-admin']);}
 @Get('preview/:id')preview(@Req()r:FastifyRequest,@Param('id')id:string){return this.rules.preview(r.headers.cookie,r.headers['x-expected-admin'],id);}
 @Post()@HttpCode(200)save(@Req()r:FastifyRequest,@Body()body:unknown){this.rules.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.rules.save(r.headers.cookie,r.headers['x-expected-admin'],body,r.id);}
}
@Controller('comment-reviews')class CommentReviewController {
 constructor(@Inject(AdminCommentService)private readonly service:AdminCommentService){}
 @Get(':id/images/:position')async image(@Req()r:FastifyRequest,@Param('id')id:string,@Param('position')position:string,@Res()reply:FastifyReply){const bytes=await this.service.image(r.headers.cookie,r.headers['x-expected-admin'],id,position);return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);}
 @Get()list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-admin'],query);}
 @Post(':id/:action')@HttpCode(200)decide(@Req()r:FastifyRequest,@Param('id')id:string,@Param('action')action:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.decide(r.headers.cookie,r.headers['x-expected-admin'],id,action,body,r.id);}
}
@Controller('comment-report-cases')class CommentReportCaseController {
 constructor(@Inject(AdminCommentReportService)private readonly service:AdminCommentReportService){}
 @Get()list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-admin'],query);}
 @Post(':id/decide')@HttpCode(200)decide(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.decide(r.headers.cookie,r.headers['x-expected-admin'],id,body,r.id);}
}
@Controller('lineup-report-cases')class LineupReportCaseController {
 constructor(@Inject(AdminLineupReportService)private readonly service:AdminLineupReportService){}
 @Get()list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-admin'],query);}
 @Post(':id/decide')@HttpCode(200)decide(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.decide(r.headers.cookie,r.headers['x-expected-admin'],id,body,r.id);}
}
@Controller('profile-report-cases')class ProfileReportCaseController {
 constructor(@Inject(AdminProfileReportService)private readonly service:AdminProfileReportService){}
 @Get()list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-admin'],query);}
 @Post(':id/decide')@HttpCode(200)decide(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.decide(r.headers.cookie,r.headers['x-expected-admin'],id,body,r.id);}
}
@Controller('comment-appeals')class CommentAppealReviewController {
 constructor(@Inject(AdminCommentAppealService)private readonly service:AdminCommentAppealService){}
 @Get(':id/images/:position')async image(@Req()r:FastifyRequest,@Param('id')id:string,@Param('position')position:string,@Res()reply:FastifyReply){const bytes=await this.service.image(r.headers.cookie,r.headers['x-expected-admin'],id,position);return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);}
 @Get()list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-admin'],query);}
 @Post(':id/decide')@HttpCode(200)decide(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.decide(r.headers.cookie,r.headers['x-expected-admin'],id,body,r.id);}
}
@Module({})export class AdminModule{static configure(service?:AdminAuthService,reviews?:AdminProfileReviewService,posts?:AdminPostReviewService,reports?:AdminReportService,recommendations?:AdminRecommendationService,comments?:AdminCommentService,commentReports?:AdminCommentReportService,appeals?:AdminCommentAppealService,catalog?:AdminCatalogService,catalogReviews?:AdminCatalogReviewService,catalogCorrections?:AdminCatalogCorrectionService,lineupReviews?:AdminLineupReviewService,lineupReports?:AdminLineupReportService,profileReports?:AdminProfileReportService,users?:AdminUserService):DynamicModule{
  const controllers=service&&reviews?[AdminController,ProfileReviewController,AdminHealthController]:service?[AdminController,AdminHealthController]:[DisabledAdminController,AdminHealthController];
  const queues:AdminWorkbenchQueue[]=['endedEvents'];
  if(reviews)queues.push('profileReviews');
  if(posts)queues.push('postReviews','publicationFailures','searchFailures');
  if(reports)queues.push('postReports');
  if(comments)queues.push('commentReviews','interactionNotificationFailures');
  if(commentReports)queues.push('commentReports');
  if(lineupReports)queues.push('lineupReports');
  if(profileReports)queues.push('profileReports');
  if(appeals)queues.push('commentAppeals');
  if(catalog&&catalogReviews)queues.push('catalogReviews');
  if(catalog&&catalogCorrections)queues.push('catalogCorrections');
  if(lineupReviews)queues.push('lineupReviews');
  return {module:AdminModule,imports:[AdminWorkbenchModule.configure(service,queues),AdminMetricsModule.configure(service),AdminUsersModule.configure(service?users:undefined),AdminCommunityEventModule.configure(service),AdminLineupReviewModule.configure(service?lineupReviews:undefined),AdminCatalogModule.configure(service?catalog:undefined,service&&catalog?new AdminCatalogEditService(service):undefined,service&&catalog?catalogReviews:undefined,service&&catalog?new AdminCatalogPublicationService(service):undefined,service&&catalog?catalogCorrections:undefined)],controllers:[...controllers,...service&&posts?[PostReviewController]:[],...service&&reports?[ReportController]:[],...service&&recommendations?[RecommendationController]:[],...service&&comments?[CommentReviewController]:[],...service&&commentReports?[CommentReportCaseController]:[],...service&&lineupReports?[LineupReportCaseController]:[],...service&&profileReports?[ProfileReportCaseController]:[],...service&&appeals?[CommentAppealReviewController]:[]],providers:[...service?[{provide:AdminAuthService,useValue:service}]:[],...reviews?[{provide:AdminProfileReviewService,useValue:reviews}]:[],...posts?[{provide:AdminPostReviewService,useValue:posts}]:[],...reports?[{provide:AdminReportService,useValue:reports}]:[],...recommendations?[{provide:AdminRecommendationService,useValue:recommendations}]:[],...comments?[{provide:AdminCommentService,useValue:comments}]:[],...commentReports?[{provide:AdminCommentReportService,useValue:commentReports}]:[],...lineupReports?[{provide:AdminLineupReportService,useValue:lineupReports}]:[],...profileReports?[{provide:AdminProfileReportService,useValue:profileReports}]:[],...appeals?[{provide:AdminCommentAppealService,useValue:appeals}]:[]]};
}}
import {AdminRecommendationService} from './admin-recommendation.js';
import {AdminCommentService} from './admin-comments.js';
import {AdminCommentReportService} from './admin-comment-reports.js';
import {AdminLineupReportService} from './admin-lineup-reports.js';
import {AdminProfileReportService} from './admin-profile-reports.js';
import {AdminUsersModule, AdminUserService} from './admin-users.js';
import {AdminCommentAppealService} from './admin-comment-appeals.js';

import {AdminCatalogModule} from './admin-catalog.module.js';
import type {AdminCatalogService} from './admin-catalog.js';

import {AdminCatalogEditService} from './admin-catalog-edits.js';

import type {AdminCatalogReviewService} from './admin-catalog-reviews.js';

import {AdminCatalogPublicationService} from './admin-catalog-publications.js';

import type {AdminCatalogCorrectionService} from './admin-catalog-corrections.js';

import {AdminCommunityEventModule} from './admin-community-events.js';
