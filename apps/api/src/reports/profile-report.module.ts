import {Body, Controller, Get, Inject, Module, Post, Query, Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {ProfileReportService} from './profile-report.service.js';

@Controller()
class ProfileReportController {
  constructor(@Inject(ProfileReportService) private readonly service: ProfileReportService) {}

  @Post('profile-reports')
  submit(@Req() request: FastifyRequest, @Body() body: unknown) {
    this.service.guard(request.headers.origin, request.headers['x-csrf-token'], request.headers.cookie);
    return this.service.submit(
      request.headers.cookie,
      body,
      request.headers['idempotency-key'],
      request.headers['x-expected-account'],
    );
  }

  @Get('me/profile-reports')
  list(@Req() request: FastifyRequest, @Query() query: Record<string, unknown>) {
    return this.service.list(request.headers.cookie, query, request.headers['x-expected-account']);
  }
}

@Module({})
export class ProfileReportModule {
  static configure(service?: ProfileReportService): DynamicModule {
    return service
      ? {
          module: ProfileReportModule,
          controllers: [ProfileReportController],
          providers: [{provide: ProfileReportService, useValue: service}],
        }
      : {module: ProfileReportModule};
  }
}
