import {randomBytes} from 'node:crypto';
import {it,expect} from 'vitest';
import {readAuthSettings,readEmailChannelConfig} from '../src/identity/email-config.js';
function env(){const value:NodeJS.ProcessEnv={AUTH_ORIGINS:'http://127.0.0.1:5173'};for(const role of ['ENCRYPTION','LOOKUP','CREDENTIAL','OTP','SOURCE','CSRF'])value['AUTH_'+role+'_KEY']=randomBytes(32).toString('hex');return value;}
it('邮箱默认关闭，隔离通道禁止生产启用',()=>{expect(readEmailChannelConfig({})).toEqual({channel:'disabled'});expect(()=>readEmailChannelConfig({LUMI_EMAIL_CHANNEL:'isolated-test',NODE_ENV:'production'})).toThrow();expect(()=>readEmailChannelConfig({LUMI_EMAIL_CHANNEL:'unknown'})).toThrow();});
it('SMTP 必须显式提供独立密钥、来源；生产需 HTTPS 和正式协议',()=>{expect(()=>readAuthSettings({}, {channel:'smtp',environment:'development'})).toThrow();const value=env();expect(readAuthSettings(value,{channel:'smtp',environment:'development'}).secureCookie).toBe(false);value.AUTH_LOOKUP_KEY=value.AUTH_ENCRYPTION_KEY;expect(()=>readAuthSettings(value,{channel:'smtp',environment:'development'})).toThrow();expect(()=>readAuthSettings(env(),{channel:'smtp',environment:'production'})).toThrow();});
