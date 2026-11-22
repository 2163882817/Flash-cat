import {Body,Controller,Get,HttpCode,Inject,Module,Param,Post,Query,Req,Res} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest,FastifyReply} from 'fastify';
import {CommentService} from './comment.service.js';
@Controller()class CommentController {
 constructor(@Inject(CommentService)private readonly service:CommentService){}
 @Get('me/comment-appeals')appeals(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.listAppeals(r.headers.cookie,r.headers['x-expected-account'],query);}
 @Get('me/comments/:id/appeal-target')appealTarget(@Req()r:FastifyRequest,@Param('id')id:string){return this.service.appealTarget(r.headers.cookie,r.headers['x-expected-account'],id);}
 @Post('me/comments/:id/appeals')@HttpCode(200)appeal(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.submitAppeal(r.headers.cookie,r.headers['x-expected-account'],id,body);}
 @Get('comments/:id/images/:position')async image(@Param('id')id:string,@Param('position')position:string,@Res()reply:FastifyReply){const bytes=await this.service.image(id,position);return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);}
 @Get('me/comments/:id/images/:position')async personalImage(@Req()r:FastifyRequest,@Param('id')id:string,@Param('position')position:string,@Res()reply:FastifyReply){const bytes=await this.service.image(id,position,r.headers.cookie,r.headers['x-expected-account']??'');return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);}
 @Get('posts/:id/comments')list(@Param('id')id:string,@Query()query:Record<string,unknown>){return this.service.list(id,query);}
 @Get('me/posts/:id/comments/mine')mine(@Req()r:FastifyRequest,@Param('id')id:string,@Query()query:Record<string,unknown>){return this.service.listPersonal(r.headers.cookie,r.headers['x-expected-account'],id,query,true);}
 @Get('me/posts/:id/comments')personal(@Req()r:FastifyRequest,@Param('id')id:string,@Query()query:Record<string,unknown>){return this.service.listPersonal(r.headers.cookie,r.headers['x-expected-account'],id,query);}
 @Post('posts/:id/comments')submit(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.submit(r.headers.cookie,id,body,r.headers['idempotency-key'],r.headers['x-expected-account']);}
 @Post('me/comments/:id/withdraw')@HttpCode(200)withdraw(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.withdraw(r.headers.cookie,r.headers['x-expected-account'],id,body);}
}
@Module({})export class CommentModule {static configure(service?:CommentService):DynamicModule{return service?{module:CommentModule,controllers:[CommentController],providers:[{provide:CommentService,useValue:service}]}:{module:CommentModule};}}
