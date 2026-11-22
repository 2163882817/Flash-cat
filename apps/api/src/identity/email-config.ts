import { decodeEmailAddress } from '@lumi/contracts';
import type { AuthSettings, EmailChannelConfig, EmailSender } from './auth-types.js';
import { loadVerificationEmailImages, renderVerificationEmail } from './verification-email.js';

type Env=NodeJS.ProcessEnv;
export function readEmailChannelConfig(env:Env):EmailChannelConfig {
  const channel=env.LUMI_EMAIL_CHANNEL??'disabled';
  if(channel==='disabled')return {channel};
  const environment=env.NODE_ENV??'development';
  if(channel==='isolated-test' && (environment==='development'||environment==='test'))return {channel,environment};
  if(channel==='smtp')return {channel,environment};
  throw Error('邮箱通道配置无效');
}
export function readAuthSettings(env:Env,config:Exclude<EmailChannelConfig,{channel:'disabled'}>):AuthSettings {
  const names=['ENCRYPTION','LOOKUP','CREDENTIAL','OTP','SOURCE','CSRF'];
  const keys=names.map(name=>{const key=env[`AUTH_${name}_KEY`];if(!key||!/^[0-9a-f]{64}$/.test(key))throw Error('身份密钥配置无效');return Buffer.from(key,'hex');});
  if(new Set(keys.map(key=>key.toString('hex'))).size!==keys.length)throw Error('身份密钥必须独立');
  const namespace=env.AUTH_NAMESPACE??'local';
  if(!['local','staging','production'].includes(namespace))throw Error('身份环境配置无效');
  const development=['development','test'].includes(config.environment);
  if(!development&&namespace==='local')throw Error('身份环境配置无效');
  const origins=(env.AUTH_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean);
  if(!origins.length||origins.some(origin=>{try{const url=new URL(origin);return url.origin!==origin||url.username||url.password||(!development&&url.protocol!=='https:')||!['http:','https:'].includes(url.protocol);}catch{return true;}}))throw Error('身份来源配置无效');
  const policy={userAgreementVersion:env.AUTH_TERMS_VERSION??(development?'dev-user-agreement-v1':''),privacyPolicyVersion:env.AUTH_PRIVACY_VERSION??(development?'dev-privacy-v1':''),userAgreementUrl:env.AUTH_TERMS_URL??(development?'/auth-policy?document=terms':''),privacyPolicyUrl:env.AUTH_PRIVACY_URL??(development?'/auth-policy?document=privacy':'')};
  if(![policy.userAgreementVersion,policy.privacyPolicyVersion].every(v=>/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(v)))throw Error('协议版本配置无效');
  for(const value of [policy.userAgreementUrl,policy.privacyPolicyUrl]) {if(development&&value.startsWith('/')&&!value.startsWith('//'))continue;try{const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password)throw Error();}catch{throw Error('协议链接配置无效');}}
  return {channel:config.channel,environment:config.environment,namespace:namespace as AuthSettings['namespace'],origins,secureCookie:!development,policy,encryptionKey:keys[0],lookupKey:keys[1],credentialKey:keys[2],otpKey:keys[3],sourceKey:keys[4],csrfKey:keys[5]};
}
export async function createSmtpSender(env:Env):Promise<EmailSender & {verify():Promise<void>}> {
  const port=Number(env.SMTP_PORT??465),host=env.SMTP_HOST;
  if(!host||!['465','587'].includes(String(port))||!env.SMTP_PASSWORD)throw Error('邮件服务配置无效');
  const user=decodeEmailAddress(env.SMTP_USER),from=decodeEmailAddress(env.SMTP_FROM??user);
  const images=await loadVerificationEmailImages();
  const specifier='nodemailer';
  type Transport={sendMail(mail:object):Promise<{accepted?:unknown[];rejected?:unknown[]}>;verify():Promise<unknown>;close():void};
  const library=await import(specifier) as {default:{createTransport(options:object):Transport}};
  const transport=library.default.createTransport({host,port,secure:port===465,requireTLS:true,auth:{user,pass:env.SMTP_PASSWORD},logger:false,debug:false,connectionTimeout:8000,greetingTimeout:8000,socketTimeout:10000,tls:{minVersion:'TLSv1.2',rejectUnauthorized:true}});
  return {async verify(){await transport.verify();},close(){transport.close();},async send(delivery){
    const message=renderVerificationEmail(delivery.code,delivery.purpose);
    const result=await transport.sendMail({from:{name:'噜咪营地',address:from},to:delivery.email,...message,attachments:images,disableFileAccess:true,disableUrlAccess:true});
    if(!result.accepted?.length||result.rejected?.length)throw Error('邮件投递未完成');
  }};
}
