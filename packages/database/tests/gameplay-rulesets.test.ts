import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {publishGameplayRuleset,readCurrentGameplayRuleset,readGameplayRuleset,validateCurrentRulesetSlots} from '../src/gameplay-rulesets.ts';

// Synthetic data only: no fixture represents an actual game's rule or a real review.
const entry='10000000-0000-4000-8000-000000000001';
const definition=(gameplayId='synthetic-mode')=>({schemaVersion:1,gameplayId,gameVersion:null,slots:[{key:'a',label:'A',required:true,allowedCharacters:[{entryId:entry,formId:null}]}],maxCopiesPerEntry:1,buildFields:[]});
const evidence={sourceUrl:'https://example.test/synthetic',checkedAt:'2020-01-01T00:00:00Z',verifiedBy:'test_one',reviewedBy:'test_two',reason:'Synthetic fixture'};
const selections=[{slotKey:'a',entryId:entry,formId:null,build:{}}];
const migrationRoot=new URL('../prisma/migrations/',import.meta.url);
let db:PGlite;
beforeAll(async()=>{
 db=await PGlite.create();
 for(const dir of (await readdir(migrationRoot,{withFileTypes:true})).filter(d=>d.isDirectory()).map(d=>d.name).sort())await db.exec(await readFile(new URL(`${dir}/migration.sql`,migrationRoot),'utf8'));
},60000);
afterAll(async()=>{await db?.close();});

describe('synthetic gameplay ruleset persistence',()=>{
 it('starts with no real rule or editable gameplay',async()=>{
  expect((await db.query('SELECT id FROM gameplay_rulesets')).rows).toHaveLength(0);
  expect(await readCurrentGameplayRuleset(db,'missing')).toBeNull();
  await expect(db.transaction(tx=>validateCurrentRulesetSlots(tx,{gameplayId:'missing',rulesetId:entry,slots:selections}))).rejects.toMatchObject({code:'RULESET_UNAVAILABLE'});
 });
 it('publishes serialized versions while preserving historical snapshot and rejecting stale edits',async()=>{
  const first=await publishGameplayRuleset(db,{definition:definition(),evidence,expectedVersion:0});
  expect(first.version).toBe(1);
  await expect(publishGameplayRuleset(db,{definition:definition(),evidence,expectedVersion:0})).rejects.toMatchObject({code:'RULESET_CONFLICT'});
  const changed=definition();changed.gameVersion='synthetic-v2' as unknown as null;changed.slots[0].key='b';
  const second=await publishGameplayRuleset(db,{definition:changed,evidence,expectedVersion:1});
  expect(second.version).toBe(2);
  const historical=await readGameplayRuleset(db,first.id);
  expect(historical?.definition.gameVersion).toBeNull();
  expect(historical?.definition.slots[0].key).toBe('a');
  expect(second.definition.slots[0].key).toBe('b');
  expect((await readCurrentGameplayRuleset(db,'synthetic-mode'))?.id).toBe(second.id);
  await expect(db.transaction(tx=>validateCurrentRulesetSlots(tx,{gameplayId:'synthetic-mode',rulesetId:first.id,slots:selections}))).rejects.toMatchObject({code:'RULESET_HISTORICAL'});
  await expect(db.transaction(tx=>validateCurrentRulesetSlots(tx,{gameplayId:'synthetic-mode',rulesetId:second.id,slots:selections}))).rejects.toThrow();
  const updatedSelections=[{...selections[0],slotKey:'b'}];
  const checked=await db.transaction(tx=>validateCurrentRulesetSlots(tx,{gameplayId:'synthetic-mode',rulesetId:second.id,slots:updatedSelections}));
  expect(checked.slots).toEqual(updatedSelections);
  await expect(db.query('UPDATE gameplay_rulesets SET version=3 WHERE id=$1',[first.id])).rejects.toThrow('RULESET_IMMUTABLE');
  await expect(db.query('DELETE FROM gameplay_rulesets WHERE id=$1',[first.id])).rejects.toThrow('RULESET_IMMUTABLE');
  await expect(db.query('DELETE FROM gameplay_rule_locks WHERE gameplay_id=$1',['synthetic-mode'])).rejects.toThrow('RULESET_IMMUTABLE');
 });
 it('rejects direct SQL attempts to skip version, self-review or publish malformed base schema',async()=>{
  await db.query('INSERT INTO gameplay_rule_locks(gameplay_id) VALUES($1)',['sql-test']);
  const sql='INSERT INTO gameplay_rulesets(gameplay_id,version,definition,evidence) VALUES($1,$2,$3::jsonb,$4::jsonb)';
  await expect(db.query(sql,['sql-test',2,JSON.stringify(definition('sql-test')),JSON.stringify(evidence)])).rejects.toThrow('RULESET_CONFLICT');
  await expect(db.query(sql,['sql-test',1,JSON.stringify(definition('sql-test')),JSON.stringify({...evidence,reviewedBy:evidence.verifiedBy})])).rejects.toThrow();
  await expect(db.query(sql,['sql-test',1,JSON.stringify({...definition('sql-test'),slots:[]}),JSON.stringify(evidence)])).rejects.toThrow();
  await expect(db.query(sql,['sql-test',1,JSON.stringify({...definition('sql-test'),extra:true}),JSON.stringify(evidence)])).rejects.toThrow('RULESET_INVALID_SCHEMA');
 });
 it('allows only one of two simultaneous publications with the same expected version',async()=>{
  const input={definition:definition('race-fixture'),evidence,expectedVersion:0};
  const outcomes=await Promise.allSettled([publishGameplayRuleset(db,input),publishGameplayRuleset(db,input)]);
  expect(outcomes.filter(o=>o.status==='fulfilled')).toHaveLength(1);
  expect(outcomes.filter(o=>o.status==='rejected')).toHaveLength(1);
  const rejected=outcomes.find(o=>o.status==='rejected');
  expect(rejected?.status==='rejected'&&rejected.reason).toMatchObject({code:'RULESET_CONFLICT'});
  expect((await readCurrentGameplayRuleset(db,'race-fixture'))?.version).toBe(1);
 });
 it('propagates underlying database failures',async()=>{
  const failing={query:async()=>{throw new Error('synthetic database failure');}};
  await expect(readCurrentGameplayRuleset(failing,'synthetic-mode')).rejects.toThrow('synthetic database failure');
 });
});
