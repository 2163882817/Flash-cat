import {Body, Controller, Delete, Get, HttpCode, Inject, Module, Param, Post, Put, Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {LineupDraftService} from './lineup-draft.service.js';

@Controller('me/lineup-drafts')
export class LineupDraftController {
  constructor(@Inject(LineupDraftService) private readonly service: LineupDraftService) {}

  @Get()
  list(@Req() request: FastifyRequest) {
    return this.service.list(request.headers.cookie, request.headers['x-expected-account']);
  }

  @Get('editor-options')
  options(@Req() request: FastifyRequest) {
    return this.service.editorOptions(request.headers.cookie, request.headers['x-expected-account']);
  }

  @Get(':id')
  read(@Req() request: FastifyRequest, @Param('id') id: string) {
    return this.service.read(request.headers.cookie, request.headers['x-expected-account'], id);
  }

  @Get(':id/submission')
  submission(@Req() request: FastifyRequest, @Param('id') id: string) {
    return this.service.submission(request.headers.cookie, request.headers['x-expected-account'], id);
  }

  @Post(':id/submission')
  @HttpCode(200)
  submit(@Req() request: FastifyRequest, @Param('id') id: string) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.submit(headers.cookie, headers['x-expected-account'], id, headers['if-match']);
  }

  @Put(':id')
  save(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.save(headers.cookie, headers['x-expected-account'], id, body, headers['if-match'], headers['if-none-match']);
  }

  @Put(':id/copy')
  copy(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.copy(headers.cookie, headers['x-expected-account'], id, body);
  }

  @Delete(':id')
  remove(@Req() request: FastifyRequest, @Param('id') id: string) {
    const headers = request.headers;
    this.service.guard(headers.origin, headers['x-csrf-token'], headers.cookie);
    return this.service.remove(headers.cookie, headers['x-expected-account'], id, headers['if-match']);
  }
}

@Module({})
export class LineupDraftModule {
  static configure(service?: LineupDraftService): DynamicModule {
    return service ? {
      module: LineupDraftModule,
      controllers: [LineupDraftController],
      providers: [{provide: LineupDraftService, useValue: service}],
    } : {module: LineupDraftModule};
  }
}
