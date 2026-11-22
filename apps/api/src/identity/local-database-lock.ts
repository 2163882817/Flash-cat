import {createHash} from 'node:crypto';
import {mkdir,realpath} from 'node:fs/promises';
import {createServer} from 'node:net';

// PGlite's filesystem directory must have only one owner. Unlike a lock file,
// this OS handle also disappears after an unexpected process exit.
export async function lockLocalDatabase(directory:string){
  await mkdir(directory,{recursive:true});
  const dataDir=await realpath(directory);
  const identity=process.platform==='win32'?dataDir.toLowerCase():dataDir;
  const digest=createHash('sha256').update(identity).digest('hex');
  const server=createServer(socket=>socket.destroy());
  try{
    await new Promise<void>((resolve,reject)=>{
      server.once('error',reject);
      const ready=()=>{server.off('error',reject);resolve();};
      if(process.platform==='win32')server.listen('\\\\.\\pipe\\lumi-pglite-'+digest,ready);
      // A hash collision with another directory or service fails closed.
      else server.listen({host:'127.0.0.1',port:20000+(parseInt(digest.slice(0,8),16)%40000),exclusive:true},ready);
    });
  }catch(error){
    throw Object.assign(new Error('本地身份数据库已被占用，请先正常关闭使用它的API或维护工具。'),{code:'AUTH_DATABASE_BUSY',cause:error});
  }
  let closing:Promise<void>|undefined;
  return {dataDir,release:()=>closing??=new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()))};
}
