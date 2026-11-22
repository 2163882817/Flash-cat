import {expect,it} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

it('bootstraps pre-existing post and catalog identities without rewriting their contents',async()=>{
 const db=await PGlite.create();
 try{
  const root=new URL('../../../packages/database/prisma/migrations/',import.meta.url),target='20261116190000_search_index_objects';
  const names=(await readdir(fileURLToPath(root),{withFileTypes:true})).filter(item=>item.isDirectory()&&item.name<target).map(item=>item.name).sort();
  for(const name of names)await db.exec(await readFile(new URL(name+'/migration.sql',root),'utf8'));
  const owner=randomUUID(),post=randomUUID(),catalog=randomUUID(),body='迁移前已存在的隔离帖子内容。';
  await db.query('INSERT INTO users(id) VALUES($1)',[owner]);
  await db.transaction(async tx=>{
   await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)',[post,owner]);
   await tx.query('INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label,template_data) VALUES($1,$2,$3,$4,$5,$6)',[post,'迁移前帖子',body,JSON.stringify({type:'plain-text',text:body}),'v1','{}']);
  });
  await db.query("INSERT INTO catalog_entries(id,provider,source_page_id) VALUES($1,'BWIKI',444444)",[catalog]);
  await db.exec(await readFile(new URL(target+'/migration.sql',root),'utf8'));
  const queued=await db.query("SELECT kind,target_id,generation,applied_generation FROM search_index_objects ORDER BY kind",[]);
  expect(queued.rows).toEqual([{kind:'catalog',target_id:catalog,generation:1,applied_generation:0},{kind:'posts',target_id:post,generation:1,applied_generation:0}]);
  expect((await db.query('SELECT title,plain_text FROM post_revisions WHERE post_id=$1',[post])).rows).toEqual([{title:'迁移前帖子',plain_text:body}]);
  await db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[post]);
  expect((await db.query("SELECT generation,priority FROM search_index_objects WHERE kind='posts' AND target_id=$1",[post])).rows).toEqual([{generation:2,priority:100}]);
 }finally{await db.close();}
},120000);
