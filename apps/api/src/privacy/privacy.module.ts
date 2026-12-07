import {Controller, Get, Header, Inject, Module, Param, Post, Req, Res} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyReply, FastifyRequest} from 'fastify';
import {DataExportService} from './data-export.service.js';

@Controller('me/data-exports')
class DataExportController {
  constructor(@Inject(DataExportService) private readonly service: DataExportService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Req() request: FastifyRequest) {
    return this.service.list(request.headers.cookie, request.headers['x-expected-account']);
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  create(@Req() request: FastifyRequest) {
    this.service.guard(request.headers.origin, request.headers['x-csrf-token'], request.headers.cookie);
    return this.service.create(request.headers.cookie, request.headers['x-expected-account']);
  }

  @Get(':id/download')
  async download(@Req() request: FastifyRequest, @Param('id') id: string, @Res() reply: FastifyReply) {
    const bundle = await this.service.download(request.headers.cookie, request.headers['x-expected-account'], id);
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `attachment; filename="lumi-data-export-${id}.json"`)
      .type('application/json; charset=utf-8')
      .send(JSON.stringify(bundle, null, 2));
  }
}

@Module({})
export class PrivacyModule {
  static configure(service?: DataExportService): DynamicModule {
    return service
      ? {
          module: PrivacyModule,
          controllers: [DataExportController],
          providers: [{provide: DataExportService, useValue: service}],
        }
      : {module: PrivacyModule};
  }
}
