import {readFile} from 'node:fs/promises';
import {parseEnv} from 'node:util';
const allowed=new Set(['ADMIN_ENABLED','ADMIN_API_PORT','ADMIN_ORIGIN','ADMIN_ALLOW_SAME_ORIGIN','ADMIN_SESSION_KEY','ADMIN_SIGNING_KEY']);
export async function adminEnvironment(env:Record<string,string|undefined>){
  if(env.NODE_ENV==='test')return env;
  let local:Record<string,string|undefined>={};try{local=parseEnv(await readFile(new URL('../../.admin.env',import.meta.url),'utf8'));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw Error('后台独立配置读取失败');}
  if(Object.keys(local).some(key=>!allowed.has(key)))throw Error('后台配置不能覆盖社区配置');
  return {...local,...env};
}
