import {createAuthDatabase} from '../../api/dist/identity/auth-database.js';
import {startWorker} from './outbox.mjs';
import {startSearchIndexer} from './search-indexer.mjs';
import {MeiliSearchWriter,readSearchWriterConfig} from './search-writer.mjs';
// PGlite must be hosted in the API process; never open its directory twice.
async function main(){
  try{process.loadEnvFile(new URL('../../api/.env',import.meta.url));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(!['development','test'].includes(process.env.NODE_ENV??'development')||process.env.AUTH_DATABASE_DRIVER!=='postgres')throw Error('WORKER_REQUIRES_DEVELOPMENT_POSTGRES');
  const db=await createAuthDatabase({driver:'postgres',url:process.env.DATABASE_URL,environment:'development'});
  let worker,indexer;
  try{const searchConfig=readSearchWriterConfig(process.env);await db.query('SELECT id FROM outbox_events LIMIT 0',[]);worker=startWorker(db,summary=>console.log(JSON.stringify(summary)));if(searchConfig)indexer=startSearchIndexer(db,new MeiliSearchWriter(searchConfig),summary=>console.log(JSON.stringify(summary)));}
  catch(error){await db.close();throw error;}
  let closing;
  const close=()=>closing??=(async()=>{await indexer?.close();await worker.close();await db.close();})();
  process.once('SIGINT',()=>void close());process.once('SIGTERM',()=>void close());
  // The shared scheduler is unref'd for API/test hosts; standalone needs a live handle.
  const keepAlive=setInterval(()=>{},60000);
  process.once('SIGINT',()=>clearInterval(keepAlive));process.once('SIGTERM',()=>clearInterval(keepAlive));
  console.log('开发环境发布worker已启动');
}
main().catch(()=>{console.error('Worker启动失败：先构建API、应用迁移，并配置开发环境PostgreSQL；本地PGlite请使用API内置worker。');process.exitCode=1;});
