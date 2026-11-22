import {Body,Controller,HttpCode,Inject,Module,Post,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {ClientInteractionService} from './client-interaction.service.js';
@Controller('me/client-interactions')class ClientInteractionController {
 constructor(@Inject(ClientInteractionService)private readonly service:ClientInteractionService){}
 @Post()@HttpCode(200)submit(@Req()r:FastifyRequest,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.submit(r.headers.cookie,r.headers['x-expected-account'],body);}
}
@Module({})export class ClientInteractionModule {static configure(service?:ClientInteractionService):DynamicModule{return service?{module:ClientInteractionModule,controllers:[ClientInteractionController],providers:[{provide:ClientInteractionService,useValue:service}]}:{module:ClientInteractionModule};}}
