import {it,expect} from 'vitest';
import {access,mkdir,mkdtemp,readdir,rm,symlink} from 'node:fs/promises';
import {dirname,basename,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {lockLocalDatabase} from '../src/identity/local-database-lock.js';
import {createAuthDatabase} from '../src/identity/auth-database.js';

const parent=fileURLToPath(new URL('../../../artifacts/qa/local-database-lock/',import.meta.url));
async function expectAllMigrations(db:Awaited<ReturnType<typeof createAuthDatabase>>){
  const expected=(await readdir(new URL('../../../packages/database/prisma/migrations/',import.meta.url),{withFileTypes:true})).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort();
  const actual=(await db.query('SELECT name FROM _lumi_local_migrations ORDER BY name',[])).rows.map(row=>(row as {name:string}).name);
  expect(expected.length).toBeGreaterThan(0);
  expect(actual).toEqual(expected);
}
async function fixture(run:(root:string)=>Promise<void>){
  await mkdir(parent,{recursive:true});
  const root=resolve(await mkdtemp(join(parent,'fixture-')));
  try{await run(root);}finally{
    if(dirname(root)!==resolve(parent)||!basename(root).startsWith('fixture-'))throw Error('测试目录越界');
    await rm(root,{recursive:true,force:true});
  }
}

it('真实目录、点路径与junction别名共享独占锁，其他目录独立，释放可重复调用',async()=>fixture(async root=>{
  const directory=join(root,'database'),alias=join(root,'alias');
  const first=await lockLocalDatabase(directory);
  try{
    await symlink(directory,alias,process.platform==='win32'?'junction':'dir');
    for(const path of [directory,join(directory,'.'),alias])await expect(lockLocalDatabase(path)).rejects.toMatchObject({code:'AUTH_DATABASE_BUSY'});
    const other=await lockLocalDatabase(join(root,'other'));await other.release();
  }finally{await first.release();await first.release();}
  const next=await lockLocalDatabase(alias);await next.release();
}));

it('合成独立进程持有锁时拒绝另一实例，异常退出后OS自动释放',async()=>fixture(async root=>{
  const helper=new URL('../src/identity/local-database-lock.ts',import.meta.url).href;
  const script=`import {lockLocalDatabase} from ${JSON.stringify(helper)};await lockLocalDatabase(process.argv[1]);process.send({ready:true});`;
  const child=spawn(process.execPath,['--input-type=module','-e',script,join(root,'database')],{windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});
  let diagnostics='';child.stderr?.on('data',value=>diagnostics+=String(value));
  const exited=new Promise<void>(resolve=>child.once('exit',()=>resolve()));
  try{
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('合成锁持有进程未就绪：'+diagnostics)),10000);
      child.once('message',value=>{clearTimeout(timer);if((value as {ready?:boolean}).ready)resolve();else reject(Error('锁未就绪'));});
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('exit',()=>{clearTimeout(timer);reject(Error('合成进程提前退出：'+diagnostics));});
    });
    await expect(lockLocalDatabase(join(root,'database'))).rejects.toMatchObject({code:'AUTH_DATABASE_BUSY'});
    child.kill();await exited;
    const next=await lockLocalDatabase(join(root,'database'));await next.release();
  }finally{if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}}
}),20000);

it('持久PGlite入口拒绝重复打开，正常close后重开保留数据；内存库不互斥',async()=>fixture(async root=>{
  const options={driver:'pglite' as const,dataDir:join(root,'database'),environment:'test'};
  const first=await createAuthDatabase(options);
  try{
    await first.query('CREATE TABLE lock_fixture(value integer)',[]);await first.query('INSERT INTO lock_fixture VALUES(7)',[]);
    await expect(createAuthDatabase(options)).rejects.toMatchObject({code:'AUTH_DATABASE_BUSY'});
    const memory=await createAuthDatabase({driver:'pglite',environment:'test'});await memory.close();
  }finally{await first.close();await first.close();}
  const reopened=await createAuthDatabase(options);
  try{expect((await reopened.query('SELECT value FROM lock_fixture',[])).rows).toEqual([{value:7}]);}finally{await reopened.close();}
}),60000);

it('打开前维护回调已持有独占锁，回调完成前不初始化PGlite',async()=>fixture(async root=>{
  const options={driver:'pglite' as const,dataDir:join(root,'database'),environment:'test'};
  let called=false;
  const db=await createAuthDatabase({...options,beforeLocalOpen:async directory=>{
    called=true;
    expect(directory).toBe(options.dataDir);
    await expect(access(join(directory,'PG_VERSION'))).rejects.toMatchObject({code:'ENOENT'});
    await expect(lockLocalDatabase(directory)).rejects.toMatchObject({code:'AUTH_DATABASE_BUSY'});
    await expect(createAuthDatabase(options)).rejects.toMatchObject({code:'AUTH_DATABASE_BUSY'});
  }});
  try{expect(called).toBe(true);await expectAllMigrations(db);}finally{await db.close();}
}),60000);

it('打开前维护回调失败不初始化数据库，并释放锁供后续正常打开',async()=>fixture(async root=>{
  const options={driver:'pglite' as const,dataDir:join(root,'database'),environment:'test'};
  await expect(createAuthDatabase({...options,beforeLocalOpen:async()=>{throw Error('isolated backup failure');}})).rejects.toThrow('isolated backup failure');
  await expect(access(join(options.dataDir,'PG_VERSION'))).rejects.toMatchObject({code:'ENOENT'});
  const db=await createAuthDatabase(options);
  try{await expectAllMigrations(db);}finally{await db.close();}
}),60000);
