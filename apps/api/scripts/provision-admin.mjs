import {createConnection} from 'node:net';
import {createInterface} from 'node:readline';
import {createAuthDatabase} from '../dist/identity/auth-database.js';
import {readAdminConfig} from '../dist/admin/admin-config.js';
import {adminEnvironment} from '../dist/admin/admin-environment.js';
import {provisionAdmin} from '../dist/admin/admin-service.js';
const options=new Map();
function isListening(port){return new Promise(resolve=>{const socket=createConnection({host:'127.0.0.1',port});socket.setTimeout(1000);const end=value=>{socket.destroy();resolve(value);};socket.once('connect',()=>end(true));socket.once('error',()=>end(false));socket.once('timeout',()=>end(false));});}
async function passwordInput(){
  if(!process.stdin.isTTY){const lines=createInterface({input:process.stdin,crlfDelay:Infinity});for await(const line of lines){lines.close();return line;}throw Error('未提供密码');}
  process.stdout.write('管理员独立密码（12至128字符，输入不回显）：');process.stdin.setEncoding('utf8');process.stdin.setRawMode(true);process.stdin.resume();
  return new Promise((resolve,reject)=>{let value='';const receive=chunk=>{for(const char of chunk){if(char==='\u0003'){finish();reject(Error('已取消'));return;}if(char==='\r'||char==='\n'){finish();resolve(value);return;}if(char==='\u007f'||char==='\b')value=[...value].slice(0,-1).join('');else if(value.length<512)value+=char;}};function finish(){process.stdin.off('data',receive);process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');}process.stdin.on('data',receive);});
}
let db,failed=false;
try{
  for(let i=2;i<process.argv.length;i+=2){const key=process.argv[i],value=process.argv[i+1];if(!['--user-id','--login','--reason'].includes(key)||!value||options.has(key))throw Error('必须指定现有用户ID、管理员登录名和操作理由');options.set(key,value);}
  if(options.size!==3)throw Error('必须指定现有用户ID、管理员登录名和操作理由');
  if(process.env.NODE_ENV!=='test')try{process.loadEnvFile(new URL('../.env',import.meta.url));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(!readAdminConfig(await adminEnvironment(process.env)).settings)throw Error('后台认证未启用');
  const driver=process.env.AUTH_DATABASE_DRIVER;if(!['pglite','postgres'].includes(driver))throw Error('身份数据库未配置');
  const idle=async()=>{if(driver==='pglite'&&await isListening(Number(process.env.API_PORT??4002)))throw Error('使用本地PGlite时请先正常关闭本项目API，避免并发打开同一目录');};
  await idle();const password=await passwordInput();await idle();
  db=await createAuthDatabase({driver,dataDir:process.env.AUTH_DATA_DIR,url:process.env.DATABASE_URL,environment:process.env.NODE_ENV??'development'});
  const result=await provisionAdmin(db,{userId:options.get('--user-id'),loginName:options.get('--login'),password,reason:options.get('--reason')});
  console.log('后台账号密码已配置：'+result.loginName+'。未新增或变更角色。请使用账号和密码登录后台。');
}catch(error){failed=true;console.error(error?.message?.startsWith('必须')||error?.message?.startsWith('使用本地')?error.message:'管理员配置失败：请检查独立配置、密码规则、现有角色及账号是否重复。');}
finally{try{await db?.close();}catch{failed=true;console.error('管理员数据库关闭失败。');}if(failed)process.exitCode=1;}
