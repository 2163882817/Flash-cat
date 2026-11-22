import {Module} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import {IdentityModule} from './identity.module.js';
import type {SmsChannelConfig} from './sms-config.js';
import {HealthController,HealthService} from '../../../src/health.js';
@Module({controllers:[HealthController],providers:[HealthService]})
export class AppModule { static configure(config:SmsChannelConfig):DynamicModule {return {module:AppModule,imports:[IdentityModule.configure(config)]};} }
