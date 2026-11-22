import {randomBytes} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
const target=new URL('../.admin.env',import.meta.url);
try{
  await writeFile(target,['ADMIN_ENABLED=true','ADMIN_API_PORT=4003','ADMIN_ORIGIN=http://127.0.0.1:5174',...['ADMIN_SESSION_KEY','ADMIN_SIGNING_KEY'].map(key=>key+'='+randomBytes(32).toString('hex')),''].join('\n'),{flag:'wx',mode:0o600});
  console.log('已创建后台独立配置：apps/api/.admin.env。未创建管理员或授予角色；请重启API加载。');
}catch(error){console.error(error?.code==='EEXIST'?'后台独立配置已存在，未覆盖。':'后台配置创建失败。');process.exitCode=1;}
