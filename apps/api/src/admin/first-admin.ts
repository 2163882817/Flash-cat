import {decodeEmailAddress} from '@lumi/contracts';
import {recordRoleGrant} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailProtector} from '../identity/email-protection.js';

// Trusted offline maintenance only. Never register this helper as an HTTP endpoint.
export async function bootstrapFirstSuperAdmin(db:AuthDatabase,protector:EmailProtector,email:unknown,reason:string){
  const address=decodeEmailAddress(email);
  if(typeof reason!=='string'||!reason.trim()||reason.length>350||/[\u0000-\u001f\u007f]/.test(reason))throw Error('初始化理由无效');
  const index=protector.lookup(address);
  return db.transaction(async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['lumi:first-super-admin:v1']);
    const target=await tx.query(`SELECT u.id,u.status,u.deleted_at FROM users u JOIN login_identities i ON i.user_id=u.id
      WHERE i.provider='email' AND i.identifier_hmac=$1 FOR UPDATE OF u,i`,[index]);
    if(target.rows.length!==1)throw Error('指定邮箱尚未注册');
    const user=target.rows[0] as {id:string;status:string;deleted_at:Date|null};
    if(user.status!=='ACTIVE'||user.deleted_at)throw Error('指定账号当前不可用');
    // Historical grants also block initialization: revoking the first administrator
    // must never silently reopen a privileged bootstrap path.
    const existing=await tx.query(`SELECT g.user_id,g.revoked_at FROM user_roles g JOIN roles r ON r.id=g.role_id
      WHERE r.code='SUPER_ADMIN'`,[]);
    if(existing.rows.length){
      const same=existing.rows.every(row=>(row as {user_id:string}).user_id===user.id)
        &&existing.rows.some(row=>(row as {revoked_at:Date|null}).revoked_at===null);
      if(!same)throw Error('已有超级管理员授权历史，拒绝再次初始化');
      return {userId:user.id,role:'SUPER_ADMIN' as const,created:false};
    }
    await recordRoleGrant(tx,{userId:user.id,grantedById:user.id,roleCode:'SUPER_ADMIN',scope:'GLOBAL',
      grantReason:'可信离线首位超级管理员初始化（项目所有者指定，非后台登录）：'+reason});
    return {userId:user.id,role:'SUPER_ADMIN' as const,created:true};
  });
}
