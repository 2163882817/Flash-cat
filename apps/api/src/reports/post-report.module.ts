import {Body,Controller,Get,Inject,Module,Param,Post,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {PostReportService} from './post-report.service.js';
@Controller()export class PostReportController{
 constructor(@Inject(PostReportService)private readonly service:PostReportService){}
 @Post('reports')submit(@Req()r:FastifyRequest,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.submit(r.headers.cookie,body,r.headers['idempotency-key'],r.headers['x-expected-account']);}
 @Get('me/reports')list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,query,r.headers['x-expected-account']);}
 @Post('posts/:id/block-author')block(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.blockAuthor(r.headers.cookie,id,body,r.headers['x-expected-account']);}
}
@Module({})export class PostReportModule{static configure(service?:PostReportService):DynamicModule{return service?{module:PostReportModule,controllers:[PostReportController],providers:[{provide:PostReportService,useValue:service}]}:{module:PostReportModule};}}
