import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
export function validAdminPassword(value:unknown):value is string{return typeof value==='string'&&[...value].length>=12&&[...value].length<=128&&Buffer.byteLength(value)<=512&&!/[\u0000-\u001f\u007f]/.test(value);}
const derive=(password:string,salt:Buffer)=>new Promise<Buffer>((resolve,reject)=>scrypt(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024},(error,key)=>error?reject(error):resolve(key)));
export async function hashAdminPassword(password:unknown){if(!validAdminPassword(password))throw Error('管理员密码需要12至128个字符');const salt=randomBytes(16),hash=await derive(password,salt);return 'scrypt1.'+salt.toString('base64url')+'.'+hash.toString('base64url');}
const dummy='scrypt1.AAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
export async function checkAdminPassword(password:string,stored:string|undefined){
  const valid=typeof stored==='string'&&/^scrypt1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/.test(stored),parts=(valid?stored!:dummy).split('.');
  const computed=await derive(password,Buffer.from(parts[1],'base64url'));
  return timingSafeEqual(computed,Buffer.from(parts[2],'base64url'))&&valid;
}
