import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,expect,it} from 'vitest';
const root=new URL('../prisma/migrations/',import.meta.url),name='20261029170000_profile_publications';
let db:PGlite,defaultId:string,customId:string;
async function legacy(){const value=await PGlite.create();for(const directory of (await readdir(root)).sort())if(directory<name)await value.exec(await readFile(new URL(directory+'/migration.sql',root),'utf8'));return value;}
async function profile(target:PGlite,nickname:string){const id=randomUUID();await target.query('INSERT INTO users(id) VALUES($1)',[id]);await target.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,nickname]);return id;}
const revision=async(id:string)=>(await db.query<{public_revision_id:string|null}>('SELECT public_revision_id FROM profiles WHERE user_id=$1',[id])).rows[0].public_revision_id;
beforeAll(async()=>{db=await legacy();defaultId=await profile(db,'营地冒险家');customId=await profile(db,'保留私有昵称');await db.exec(await readFile(new URL(name+'/migration.sql',root),'utf8'));},30000);
afterAll(async()=>{await db?.close();});
it('只为旧系统默认资料回填公开快照，自定义资料保持原值且未公开',async()=>{expect(await revision(defaultId)).toBeTypeOf('string');expect(await revision(customId)).toBeNull();expect((await db.query('SELECT nickname FROM profiles WHERE user_id=$1',[customId])).rows[0]).toEqual({nickname:'保留私有昵称'});});
it('新账号默认资料自动初始化，自定义资料不自动公开',async()=>{expect(await revision(await profile(db,'营地冒险家'))).toBeTypeOf('string');expect(await revision(await profile(db,'新私密昵称'))).toBeNull();});
it('修改当前资料不会更新已公开版本，快照不可直接更新',async()=>{const id=await revision(defaultId);await db.query('UPDATE profiles SET nickname=$1,bio=$2 WHERE user_id=$3',['新昵称','私有简介',defaultId]);expect((await db.query('SELECT nickname,bio FROM profile_publications WHERE id=$1',[id])).rows[0]).toEqual({nickname:'营地冒险家',bio:''});await expect(db.query('UPDATE profile_publications SET nickname=$1 WHERE id=$2',['绕过审核',id])).rejects.toThrow('PROFILE_PUBLICATION_IMMUTABLE');});
it('公开指针不能引用另一账号的快照，也不能引用不存在的快照',async()=>{for(const id of [await revision(defaultId),randomUUID()])await expect(db.query('UPDATE profiles SET public_revision_id=$1 WHERE user_id=$2',[id,customId])).rejects.toThrow();expect(await revision(customId)).toBeNull();});
it('异常旧公开指针使整个迁移回滚，不擅自公开或部分改表',async()=>{const bad=await legacy();try{const id=await profile(bad,'旧资料');await bad.query('UPDATE profiles SET public_revision_id=$1 WHERE user_id=$2',[randomUUID(),id]);await expect(bad.exec(await readFile(new URL(name+'/migration.sql',root),'utf8'))).rejects.toThrow();await bad.exec('ROLLBACK');expect((await bad.query("SELECT to_regclass('profile_publications') AS table_name")).rows[0]).toEqual({table_name:null});expect((await bad.query('SELECT nickname FROM profiles WHERE user_id=$1',[id])).rows[0]).toEqual({nickname:'旧资料'});}finally{await bad.close();}},30000);
