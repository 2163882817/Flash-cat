import {readFile,cp,mkdir,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {decodeWikiCatalogSnapshot,importWikiCatalog,CatalogStorageError} from '../packages/database/src/catalog-storage.ts';

// Local, offline operation. The API must release its existing database lock first.
const root=fileURLToPath(new URL('../',import.meta.url)),api=path.join(root,'apps/api');
let database;
try {
 if(process.argv.length!==2)throw Error('ARGS');
 process.loadEnvFile(path.join(api,'.env'));
 const environment=process.env.NODE_ENV??'development';
 if(process.env.AUTH_DATABASE_DRIVER!=='pglite'||!['development','test'].includes(environment)||!process.env.AUTH_DATA_DIR)throw Error('CONFIG');
 const local=await realpath(path.join(api,'.local')),directory=await realpath(path.resolve(api,process.env.AUTH_DATA_DIR));
 const relative=path.relative(local,directory);if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('PATH');
 const snapshot=decodeWikiCatalogSnapshot(JSON.parse(await readFile(path.join(root,'apps/client/src/catalog/wiki-catalog.json'),'utf8')));
 const {createAuthDatabase}=await import('../apps/api/dist/identity/auth-database.js');
 let backup;
 database=await createAuthDatabase({driver:'pglite',environment,dataDir:directory,beforeLocalOpen:async source=>{
  backup=path.join(local,'backups','catalog-storage-'+new Date().toISOString().replace(/[:.]/g,'-'));
  await mkdir(path.dirname(backup),{recursive:true});await cp(source,backup,{recursive:true,errorOnExist:true,force:false});
  // Keep recovery evidence even if opening/migration/import subsequently fails.
  console.log(JSON.stringify({phase:'BACKUP_COMPLETE',backup,source}));
 }});
 const receipt=await importWikiCatalog(database,snapshot);
 console.log(JSON.stringify({phase:'IMPORTED',backup,sourceCheckedAt:snapshot.checkedAt,receipt}));
}catch(error){
 console.error('资料快照未完成导入；请检查API已正常关闭、已构建、本地配置及快照格式。'+(error instanceof CatalogStorageError?' '+error.code:''));process.exitCode=1;
}finally{await database?.close();}
