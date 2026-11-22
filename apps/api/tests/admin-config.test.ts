import {expect,it} from 'vitest';
import {randomBytes} from 'node:crypto';
import {readAdminConfig} from '../src/admin/admin-config.js';
const env=()=>({ADMIN_ENABLED:'true',NODE_ENV:'development',AUTH_NAMESPACE:'local',AUTH_ORIGINS:'http://127.0.0.1:5173',ADMIN_ORIGIN:'http://127.0.0.1:5174',ADMIN_SESSION_KEY:randomBytes(32).toString('hex'),ADMIN_SIGNING_KEY:randomBytes(32).toString('hex')});
it('缺省不开后台，开发入口与社区来源不同',()=>{expect(readAdminConfig({}).settings).toBeNull();expect(readAdminConfig(env())).toMatchObject({port:4003,settings:{enabled:true,secureCookie:false,origin:'http://127.0.0.1:5174'}});});
it('拒绝与社区共享来源或密钥、后台密钥彼此重复',()=>{const value=env();for(const extra of [{ADMIN_ORIGIN:value.AUTH_ORIGINS},{ADMIN_SESSION_KEY:value.ADMIN_SIGNING_KEY},{AUTH_CREDENTIAL_KEY:value.ADMIN_SESSION_KEY},{ADMIN_API_PORT:'4002',API_PORT:'4002'}])expect(()=>readAdminConfig({...value,...extra})).toThrow();});
it('生产要求HTTPS和独立域，不能仅换端口',()=>{const value={...env(),NODE_ENV:'production',AUTH_NAMESPACE:'production',AUTH_ORIGINS:'https://camp.example',ADMIN_ORIGIN:'https://admin.example'};expect(readAdminConfig(value).settings?.secureCookie).toBe(true);for(const origin of ['http://admin.example','https://camp.example:8443'])expect(()=>readAdminConfig({...value,ADMIN_ORIGIN:origin})).toThrow();});
