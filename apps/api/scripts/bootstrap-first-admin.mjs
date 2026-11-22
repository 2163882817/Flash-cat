import {createConnection} from 'node:net';
import {createAuthDatabase} from '../dist/identity/auth-database.js';
import {createEmailProtector} from '../dist/identity/email-protection.js';
import {bootstrapFirstSuperAdmin} from '../dist/admin/first-admin.js';
const options=new Map();
let db,failed=false,stage='参数与配置';
function listening(port){return new Promise(resolve=>{const socket=createConnection({host:'127.0.0.1',port});socket.setTimeout(1000);const done=value=>{socket.destroy();resolve(value);};socket.once('connect',()=>done(true));socket.once('error',()=>done(false));socket.once('timeout',()=>done(false));});}
try{
  for(let i=2;i<process.argv.length;i+=2){const key=process.argv[i],value=process.argv[i+1];if(!['--email','--reason'].includes(key)||!value||options.has(key))throw Error('必须指定--email和--reason');options.set(key,value);}
  if(options.size!==2)throw Error('必须指定--email和--reason');
  if(process.env.NODE_ENV!=='test')process.loadEnvFile(new URL('../.env',import.meta.url));
  const driver=process.env.AUTH_DATABASE_DRIVER;
  if(!['pglite','postgres'].includes(driver))throw Error('身份数据库未配置');
  if(driver==='pglite'&&await listening(Number(process.env.API_PORT??4002)))throw Error('请先停止本项目API，避免并发打开PGlite');
  stage='邮箱保护配置';const protector=createEmailProtector({namespace:process.env.AUTH_NAMESPACE??'local',activeEncryptionKeyId:'v1',encryptionKeys:[{id:'v1',secret:Buffer.from(process.env.AUTH_ENCRYPTION_KEY??'','hex')}],lookupKey:{id:'v1',secret:Buffer.from(process.env.AUTH_LOOKUP_KEY??'','hex')}});
  stage='数据库连接与迁移';
  db=await createAuthDatabase({driver,dataDir:process.env.AUTH_DATA_DIR,url:process.env.DATABASE_URL,environment:process.env.NODE_ENV??'development'});
  stage='账号定位与授权';const result=await bootstrapFirstSuperAdmin(db,protector,options.get('--email'),options.get('--reason'));
  console.log(JSON.stringify(result));
}catch(error){failed=true;const safe=['必须指定--email和--reason','身份数据库未配置','请先停止本项目API，避免并发打开PGlite','指定邮箱尚未注册','指定账号当前不可用','已有超级管理员授权历史，拒绝再次初始化','初始化理由无效'];console.error(safe.includes(error?.message)?error.message:'首位管理员初始化失败（'+stage+'）。');}
finally{try{await db?.close();}catch{failed=true;console.error('身份数据库关闭失败。');}if(failed)process.exitCode=1;}
