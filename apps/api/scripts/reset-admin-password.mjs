// Offline owner maintenance. Passwords are accepted only on standard input,
// never in command arguments or files. The PowerShell wrapper masks input.
import {createInterface} from 'node:readline';
import {createConnection} from 'node:net';
import {cp,mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createAuthDatabase} from '../dist/identity/auth-database.js';
import {readAdminConfig} from '../dist/admin/admin-config.js';
import {adminEnvironment} from '../dist/admin/admin-environment.js';
import {resetAdminPassword} from '../dist/admin/admin-service.js';
import {validAdminPassword} from '../dist/admin/admin-crypto.js';
const options=new Map();
const listening=port=>new Promise(resolve=>{const socket=createConnection({host:'127.0.0.1',port});socket.setTimeout(1000);const done=value=>{socket.destroy();resolve(value);};socket.once('connect',()=>done(true));socket.once('error',()=>done(false));socket.once('timeout',()=>done(true));});
let db,failed=false;
try{
 for(let i=2;i<process.argv.length;i+=2){const key=process.argv[i],value=process.argv[i+1];if(!['--user-id','--login','--reason'].includes(key)||!value||options.has(key))throw Error();options.set(key,value);}
 if(options.size!==3||process.stdin.isTTY)throw Error();
 if(process.env.NODE_ENV!=='test')process.loadEnvFile(new URL('../.env',import.meta.url));
 const admin=readAdminConfig(await adminEnvironment(process.env));if(!admin.settings)throw Error();
 const driver=process.env.AUTH_DATABASE_DRIVER;if(!['pglite','postgres'].includes(driver))throw Error();
 const idle=async()=>{if(driver==='pglite'&&(await listening(Number(process.env.API_PORT??4002))||await listening(admin.port)))throw Error();};
 await idle();
 const lines=createInterface({input:process.stdin,crlfDelay:Infinity});const passwords=[];
 for await(const line of lines){passwords.push(line);if(passwords.length===2){lines.close();break;}}
 if(passwords.length!==2||passwords[0]!==passwords[1]||!validAdminPassword(passwords[0]))throw Error();
 await idle();
 if(driver==='pglite'&&!process.env.AUTH_DATA_DIR)throw Error();
 const beforeLocalOpen=async source=>{
  const backup=resolve(fileURLToPath(new URL('../.local/admin-password-recovery/',import.meta.url)),'backup-'+randomUUID());
  const inside=relative(source,backup);if(!inside.startsWith('..')&&!isAbsolute(inside))throw Error();
  await mkdir(resolve(backup,'..'),{recursive:true});await cp(source,backup,{recursive:true,errorOnExist:true,force:false});
  await idle();
 };
 db=await createAuthDatabase({driver,dataDir:process.env.AUTH_DATA_DIR,url:process.env.DATABASE_URL,environment:process.env.NODE_ENV??'development',beforeLocalOpen});
 const result=await resetAdminPassword(db,{userId:options.get('--user-id'),loginName:options.get('--login'),password:passwords[0],reason:options.get('--reason')});
 passwords.fill('');
 console.log('已重设 '+result.loginName+' 的独立密码，原后台会话已撤销；用户及角色不变。');
}catch{failed=true;console.error('重设未完成。请检查API已正常关闭、用户与登录名匹配、角色有效，以及两次密码一致且为12至128字符。');}
finally{try{await db?.close();}catch{failed=true;console.error('数据库关闭失败，请检查本机状态。');}if(failed)process.exitCode=1;}
