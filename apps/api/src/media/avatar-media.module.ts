import {Body,Controller,Get,HttpException,Inject,Module,Param,Post,Put,Req,Res} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyReply,FastifyRequest} from 'fastify';
import {AvatarMediaService} from './avatar-media.service.js';
@Controller('avatar-images')export class AvatarMediaController{
  constructor(@Inject(AvatarMediaService)private readonly service:AvatarMediaService){}
  @Post()grant(@Req()r:FastifyRequest,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.grant(r.headers.cookie,r.headers['x-expected-account'],body);}
  @Put(':id/bytes')upload(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.upload(r.headers.cookie,r.headers['x-expected-account'],id,r.headers['x-upload-token'],body);}
  @Post(':id/complete')complete(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)throw new HttpException('invalid completion',400);return this.service.complete(r.headers.cookie,r.headers['x-expected-account'],id);}
  @Get(':id')read(@Req()r:FastifyRequest,@Param('id')id:string){return this.service.read(r.headers.cookie,r.headers['x-expected-account'],id);}
  @Get(':id/preview')async preview(@Req()r:FastifyRequest,@Param('id')id:string,@Res()reply:FastifyReply){const bytes=await this.service.preview(r.headers.cookie,r.headers['x-expected-account'],id);return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);}
}
@Module({})export class AvatarMediaModule{
  static configure(service?:AvatarMediaService):DynamicModule{return service?{module:AvatarMediaModule,controllers:[AvatarMediaController],providers:[{provide:AvatarMediaService,useValue:service}]}:{module:AvatarMediaModule};}
}
