export interface AdminSettings{enabled:true;origin:string;namespace:'local'|'staging'|'production';secureCookie:boolean;sessionKey:Uint8Array;signingKey:Uint8Array}
export interface AdminConfig{port:number;settings:AdminSettings|null}
export function readAdminConfig(env:Record<string,string|undefined>):AdminConfig{
  const port=Number(env.ADMIN_API_PORT??4003);if(!Number.isSafeInteger(port)||port<1||port>65535||port===Number(env.API_PORT??4000))throw Error('后台端口配置无效');
  if(env.ADMIN_ENABLED!==undefined&&!['true','false'].includes(env.ADMIN_ENABLED))throw Error('后台开关配置无效');
  if(env.ADMIN_ALLOW_SAME_ORIGIN!==undefined&&!['true','false'].includes(env.ADMIN_ALLOW_SAME_ORIGIN))throw Error('后台同源开关配置无效');
  if(env.ADMIN_ENABLED!=='true')return {port,settings:null};
  const development=['development','test'].includes(env.NODE_ENV??'development'),origin=env.ADMIN_ORIGIN??(development?'http://127.0.0.1:5174':''),namespace=env.AUTH_NAMESPACE??'local',allowSameOrigin=env.ADMIN_ALLOW_SAME_ORIGIN==='true';
  const users=(env.AUTH_ORIGINS??'').split(',').map(value=>value.trim()).filter(Boolean);
  try{const url=new URL(origin);if(url.origin!==origin||url.username||url.password||!['http:','https:'].includes(url.protocol)||(!development&&url.protocol!=='https:')||(!allowSameOrigin&&(users.includes(origin)||(!development&&users.some(value=>new URL(value).hostname===url.hostname)))))throw Error();}catch{throw Error('后台来源必须独立配置');}
  if(!['local','staging','production'].includes(namespace)||(!development&&namespace==='local'))throw Error('后台环境配置无效');
  const values=['ADMIN_SESSION_KEY','ADMIN_SIGNING_KEY'].map(name=>env[name]??'');
  if(values.some(value=>!/^[0-9a-f]{64}$/i.test(value))||new Set(values.map(v=>v.toLowerCase())).size!==2||values.some(v=>['AUTH_ENCRYPTION_KEY','AUTH_LOOKUP_KEY','AUTH_CREDENTIAL_KEY','AUTH_OTP_KEY','AUTH_SOURCE_KEY','AUTH_CSRF_KEY'].some(key=>env[key]?.toLowerCase()===v.toLowerCase())))throw Error('后台必须使用独立的32字节密钥');
  const [sessionKey,signingKey]=values.map(value=>Buffer.from(value,'hex'));
  return {port,settings:{enabled:true,origin,namespace:namespace as AdminSettings['namespace'],secureCookie:!development,sessionKey,signingKey}};
}
