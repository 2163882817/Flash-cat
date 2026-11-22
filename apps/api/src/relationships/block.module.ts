import {Body,Controller,Delete,Get,Inject,Module,Param,Put,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {BlockService} from './block.service.js';
@Controller('me/blocks')
export class BlockController{
  constructor(@Inject(BlockService)private readonly blocks:BlockService){}
  private guard(request:FastifyRequest){this.blocks.authorize(request.headers.origin,request.headers['x-csrf-token'],request.headers.cookie);}
  @Get()list(@Req()request:FastifyRequest,@Query()query:unknown){return this.blocks.list(request.headers.cookie,query);}
  @Get(':userId')status(@Req()request:FastifyRequest,@Param('userId')id:string){return this.blocks.status(request.headers.cookie,id);}
  @Put(':userId')put(@Req()request:FastifyRequest,@Param('userId')id:string,@Body()body:unknown){this.guard(request);return this.blocks.change(request.headers.cookie,id,body,true);}
  @Delete(':userId')remove(@Req()request:FastifyRequest,@Param('userId')id:string,@Body()body:unknown){this.guard(request);return this.blocks.change(request.headers.cookie,id,body,false);}
}
@Module({})export class BlockModule{
  static configure(service?:BlockService):DynamicModule{return service?{module:BlockModule,controllers:[BlockController],providers:[{provide:BlockService,useValue:service}]}:{module:BlockModule};}
}
