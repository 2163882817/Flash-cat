import {cp,mkdir,realpath} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {MeiliSearchWriter,readSearchWriterConfig} from '../apps/worker/src/search-writer.mjs';
import {requestSearchRebuild} from '../apps/worker/src/search-projection.mjs';
import {readSearchIndexMetrics} from '../apps/worker/src/search-monitor.mjs';

const api=fileURLToPath(new URL('../apps/api/',import.meta.url));let db;
try{
 const command=process.argv[2];if(process.argv.length!==3||!['init','rebuild','status'].includes(command))throw Error('ARGS');
 try{process.loadEnvFile(path.join(api,'.env'));}catch(error){if(error.code!=='ENOENT')throw error;}
 const environment=process.env.NODE_ENV??'development';if(!['development','test'].includes(environment))throw Error('DEVELOPMENT_ONLY');
 const config=command==='status'?undefined:readSearchWriterConfig(process.env);if(command!=='status'&&!config)throw Error('INDEXING_NOT_CONFIGURED');
 if(command==='init')console.log(JSON.stringify(await new MeiliSearchWriter(config).initialize()));
 else{
  const {createAuthDatabase}=await import('../apps/api/dist/identity/auth-database.js');
  const driver=process.env.AUTH_DATABASE_DRIVER;if(!['pglite','postgres'].includes(driver))throw Error('DATABASE_NOT_CONFIGURED');
  if(command==='status'&&driver!=='postgres')throw Error('STATUS_REQUIRES_POSTGRES');
  let dataDir,local;
  if(driver==='pglite'){
   if(!process.env.AUTH_DATA_DIR)throw Error('DATABASE_NOT_CONFIGURED');
   local=await realpath(path.join(api,'.local'));dataDir=await realpath(path.resolve(api,process.env.AUTH_DATA_DIR));
   const relative=path.relative(local,dataDir);if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('DATABASE_PATH_INVALID');
  }
  db=await createAuthDatabase({driver,environment,dataDir,url:process.env.DATABASE_URL,beforeLocalOpen:async source=>{
   const backup=path.join(local,'backups','search-rebuild-'+randomUUID());await mkdir(path.dirname(backup),{recursive:true});await cp(source,backup,{recursive:true,errorOnExist:true,force:false});
   console.log(JSON.stringify({phase:'BACKUP_COMPLETE',backup}));
  }});
  const kinds=(config?.lineupsIndex??process.env.SEARCH_LINEUPS_INDEX)?['posts','catalog','lineups']:['posts','catalog'];
  console.log(JSON.stringify(command==='status'?await readSearchIndexMetrics(db,kinds):{phase:'REBUILD_QUEUED',...await requestSearchRebuild(db,kinds)}));
 }
}catch{console.error('索引操作未完成：仅支持开发/测试；检查已构建API、索引配置和写权限。status仅支持PostgreSQL，本地PGlite请查看API索引器日志。重建本地PGlite前须正常停止API并释放数据库锁。');process.exitCode=1;}
finally{await db?.close();}
