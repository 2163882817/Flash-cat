import {Body, Controller, Get, Inject, Module, Post, Query, Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {LineupReportService} from './lineup-report.service.js';

@Controller()
class LineupReportController {
  constructor(@Inject(LineupReportService) private readonly service: LineupReportService) {}

  @Post('lineup-reports')
  submit(@Req() request: FastifyRequest, @Body() body: unknown) {
    this.service.guard(request.headers.origin, request.headers['x-csrf-token'], request.headers.cookie);
    return this.service.submit(
      request.headers.cookie,
      body,
      request.headers['idempotency-key'],
      request.headers['x-expected-account'],
    );
  }

  @Get('me/lineup-reports')
  list(@Req() request: FastifyRequest, @Query() query: Record<string, unknown>) {
    return this.service.list(request.headers.cookie, query, request.headers['x-expected-account']);
  }
}

@Module({})
export class LineupReportModule {
  static configure(service?: LineupReportService): DynamicModule {
    return service
      ? {
          module: LineupReportModule,
          controllers: [LineupReportController],
          providers: [{provide: LineupReportService, useValue: service}],
        }
      : {module: LineupReportModule};
  }
}
