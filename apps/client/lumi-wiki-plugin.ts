import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import type {Plugin,ViteDevServer} from 'vite';

// Development only. The shipped application uses the complete local
// snapshot; browsers never scrape BWIKI or receive a partial import.
export function lumiWikiSync():Plugin{
  const root=fileURLToPath(new URL('../../',import.meta.url));
  const snapshot=fileURLToPath(new URL('./src/catalog/wiki-catalog.json',import.meta.url));
  const statusFile=fileURLToPath(new URL('../../.cache/lumi-wiki/status.json',import.meta.url));
  const script=fileURLToPath(new URL('../../scripts/sync-lumi-wiki.mjs',import.meta.url));
  let inFlight:Promise<void>|undefined,lastProbe=0,closed=false;
  let state:'current'|'syncing'|'error'='current',checkedAt:string|null=null,lastError='';
  let worker:ReturnType<typeof spawn>|undefined;
  const readSnapshot=async()=>{try{const data=JSON.parse(await readFile(snapshot,'utf8'));checkedAt=typeof data.checkedAt==='string'?data.checkedAt:null;}catch{checkedAt=null;}};
  async function check(force=false){
    if(closed)return;
    if(inFlight){if(force)await inFlight;return;}
    if(!force&&Date.now()-lastProbe<60_000)return;
    lastProbe=Date.now();
    inFlight=(async()=>{
      await readSnapshot();const time=Date.parse(checkedAt??'');
      if(!force&&Number.isFinite(time)&&time<=Date.now()&&Date.now()-time<86_400_000){state='current';lastError='';return;}
      if(!force){
        try{const status=JSON.parse(await readFile(statusFile,'utf8'));if(Date.parse(status.nextAttemptAt??'')>Date.now()){state='error';lastError=typeof status.lastError==='string'?status.lastError:'';return;}}catch{}
      }
      if(closed)return;state='syncing';lastError='';
      const args=['--use-env-proxy','--use-system-ca',script,...(force?['--force']:[])];
      const succeeded=await new Promise<boolean>(resolve=>{
        worker=spawn(process.execPath,args,{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});
        worker.stdout?.on('data',chunk=>process.stdout.write('[图鉴同步] '+String(chunk)));
        worker.stderr?.on('data',chunk=>process.stderr.write('[图鉴同步] '+String(chunk)));
        worker.once('error',()=>{worker=undefined;resolve(false);});
        worker.once('exit',code=>{worker=undefined;resolve(code===0);});
      });
      await readSnapshot();
      state=!succeeded?'error':!checkedAt||Date.now()-Date.parse(checkedAt)>=86_400_000?'syncing':'current';
      try{
        const status=JSON.parse(await readFile(statusFile,'utf8'));
        if(status.lastError){state='error';lastError=String(status.lastError);}
      }catch{}
      if(!succeeded&&!lastError)lastError='同步暂未完成，当前显示上次完整资料';
    })().catch(()=>{state='error';lastError='同步暂未完成，当前显示上次完整资料';}).finally(()=>{inFlight=undefined;});
    await inFlight;
  }
  const install=(server:Pick<ViteDevServer,'middlewares'|'httpServer'>)=>{
    const timer=setInterval(()=>void check(),60*60*1000);timer.unref();void check();
    server.middlewares.use((req,res,next)=>{
      if(req.url==='/__lumi-wiki-sync'&&req.method==='GET'){
        void check();
        res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({state,checkedAt,error:lastError}));return;
      }
      if(req.url==='/__lumi-wiki-sync'&&req.method==='POST'){
        void check(true).then(()=>{
          res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({state,checkedAt,error:lastError}));
        });
        return;
      }
      if(req.method==='GET'&&(req.headers.accept?.includes('text/html')||req.url?.startsWith('/lumis')))void check();
      next();
    });
    server.httpServer?.once('close',()=>{closed=true;clearInterval(timer);worker?.kill();});
  };
  return {name:'lumi-wiki-daily-sync',configureServer:install};
}
