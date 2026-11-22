import {Body,Controller,Delete,Get,Inject,Module,Param,Put,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {FollowService} from './follow.service.js';
@Controller('me')export class FollowController {
 constructor(@Inject(FollowService)private readonly follows:FollowService){}
 @Get('feed')list(@Req()r:FastifyRequest,@Query()q:Record<string,unknown>){return this.follows.list(r.headers.cookie,r.headers['x-expected-account'],q);}
 @Get('follows/:id')status(@Req()r:FastifyRequest,@Param('id')id:string){return this.follows.status(r.headers.cookie,r.headers['x-expected-account'],id);}
 private guard(r:FastifyRequest){this.follows.authorize(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);}
 @Put('follows/:id')put(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.guard(r);return this.follows.change(r.headers.cookie,r.headers['x-expected-account'],id,body,true);}
 @Delete('follows/:id')remove(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.guard(r);return this.follows.change(r.headers.cookie,r.headers['x-expected-account'],id,body,false);}
}
@Module({})export class FollowModule {
 static configure(service?:FollowService):DynamicModule{return service?{module:FollowModule,controllers:[FollowController],providers:[{provide:FollowService,useValue:service}]}:{module:FollowModule};}
}
