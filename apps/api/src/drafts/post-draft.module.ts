import {Body,Controller,Delete,Get,Inject,Module,Param,Put,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {PostDraftService} from './post-draft.service.js';
@Controller('me/drafts')export class PostDraftController{
 constructor(@Inject(PostDraftService)private readonly service:PostDraftService){}
 @Get()list(@Req()r:FastifyRequest,@Query()q:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-account'],q);}
 @Get(':id')read(@Req()r:FastifyRequest,@Param('id')id:string){return this.service.read(r.headers.cookie,r.headers['x-expected-account'],id);}
 @Put(':id')save(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.save(r.headers.cookie,r.headers['x-expected-account'],id,body,r.headers['if-match'],r.headers['if-none-match']);}
 @Delete(':id')remove(@Req()r:FastifyRequest,@Param('id')id:string){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.remove(r.headers.cookie,r.headers['x-expected-account'],id,r.headers['if-match']);}
}
@Module({})export class PostDraftModule{static configure(service?:PostDraftService):DynamicModule{return service?{module:PostDraftModule,controllers:[PostDraftController],providers:[{provide:PostDraftService,useValue:service}]}:{module:PostDraftModule};}}
