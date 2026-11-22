import {Body,Controller,Get,Header,HttpCode,Inject,Module,Param,Post,Put,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {NotificationService} from './notification.service.js';
@Controller('me/notifications')class NotificationController {
 constructor(@Inject(NotificationService)private readonly service:NotificationService){}
 @Get()@Header('Cache-Control','private, no-store')list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-account'],query);}
 @Get('updates')@Header('Cache-Control','private, no-store')updates(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.updates(r.headers.cookie,r.headers['x-expected-account'],query);}
 @Get(':id/target')@Header('Cache-Control','private, no-store')target(@Req()r:FastifyRequest,@Param('id')id:string){return this.service.target(r.headers.cookie,r.headers['x-expected-account'],id);}
 @Get('summary')@Header('Cache-Control','private, no-store')summary(@Req()r:FastifyRequest){return this.service.summary(r.headers.cookie,r.headers['x-expected-account']);}
 @Get('preferences')
 @Header('Cache-Control','private, no-store')
 preferences(@Req() request: FastifyRequest) {
  return this.service.preferences(request.headers.cookie, request.headers['x-expected-account']);
 }
 @Put('preferences')
 savePreferences(@Req() request: FastifyRequest, @Body() body: unknown) {
  this.service.guard(request.headers.origin, request.headers['x-csrf-token'], request.headers.cookie);
  return this.service.savePreferences(request.headers.cookie, request.headers['x-expected-account'], body);
 }
 @Post('read-all')@HttpCode(200)readAll(@Req()r:FastifyRequest,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.readAll(r.headers.cookie,r.headers['x-expected-account'],body);}
 @Post(':id/read')@HttpCode(200)read(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.change(r.headers.cookie,r.headers['x-expected-account'],id,body);}
 @Post(':id/open')@HttpCode(200)open(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.change(r.headers.cookie,r.headers['x-expected-account'],id,body,true);}
}
@Module({})export class NotificationModule{static configure(service?:NotificationService):DynamicModule{return service?{module:NotificationModule,controllers:[NotificationController],providers:[{provide:NotificationService,useValue:service}]}:{module:NotificationModule};}}
