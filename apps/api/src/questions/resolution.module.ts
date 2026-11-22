import {Body,Controller,Get,HttpCode,Inject,Module,Param,Post,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {QuestionResolutionService} from './resolution.service.js';
@Controller()class ResolutionController {
 constructor(@Inject(QuestionResolutionService)private readonly service:QuestionResolutionService){}
 @Get('posts/:id/resolution')read(@Param('id')id:string){return this.service.read(id);}
 @Get('me/posts/:id/resolution')personal(@Req()r:FastifyRequest,@Param('id')id:string){return this.service.read(id,r.headers.cookie,r.headers['x-expected-account']??'');}
 @Post('me/posts/:id/resolution')@HttpCode(200)change(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.change(r.headers.cookie,r.headers['x-expected-account'],id,body,r.headers['idempotency-key']);}
}
@Module({})export class ResolutionModule {static configure(service?:QuestionResolutionService):DynamicModule{return service?{module:ResolutionModule,controllers:[ResolutionController],providers:[{provide:QuestionResolutionService,useValue:service}]}:{module:ResolutionModule};}}
