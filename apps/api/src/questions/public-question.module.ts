import {Controller,Get,Inject,Module,Param,Query,Res} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyReply} from 'fastify';
import {PublicQuestionService} from './public-question.service.js';
@Controller('posts')export class PublicQuestionController{
 constructor(@Inject(PublicQuestionService)private readonly service:PublicQuestionService){}
 @Get()list(@Query()query:Record<string,unknown>){return this.service.list(query);}
 @Get(':id')read(@Param('id')id:string){return this.service.read(id);}
 @Get(':id/images/:position')async images(@Param('id')id:string,@Param('position')position:string,@Res()reply:FastifyReply){const bytes=await this.service.image(id,position);return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);}
 @Get(':id/image')async image(@Param('id')id:string,@Res()reply:FastifyReply){const bytes=await this.service.image(id);return reply.type('image/webp').header('Content-Security-Policy',"default-src 'none'; sandbox").send(bytes);}
}
@Controller('post-taxonomy')class PostTaxonomyController{constructor(@Inject(PublicQuestionService)private readonly service:PublicQuestionService){} @Get()read(){return this.service.taxonomy();}}
@Module({})export class PublicQuestionModule{
 static configure(service?:PublicQuestionService):DynamicModule{return service?{module:PublicQuestionModule,controllers:[PublicQuestionController,PostTaxonomyController],providers:[{provide:PublicQuestionService,useValue:service}]}:{module:PublicQuestionModule};}
}
