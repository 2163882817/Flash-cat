import {Body,Controller,Get,HttpCode,Inject,Module,Param,Post,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {AdminCatalogService} from './admin-catalog.js';
import {AdminCatalogEditService} from './admin-catalog-edits.js';
import {AdminCatalogReviewService} from './admin-catalog-reviews.js';
import {AdminCatalogPublicationService} from './admin-catalog-publications.js';
import {AdminCatalogCorrectionService} from './admin-catalog-corrections.js';
@Controller('catalog-corrections')class AdminCatalogCorrectionController {
 constructor(@Inject(AdminCatalogCorrectionService)private readonly service:AdminCatalogCorrectionService){}
 @Get()list(@Req()r:FastifyRequest,@Query()q:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-admin'],q);}
 @Get(':id')read(@Req()r:FastifyRequest,@Param('id')id:string,@Query()q:Record<string,unknown>){return this.service.read(r.headers.cookie,r.headers['x-expected-admin'],id,q);}
 @Post(':id/decide')@HttpCode(200)decide(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.decide(r.headers.cookie,r.headers['x-expected-admin'],id,body,r.id);}
}
@Controller('catalog')class AdminCatalogController {
 constructor(@Inject(AdminCatalogService)private readonly service:AdminCatalogService){}
 @Get()list(@Req()r:FastifyRequest,@Query()query:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-admin'],query);}
 @Get(':id/revisions')history(@Req()r:FastifyRequest,@Param('id')id:string,@Query()query:Record<string,unknown>){return this.service.history(r.headers.cookie,r.headers['x-expected-admin'],id,query);}
 @Get(':id')detail(@Req()r:FastifyRequest,@Param('id')id:string,@Query()query:Record<string,unknown>){return this.service.detail(r.headers.cookie,r.headers['x-expected-admin'],id,query);}
}
@Controller('catalog/:id/edits')class AdminCatalogEditController {
 constructor(@Inject(AdminCatalogEditService)private readonly service:AdminCatalogEditService){}
 @Get()read(@Req()r:FastifyRequest,@Param('id')id:string,@Query()q:Record<string,unknown>){return this.service.read(r.headers.cookie,r.headers['x-expected-admin'],id,undefined,q);}
 @Get(':version')history(@Req()r:FastifyRequest,@Param('id')id:string,@Param('version')version:string,@Query()q:Record<string,unknown>){return this.service.read(r.headers.cookie,r.headers['x-expected-admin'],id,version,q);}
 @Post()@HttpCode(200)submit(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.submit(r.headers.cookie,r.headers['x-expected-admin'],id,r.headers['idempotency-key'],body,r.id);}
}
@Controller('catalog-edit-reviews')class AdminCatalogReviewController {
 constructor(@Inject(AdminCatalogReviewService)private readonly service:AdminCatalogReviewService){}
 @Get()list(@Req()r:FastifyRequest,@Query()q:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-admin'],q);}
 @Get(':id')read(@Req()r:FastifyRequest,@Param('id')id:string,@Query()q:Record<string,unknown>){return this.service.read(r.headers.cookie,r.headers['x-expected-admin'],id,q);}
 @Post(':id/decide')@HttpCode(200)decide(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.decide(r.headers.cookie,r.headers['x-expected-admin'],id,body,r.id);}
}
@Controller('catalog-edit-publications')class AdminCatalogPublicationController {
 constructor(@Inject(AdminCatalogPublicationService)private readonly service:AdminCatalogPublicationService){}
 @Get(':id')read(@Req()r:FastifyRequest,@Param('id')id:string,@Query()q:Record<string,unknown>){return this.service.read(r.headers.cookie,r.headers['x-expected-admin'],id,q);}
 @Post(':id/publish')@HttpCode(200)publish(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.publish(r.headers.cookie,r.headers['x-expected-admin'],id,body,r.id);}
}
@Module({})export class AdminCatalogModule {static configure(service?:AdminCatalogService,edits?:AdminCatalogEditService,reviews?:AdminCatalogReviewService,publications?:AdminCatalogPublicationService,corrections?:AdminCatalogCorrectionService):DynamicModule{return {module:AdminCatalogModule,controllers:[...service?[AdminCatalogController]:[],...edits?[AdminCatalogEditController]:[],...reviews?[AdminCatalogReviewController]:[],...publications?[AdminCatalogPublicationController]:[],...corrections?[AdminCatalogCorrectionController]:[]],providers:[...corrections?[{provide:AdminCatalogCorrectionService,useValue:corrections}]:[],...publications?[{provide:AdminCatalogPublicationService,useValue:publications}]:[],...service?[{provide:AdminCatalogService,useValue:service}]:[],...edits?[{provide:AdminCatalogEditService,useValue:edits}]:[],...reviews?[{provide:AdminCatalogReviewService,useValue:reviews}]:[]]};}}
