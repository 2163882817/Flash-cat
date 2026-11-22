import {decodeDraftCondition} from '@lumi/contracts';
import {HttpException} from '@nestjs/common';
import {Body,Controller,Get,Inject,Module,Param,Post,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {QuestionService} from './question.service.js';
const draftCondition=(r:FastifyRequest)=>{try{return decodeDraftCondition(r.headers['x-draft-id'],r.headers['x-draft-revision']);}catch{throw new HttpException('草稿条件无效',400);}};
@Controller()export class QuestionController{
  constructor(@Inject(QuestionService)private readonly service:QuestionService){}
  @Post('questions')submit(@Req()request:FastifyRequest,@Body()body:unknown){this.service.guard(request.headers.origin,request.headers['x-csrf-token'],request.headers.cookie);return this.service.submit(request.headers.cookie,body,request.headers['idempotency-key'],request.headers['x-expected-account'],true);}
  @Post('posts')submitPost(@Req()r:FastifyRequest,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.submit(r.headers.cookie,body,r.headers['idempotency-key'],r.headers['x-expected-account'],false,draftCondition(r));}
  @Post(['me/questions/:id/revisions','me/posts/:id/revisions'])revise(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.revise(r.headers.cookie,id,body,r.headers['idempotency-key'],r.headers['if-match'],r.headers['x-expected-account'],draftCondition(r));}
  @Get(['me/questions','me/posts'])list(@Req()request:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(request.headers.cookie,query,request.headers['x-expected-account']);}
  @Get(['me/questions/:id/status','me/posts/:id/status'])availability(@Req()request:FastifyRequest,@Param('id')id:string){return this.service.availability(request.headers.cookie,id,request.headers['x-expected-account']);}
  @Get(['me/questions/:id','me/posts/:id'])read(@Req()request:FastifyRequest,@Param('id')id:string){return this.service.read(request.headers.cookie,id,request.headers['x-expected-account']);}
}
@Module({})export class QuestionModule{
  static configure(service?:QuestionService):DynamicModule{return service?{module:QuestionModule,controllers:[QuestionController],providers:[{provide:QuestionService,useValue:service}]}:{module:QuestionModule};}
}
