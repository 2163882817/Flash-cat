import {decodeGameplayRuleset,decodeGameplayRulesetDefinition,decodeRulesetEvidence,decodeRulesetSlotSelections,decodeObjectId} from '@lumi/contracts';
import type {GameplayRuleset,RulesetSlotSelection} from '@lumi/contracts';
import type {DatabaseSqlClient} from './sql-client.ts';

export interface RulesetDatabase extends DatabaseSqlClient {transaction<T>(run:(tx:DatabaseSqlClient)=>Promise<T>):Promise<T>}
export class GameplayRulesetError extends Error {
 constructor(readonly code:'RULESET_CONFLICT'|'RULESET_UNAVAILABLE'|'RULESET_HISTORICAL'){super(code);}
}
type Row={id:string;version:number;definition:unknown;evidence:unknown;published_at:Date|string};
const decode=(r:Row)=>decodeGameplayRuleset({id:r.id,version:r.version,definition:r.definition,evidence:r.evidence,publishedAt:r.published_at instanceof Date?r.published_at.toISOString():new Date(r.published_at).toISOString()});
const columns='id,version,definition,evidence,published_at';

// Internal persistence boundary only: callers must independently authorize operators and
// verify evidence. No HTTP endpoint or real gameplay seed is provided in S5-1.
export async function publishGameplayRuleset(db:RulesetDatabase,input:{definition:unknown;evidence:unknown;expectedVersion:number}):Promise<GameplayRuleset>{
 const definition=decodeGameplayRulesetDefinition(input.definition),evidence=decodeRulesetEvidence(input.evidence);
 if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0||input.expectedVersion>=2147483646)throw new GameplayRulesetError('RULESET_CONFLICT');
 return db.transaction(async tx=>{
  await tx.query('INSERT INTO gameplay_rule_locks(gameplay_id) VALUES($1) ON CONFLICT DO NOTHING',[definition.gameplayId]);
  await tx.query('SELECT gameplay_id FROM gameplay_rule_locks WHERE gameplay_id=$1 FOR UPDATE',[definition.gameplayId]);
  const current=await tx.query('SELECT version FROM gameplay_rulesets WHERE gameplay_id=$1 ORDER BY version DESC LIMIT 1',[definition.gameplayId]);
  if(((current.rows[0] as {version:number}|undefined)?.version??0)!==input.expectedVersion)throw new GameplayRulesetError('RULESET_CONFLICT');
  const result=await tx.query(`INSERT INTO gameplay_rulesets(gameplay_id,version,definition,evidence) VALUES($1,$2,$3::jsonb,$4::jsonb) RETURNING ${columns}`,[definition.gameplayId,input.expectedVersion+1,JSON.stringify(definition),JSON.stringify(evidence)]);
  return decode(result.rows[0] as Row);
 });
}
export async function readGameplayRuleset(db:DatabaseSqlClient,id:string):Promise<GameplayRuleset|null>{
 const result=await db.query(`SELECT ${columns} FROM gameplay_rulesets WHERE id=$1`,[decodeObjectId(id)]);return result.rows[0]?decode(result.rows[0] as Row):null;
}
export async function readCurrentGameplayRuleset(db:DatabaseSqlClient,gameplayId:string):Promise<GameplayRuleset|null>{
 const result=await db.query(`SELECT ${columns} FROM gameplay_rulesets WHERE gameplay_id=$1 ORDER BY version DESC LIMIT 1`,[gameplayId]);return result.rows[0]?decode(result.rows[0] as Row):null;
}
// Use within the same publication transaction as the lineup write. This lock serializes
// against ruleset publication, so a newly superseded schema cannot silently be accepted.
export async function validateCurrentRulesetSlots(tx:DatabaseSqlClient,input:{gameplayId:string;rulesetId:string;slots:unknown}):Promise<{ruleset:GameplayRuleset;slots:RulesetSlotSelection[]}>{
 await tx.query('SELECT gameplay_id FROM gameplay_rule_locks WHERE gameplay_id=$1 FOR UPDATE',[input.gameplayId]);
 const ruleset=await readCurrentGameplayRuleset(tx,input.gameplayId);if(!ruleset)throw new GameplayRulesetError('RULESET_UNAVAILABLE');
 if(ruleset.id!==decodeObjectId(input.rulesetId))throw new GameplayRulesetError('RULESET_HISTORICAL');
 return {ruleset,slots:decodeRulesetSlotSelections(ruleset.definition,input.slots)};
}
