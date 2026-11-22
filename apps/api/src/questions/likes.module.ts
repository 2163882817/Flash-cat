import {Body,Controller,Get,HttpCode,Inject,Module,Param,Post,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {PostLikeService} from './likes.service.js';
@Controller()class LikeController {
 constructor(@Inject(PostLikeService)private readonly service:PostLikeService){}
 @Get('posts/:id/likes')read(@Param('id')id:string){return this.service.read(id);}
 @Get('me/posts/:id/likes')personal(@Req()r:FastifyRequest,@Param('id')id:string){return this.service.read(id,r.headers.cookie,r.headers['x-expected-account']??'');}
 @Post('me/posts/:id/likes')@HttpCode(200)change(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.change(id,r.headers.cookie,r.headers['x-expected-account'],body,r.headers['idempotency-key']);}
}
@Module({})export class LikeModule {static configure(service?:PostLikeService):DynamicModule{return service?{module:LikeModule,controllers:[LikeController],providers:[{provide:PostLikeService,useValue:service}]}:{module:LikeModule};}}
