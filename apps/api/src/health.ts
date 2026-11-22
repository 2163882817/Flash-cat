import { Controller, Get, Inject, Injectable } from '@nestjs/common';

@Injectable()
export class HealthService {
  liveness() { return { status: 'ok' as const, check: 'process' as const }; }
}

@Controller('health')
export class HealthController {
  // Explicit injection works in tsc output and the development/test transpilers.
  constructor(@Inject(HealthService) private readonly health: HealthService) {}
  @Get('live')
  live() { return this.health.liveness(); }
}
