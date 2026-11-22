import {Body,Controller,Get,Inject,Module,Param,Post,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {CommentReportService} from './comment-report.service.js';
@Controller()class CommentReportController {
 constructor(@Inject(CommentReportService)private readonly service:CommentReportService){}
 @Get('me/comments/:id/report-target')target(@Req()r:FastifyRequest,@Param('id')id:string){return this.service.target(r.headers.cookie,r.headers['x-expected-account'],id);}
 @Post('comment-reports')submit(@Req()r:FastifyRequest,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.submit(r.headers.cookie,body,r.headers['idempotency-key'],r.headers['x-expected-account']);}
 @Get('me/comment-reports')list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,query,r.headers['x-expected-account']);}
}
@Module({})export class CommentReportModule {static configure(service?:CommentReportService):DynamicModule{return service?{module:CommentReportModule,controllers:[CommentReportController],providers:[{provide:CommentReportService,useValue:service}]}:{module:CommentReportModule};}}
