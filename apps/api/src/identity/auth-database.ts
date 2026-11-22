import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import type {AuthDatabase} from './auth-types.js';
import type {DatabaseSqlClient} from '@lumi/database';
import {lockLocalDatabase} from './local-database-lock.js';

export async function createAuthDatabase(options:{driver:'pglite'|'postgres';dataDir?:string;url?:string;environment:string;beforeLocalOpen?:(directory:string)=>Promise<void>}):Promise<AuthDatabase> {
  if(options.driver==='pglite') {
    if(!['development','test'].includes(options.environment)) throw Error('本地身份数据库配置无效');
    const {PGlite}=await import('@electric-sql/pglite');
    const lock=options.dataDir?await lockLocalDatabase(options.dataDir):undefined;
    // Offline backups run while the directory is exclusively held, before the
    // database opens. A failed backup releases ownership without opening it.
    const db=await (async()=>{if(lock)await options.beforeLocalOpen?.(lock.dataDir);return PGlite.create(lock?.dataDir??options.dataDir);})().catch(async error=>{await lock?.release();throw error;});
    let closing:Promise<void>|undefined;
    // Keep the lock if closing fails: another process must not open a database
    // whose old owner may still be flushing. Process exit releases the OS handle.
    const close=()=>closing??=(async()=>{await db.close();await lock?.release();})();
    try {
      await db.exec('CREATE TABLE IF NOT EXISTS _lumi_local_migrations(name text PRIMARY KEY, checksum text NOT NULL)');
      const root=new URL('../../../../packages/database/prisma/migrations/',import.meta.url);
      const names=(await readdir(fileURLToPath(root),{withFileTypes:true})).filter(d=>d.isDirectory()).map(d=>d.name).sort();
      for(const name of names) {
        if(!/^[a-z0-9_]+$/.test(name)) throw Error('身份迁移名称无效');
        const sql=await readFile(new URL(`${name}/migration.sql`,root),'utf8'), checksum=createHash('sha256').update(sql).digest('hex');
        const existing=await db.query<{checksum:string}>('SELECT checksum FROM _lumi_local_migrations WHERE name=$1',[name]);
        if(existing.rows.length) {if(existing.rows[0].checksum!==checksum)throw Error('身份迁移记录不一致');continue;}
        const record=`INSERT INTO _lumi_local_migrations(name,checksum) VALUES ('${name}','${checksum}');`;
        await db.exec(/^BEGIN;/i.test(sql.trim()) ? sql.replace(/COMMIT;\s*$/i,record+'COMMIT;') : 'BEGIN;'+sql+record+'COMMIT;');
      }
      return {query:(sql,values)=>db.query(sql,values),transaction:run=>db.transaction(tx=>run(tx)),close};
    }catch(error){await close();throw error;}
  }
  if(!options.url) throw Error('身份数据库未配置');
  const specifier='pg';
  type Client=DatabaseSqlClient&{release():void};
  const {Pool}=await import(specifier) as {Pool:new(options:object)=>{query:DatabaseSqlClient['query'];connect():Promise<Client>;end():Promise<void>}};
  const pool=new Pool({connectionString:options.url,max:5,connectionTimeoutMillis:5000,statement_timeout:10000});
  try {await pool.query('SELECT id FROM auth_email_challenges LIMIT 0',[]);await pool.query('SELECT id FROM profile_publications LIMIT 0',[]);}catch {await pool.end();throw Error('身份数据库迁移未就绪');}
  return {query:(sql,values)=>pool.query(sql,values),close:()=>pool.end(),async transaction(run){const client=await pool.connect();try{await client.query('BEGIN ISOLATION LEVEL READ COMMITTED',[]);const result=await run(client);await client.query('COMMIT',[]);return result;}catch(error){await client.query('ROLLBACK',[]);throw error;}finally{client.release();}}};
}
