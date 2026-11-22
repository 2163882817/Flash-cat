import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import type { EmailChannelConfig } from './auth-types.js';
import { EmailAuthService } from './email-auth.js';
import { EmailAuthController } from './email.controller.js';
@Module({})
export class IdentityModule {
  static configure(config:EmailChannelConfig,service?:EmailAuthService):DynamicModule {
    if(config.channel==='disabled')return {module:IdentityModule};
    if(!service)throw Error('邮箱身份服务未配置');
    return {module:IdentityModule,controllers:[EmailAuthController],providers:[{provide:EmailAuthService,useValue:service}]};
  }
}
