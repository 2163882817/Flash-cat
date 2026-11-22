import {Body,Controller,Get,HttpCode,Inject,Module,Param,Post,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {HelpfulService} from './helpful.service.js';
@Controller()class HelpfulController {
 constructor(@Inject(HelpfulService)private readonly service:HelpfulService){}
 @Get('helpful/:kind/:id')read(@Param('kind')kind:string,@Param('id')id:string){return this.service.read(kind,id);}
 @Get('me/helpful/:kind/:id')personal(@Req()r:FastifyRequest,@Param('kind')kind:string,@Param('id')id:string){return this.service.read(kind,id,r.headers.cookie,r.headers['x-expected-account']??'');}
 @Post('me/helpful/:kind/:id')@HttpCode(200)change(@Req()r:FastifyRequest,@Param('kind')kind:string,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.mark(kind,id,r.headers.cookie,r.headers['x-expected-account'],body,r.headers['idempotency-key']);}
}
@Module({})export class HelpfulModule {static configure(service?:HelpfulService):DynamicModule{return service?{module:HelpfulModule,controllers:[HelpfulController],providers:[{provide:HelpfulService,useValue:service}]}:{module:HelpfulModule};}}
