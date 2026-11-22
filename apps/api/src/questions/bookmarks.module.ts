import {Body,Controller,Get,HttpCode,Inject,Module,Param,Post,Req,Query} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {BookmarkService} from './bookmarks.service.js';
@Controller()class BookmarkController {
 constructor(@Inject(BookmarkService)private readonly service:BookmarkService){}
 @Get('me/bookmarks')list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-account'],query);}
 @Get('me/posts/:id/bookmark')personal(@Req()r:FastifyRequest,@Param('id')id:string){return this.service.read(id,r.headers.cookie,r.headers['x-expected-account']??'');}
 @Post('me/posts/:id/bookmark')@HttpCode(200)change(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.change(id,r.headers.cookie,r.headers['x-expected-account'],body,r.headers['idempotency-key']);}
}
@Module({})export class BookmarkModule {static configure(service?:BookmarkService):DynamicModule{return service?{module:BookmarkModule,controllers:[BookmarkController],providers:[{provide:BookmarkService,useValue:service}]}:{module:BookmarkModule};}}
