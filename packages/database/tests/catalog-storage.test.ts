import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {importWikiCatalog,readCatalogEntry} from '../src/catalog-storage.ts';

type Snapshot={schemaVersion:number;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:Record<string,unknown>[];assets:Record<string,unknown>};
const migrationRoot=new URL('../prisma/migrations/',import.meta.url);
const snapshotPath=new URL('../../../apps/client/src/catalog/wiki-catalog.json',import.meta.url);
let db:PGlite,snapshot:Snapshot;

beforeAll(async()=>{
 snapshot=JSON.parse(await readFile(snapshotPath,'utf8')) as Snapshot;
 db=await PGlite.create();
 const dirs=(await readdir(migrationRoot,{withFileTypes:true})).filter(d=>d.isDirectory()).map(d=>d.name).sort();
 for(const dir of dirs)await db.exec(await readFile(new URL(`${dir}/migration.sql`,migrationRoot),'utf8'));
},60000);
afterAll(async()=>{await db?.close();});

const clone=(value:Snapshot)=>structuredClone(value);
const count=async(table:'catalog_entries'|'catalog_aliases'|'catalog_revisions'|'catalog_imports')=>Number((await db.query<{count:number}>(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count);
const day=(base:string,days:number)=>new Date(Date.parse(base)+days*86400000).toISOString();
const small=(days:number)=>{const value=clone(snapshot);value.checkedAt=day(snapshot.checkedAt,days);value.entries=value.entries.filter(e=>e.id==='fire');value.assets={};return value;};

describe('wiki catalogue storage',()=>{
 it('imports the complete saved snapshot and resolves historic aliases consistently',async()=>{
  const result=await importWikiCatalog(db,snapshot);
  expect(result).toMatchObject({entryCount:snapshot.entries.length,createdEntries:snapshot.entries.length,createdRevisions:snapshot.entries.length,replayed:false});
  expect(await count('catalog_entries')).toBe(snapshot.entries.length);
  expect(await count('catalog_revisions')).toBe(snapshot.entries.length);
  for(const entry of snapshot.entries.filter(e=>['fire','leaf','jelly','capy','shark'].includes(String(e.id)))){
   const a=await readCatalogEntry(db,String(entry.id));
   const b=await readCatalogEntry(db,`wiki-${String(entry.pageId)}`);
   expect(a).toBeTruthy();
   expect(b).toBeTruthy();
   expect(a).toEqual(b);
  }
  const missing=snapshot.entries.find(e=>e.stage===null)!;
  const saved=await readCatalogEntry(db,String(missing.id));
  expect(JSON.stringify(saved)).toContain('"stage":null');
 },120000);

 it('returns the original batch on an identical import without new identities or revisions',async()=>{
  const beforeEntries=await count('catalog_entries'),beforeRevisions=await count('catalog_revisions'),beforeImports=await count('catalog_imports');
  const replay=await importWikiCatalog(db,clone(snapshot));
  expect(replay).toMatchObject({entryCount:snapshot.entries.length,createdEntries:0,createdRevisions:0,replayed:true});
  expect(await count('catalog_entries')).toBe(beforeEntries);
  expect(await count('catalog_revisions')).toBe(beforeRevisions);
  expect(await count('catalog_imports')).toBe(beforeImports);
 },120000);

 it('records a later check without creating a new revision, then preserves changed source history',async()=>{
  const original=await readCatalogEntry(db,'fire');expect(original).not.toBeNull();
  const checked=await importWikiCatalog(db,small(1));
  expect(checked).toMatchObject({entryCount:1,createdEntries:0,createdRevisions:0,replayed:false});
  const same=await readCatalogEntry(db,'fire');expect(same).toEqual(original);
  const updated=small(2),entry=updated.entries[0];entry.name=String(entry.name)+' 测试修订';entry.revision=Number(entry.revision)+1;
  const result=await importWikiCatalog(db,updated);
  expect(result).toMatchObject({createdEntries:0,createdRevisions:1,replayed:false});
  const current=await readCatalogEntry(db,'fire'),historical=await readCatalogEntry(db,'fire',1);
  expect(current).toMatchObject({entryId:original!.entryId,revisionNo:2,status:'IMPORTED',sourceRevision:entry.revision,payload:entry});
  expect(historical).toEqual(original);
  expect(await readCatalogEntry(db,original!.entryId)).toEqual(current);
  expect(await readCatalogEntry(db,'fire',99)).toBeNull();
  expect(await readCatalogEntry(db,'fire',2147483648)).toBeNull();
  expect(await readCatalogEntry(db,'missing-alias')).toBeNull();
 },120000);

 it('rejects a stale page revision atomically but allows replay of the exact original batch',async()=>{
  const before=await Promise.all([count('catalog_imports'),count('catalog_revisions')]);
  const stale=small(3);stale.entries[0].name=String(stale.entries[0].name)+' 旧版本';
  await expect(importWikiCatalog(db,stale)).rejects.toMatchObject({code:'CATALOG_STALE_SOURCE'});
  const olderCatalog=small(3);olderCatalog.catalogRevision=snapshot.catalogRevision-1;
  await expect(importWikiCatalog(db,olderCatalog)).rejects.toMatchObject({code:'CATALOG_STALE_SOURCE'});
  expect(await Promise.all([count('catalog_imports'),count('catalog_revisions')])).toEqual(before);
  expect((await importWikiCatalog(db,clone(snapshot))).replayed).toBe(true);
  expect((await readCatalogEntry(db,'fire'))?.revisionNo).toBe(2);
 },120000);

 it('rejects unexpected private fields, untrusted sources and conflicting identifiers without writing',async()=>{
  const before=await Promise.all([count('catalog_imports'),count('catalog_entries'),count('catalog_revisions')]);
  const privateField=small(3);privateField.entries[0].email='private@example.invalid';
  const badSource=small(3);badSource.entries[0].sourceUrl='https://example.invalid/lumi/test';
  const aliasMismatch=small(3);aliasMismatch.entries[0].id='wiki-123';
  const duplicated=small(3);duplicated.entries.push(structuredClone(duplicated.entries[0]));
  const invalidNumber=small(3);invalidNumber.entries[0].stage=NaN;
  const invalidDate=small(3);invalidDate.checkedAt='0000-01-01T00:00:00.000Z';
  const invalidJson=small(3);invalidJson.entries[0].stage=undefined;
  for(const input of [privateField,badSource,aliasMismatch,duplicated,invalidNumber,invalidDate,invalidJson])await expect(importWikiCatalog(db,input)).rejects.toMatchObject({code:'CATALOG_INVALID_SNAPSHOT'});
  expect(await Promise.all([count('catalog_imports'),count('catalog_entries'),count('catalog_revisions')])).toEqual(before);
 });

 it('rolls back the entire batch when writing a later revision fails',async()=>{
  const before=await Promise.all([count('catalog_imports'),count('catalog_entries'),count('catalog_aliases'),count('catalog_revisions')]);
  const input=small(3);input.entries[0].id='wiki-999999';input.entries[0].pageId=999999;
  const failing={query:(sql:string,values:unknown[])=>db.query(sql,values),transaction:<T>(run:(tx:{query(sql:string,values:unknown[]):Promise<{rows:unknown[]}>})=>Promise<T>)=>db.transaction(tx=>run({query:async(sql,values)=>{if(sql.startsWith('INSERT INTO catalog_revisions'))throw new Error('forced rollback');return tx.query(sql,values);}}))};
  await expect(importWikiCatalog(failing,input)).rejects.toThrow('forced rollback');
  expect(await Promise.all([count('catalog_imports'),count('catalog_entries'),count('catalog_aliases'),count('catalog_revisions')])).toEqual(before);
  expect(await readCatalogEntry(db,'wiki-999999')).toBeNull();
 });

 it('serializes concurrent identical batches and creates only one import',async()=>{
  const input=small(4),before=await count('catalog_imports');input.entries[0]=structuredClone((await readCatalogEntry(db,'fire'))!.payload);
  const [a,b]=await Promise.all([importWikiCatalog(db,input),importWikiCatalog(db,clone(input))]);
  expect(a.importId).toBe(b.importId);expect([a.replayed,b.replayed].sort()).toEqual([false,true]);
  expect(await count('catalog_imports')).toBe(before+1);
 },120000);

 it('protects imported evidence, identity, alias and revisions and rejects forged source payloads',async()=>{
  const current=(await readCatalogEntry(db,'fire'))!;
  await expect(db.query('UPDATE catalog_entries SET source_page_id=999 WHERE id=$1',[current.entryId])).rejects.toThrow('CATALOG_IMMUTABLE');
  await expect(db.query('UPDATE catalog_aliases SET entry_id=$1 WHERE alias=$2',[current.entryId,'fire'])).rejects.toThrow('CATALOG_IMMUTABLE');
  await expect(db.query('DELETE FROM catalog_imports WHERE id=$1',[current.importId])).rejects.toThrow('CATALOG_IMMUTABLE');
  await expect(db.query('UPDATE catalog_revisions SET revision_no=revision_no+1 WHERE id=$1',[current.revisionId])).rejects.toThrow('CATALOG_IMMUTABLE');
  await expect(db.query("INSERT INTO catalog_aliases(alias,entry_id) VALUES('wiki-999999',$1)",[current.entryId])).rejects.toThrow('CATALOG_ALIAS_CONFLICT');
  await expect(db.query(`INSERT INTO catalog_revisions(entry_id,revision_no,import_id,source_revision,source_updated_at,source_url,checked_at,content_sha256,payload)
   SELECT entry_id,revision_no+1,import_id,source_revision,source_updated_at,source_url,checked_at,content_sha256,jsonb_set(payload,'{name}','"forged"') FROM catalog_revisions WHERE id=$1`,[current.revisionId])).rejects.toThrow('CATALOG_SOURCE_REQUIRED');
  expect((await readCatalogEntry(db,'fire'))?.revisionId).toBe(current.revisionId);
 });

 it('reserves all five legacy links even when a first snapshot uses wiki IDs',async()=>{
  const fresh=await PGlite.create();
  try{
   await fresh.exec(await readFile(new URL('20261113130000_catalog_storage/migration.sql',migrationRoot),'utf8'));
   const input=clone(snapshot);input.entries=input.entries.filter(e=>['fire','leaf','jelly','capy','shark'].includes(String(e.id)));
   const ids=input.entries.map(e=>({legacy:String(e.id),page:Number(e.pageId)}));
   input.entries.forEach(e=>{e.id=`wiki-${String(e.pageId)}`;});input.assets={};
   const result=await importWikiCatalog(fresh,input);expect(result).toMatchObject({entryCount:5,createdEntries:5,createdRevisions:5});
   for(const id of ids){const byLegacy=await readCatalogEntry(fresh,id.legacy),byWiki=await readCatalogEntry(fresh,`wiki-${id.page}`);expect(byLegacy).not.toBeNull();expect(byLegacy?.entryId).toBe(byWiki?.entryId);}
  }finally{await fresh.close();}
 },60000);
});
