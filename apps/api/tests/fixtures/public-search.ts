import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {importWikiCatalog,readCatalogEntry,recordRoleGrant} from '@lumi/database';
import {publishQuestion} from '../../../worker/src/publication.mjs';
import {createAuthDatabase} from '../../src/identity/auth-database.js';
import {provisionAdmin} from '../../src/admin/admin-service.js';

type Snapshot={schemaVersion:number;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:Record<string,unknown>[];assets:Record<string,unknown>};

/** All records live in an in-memory PGlite instance; never points at the local app database. */
export async function createSearchFixture(){
 const db=await createAuthDatabase({driver:'pglite',environment:'test'});
 async function user(){const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'隔离玩家']);return id;}
 async function admin(login:string,role:'OPERATOR'|'DATA_EDITOR'){
  const id=await user();await recordRoleGrant(db,{userId:id,grantedById:id,roleCode:role,scope:'GLOBAL',boardId:null,grantReason:'隔离搜索测试'});
  return (await provisionAdmin(db,{userId:id,loginName:login,password:'IsolatedSearch#2026',reason:'隔离测试'})).id;
 }
 const owner=await user(),moderator=await admin('search-test-moderator','OPERATOR'),editor=await admin('search-test-editor','DATA_EDITOR'),reviewer=await admin('search-test-reviewer','DATA_EDITOR');
 async function post(title:string,author=owner,published=true,version='v1',gameplay='隔离玩法'){
  const id=randomUUID(),body='用于搜索验证的隔离测试正文。';
  await db.transaction(async tx=>{
   await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)',[id,author]);
   await tx.query('INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label,template_data) VALUES($1,$2,$3,$4,$5,$6)',[id,title,body,JSON.stringify({type:'plain-text',text:body}),version,JSON.stringify({gameplay})]);
   if(published){const result=await tx.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(result.rows[0] as {id:string}).id;
    await tx.query("UPDATE post_review_cases SET version=2,state='APPROVED',last_reason='隔离',last_admin_id=$2 WHERE id=$1",[caseId,moderator]);
    await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,2,'approve','PENDING_REVIEW','APPROVED','隔离',$2)",[caseId,moderator]);
    await publishQuestion(tx,id);
   }
  });
  return id;
 }
 const snapshot=JSON.parse(await readFile(new URL('../../../../apps/mobile/src/catalog/wiki-catalog.json',import.meta.url),'utf8')) as Snapshot;
 snapshot.entries=snapshot.entries.slice(0,3);snapshot.assets={};await importWikiCatalog(db,snapshot);
 const catalogIds:string[]=[];for(const entry of snapshot.entries)catalogIds.push((await readCatalogEntry(db,String(entry.id)))!.entryId);
 async function publishCatalog(id:string,version=1,previous:string|null=null,name=`隔离资料${version}`,gameVersion:string|null=null){
  const fields={name,attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion};
  const hash='a'.repeat(64),source='https://wiki.biligame.com/lumi/fire';
  const submitted=await db.query('INSERT INTO catalog_edit_submissions(entry_id,version,base_revision_no,admin_id,payload,reason,evidence_url,idempotency_key,request_hash) VALUES($1,$2,1,$3,$4,$5,$6,$7,$8) RETURNING id',[id,version,editor,JSON.stringify(fields),'隔离编辑',source,randomUUID(),hash]);
  const submission=(submitted.rows[0] as {id:string}).id;
  const reviewed=await db.query("INSERT INTO catalog_edit_reviews(submission_id,reviewer_admin_id,action,reason,request_hash) VALUES($1,$2,'approve','隔离复核',$3) RETURNING id",[submission,reviewer,hash]);
  const publication=await db.query("INSERT INTO catalog_publications(entry_id,submission_id,review_id,previous_publication_id,admin_id,reason,request_hash) VALUES($1,$2,$3,$4,$5,'隔离发布',$6) RETURNING id",[id,submission,(reviewed.rows[0] as {id:string}).id,previous,editor,hash]);
  return (publication.rows[0] as {id:string}).id;
 }
 return {db,user,post,catalogIds,publishCatalog,close:()=>db.close()};
}
