import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import type { SmsChannelConfig } from './sms-config.js';
import { IsolatedSmsController } from './sms.controller.js';
import { IsolatedSmsService } from './isolated-sms.js';

@Module({})
export class IdentityModule {
  static configure(config: SmsChannelConfig): DynamicModule {
    if (config.channel === 'disabled') return { module: IdentityModule };
    // Revalidate at the module boundary as well as when reading environment configuration.
    if (config.channel !== 'isolated-test' || !['test', 'development'].includes(config.environment)) {
      throw new Error('短信测试通道配置无效');
    }
    return { module: IdentityModule, controllers: [IsolatedSmsController],
      providers: [{ provide: IsolatedSmsService, useFactory: () => new IsolatedSmsService() }] };
  }
}
