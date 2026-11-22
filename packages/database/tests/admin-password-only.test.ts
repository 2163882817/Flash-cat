import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {expect,it} from 'vitest';
const root=new URL('../prisma/migrations/',import.meta.url),name='20261030110000_admin_password_only';
async function previous(){const db=await PGlite.create();for(const entry of (await readdir(root)).sort())if(entry<name)await db.exec(await readFile(new URL(entry+'/migration.sql',root),'utf8'));return db;}
const migration=()=>readFile(new URL(name+'/migration.sql',root),'utf8');
it('升级保留账号、密码、角色和历史审计，删除验证器字段并撤销旧会话',async()=>{
  const db=await previous(),user=randomUUID(),admin=randomUUID(),hash='scrypt1.'+'A'.repeat(22)+'.'+'A'.repeat(43);
  try{
    await db.query('INSERT INTO users(id) VALUES($1)',[user]);await db.query("INSERT INTO user_roles(user_id,role_id,scope,granted_by_id,grant_reason) SELECT $1,id,'GLOBAL',$1,'用户指定的原始授权' FROM roles WHERE code='SUPER_ADMIN'",[user]);
    await db.query('INSERT INTO admin_accounts(id,user_id,login_name,password_hash,totp_secret_encrypted,totp_last_counter) VALUES($1,$2,$3,$4,$5,$6)',[admin,user,'admin',hash,'a1.legacy-seed',100]);
    await db.query("INSERT INTO admin_sessions(admin_id,token_hash,credential_version,created_at,expires_at,last_seen_at,mfa_verified_at) SELECT $1,$2,1,t,t+interval '8 hours',t,t FROM (SELECT clock_timestamp() t) clock",[admin,'a'.repeat(64)]);
    await db.query("INSERT INTO admin_audit_events(admin_id,action,outcome,reason,after_summary) VALUES($1,'ADMIN_PROVISIONED','SUCCESS','原始配置理由',$2)",[admin,JSON.stringify({enabled:true})]);
    await db.exec(await migration());
    expect((await db.query('SELECT id,user_id,login_name,password_hash,credential_version FROM admin_accounts')).rows).toEqual([{id:admin,user_id:user,login_name:'admin',password_hash:hash,credential_version:1}]);
    const columns=(await db.query<{column_name:string}>("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('admin_accounts','admin_sessions')")).rows.map(row=>row.column_name);
    expect(columns).not.toContain('totp_secret_encrypted');expect(columns).not.toContain('totp_last_counter');expect(columns).not.toContain('mfa_verified_at');expect(columns).toContain('password_verified_at');
    expect((await db.query('SELECT revoked_at,password_verified_at FROM admin_sessions')).rows[0]).toMatchObject({revoked_at:expect.any(Date),password_verified_at:expect.any(Date)});
    expect((await db.query('SELECT grant_reason FROM user_roles')).rows).toEqual([{grant_reason:'用户指定的原始授权'}]);expect((await db.query('SELECT reason FROM admin_audit_events')).rows).toEqual([{reason:'原始配置理由'}]);
    await expect(db.query('UPDATE admin_accounts SET password_hash=replace(password_hash,$1,$2) WHERE id=$3',['A','B',admin])).rejects.toThrow('ADMIN_ACCOUNT_IMMUTABLE');
    await db.query('UPDATE admin_accounts SET password_hash=replace(password_hash,$1,$2),credential_version=credential_version+1 WHERE id=$3',['A','B',admin]);
    await expect(db.query('UPDATE admin_sessions SET revoked_at=NULL')).rejects.toThrow('ADMIN_SESSION_IMMUTABLE');
  }finally{await db.close();}
},30000);
it('增量失败整体回滚，不丢失原账号字段或保护触发器',async()=>{const db=await previous();try{await db.exec('ALTER TABLE admin_sessions ADD COLUMN password_verified_at timestamptz');await expect(db.exec(await migration())).rejects.toThrow();await db.exec('ROLLBACK');expect((await db.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name='admin_accounts' AND column_name IN ('totp_secret_encrypted','totp_last_counter')")).rows[0]).toEqual({n:2});expect((await db.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname='admin_accounts_guard'")).rows[0]).toEqual({n:1});}finally{await db.close();}},30000);
