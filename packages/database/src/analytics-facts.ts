import type {DatabaseSqlClient} from './sql-client.ts';
export interface CurrentFactCount {kind:'POST_PUBLISHED'|'ANSWER_ACCEPTED'|'HELPFUL_MARKED';businessDay:string;eventCount:number;actorCount:number}
function day(v:string){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v.startsWith('0000'))throw new Error('FACT_DATE_INVALID');const date=new Date(v+'T00:00:00.000Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==v)throw new Error('FACT_DATE_INVALID');return v;}
// Trusted server-side DB access only. Never expose source actor IDs or raw event payloads.
// Daily distinct actors must not be summed into a weekly distinct-user metric.
export async function readCurrentFactCounts(db:DatabaseSqlClient,fromDay:string,toDay:string):Promise<CurrentFactCount[]>{
 const from=day(fromDay),to=day(toDay);if(from>to)throw new Error('FACT_DATE_RANGE_INVALID');
 const result=await db.query("SELECT kind,to_char(business_day,'YYYY-MM-DD') AS business_day,count(*)::int AS event_count,count(DISTINCT actor_id)::int AS actor_count FROM analytics_current_facts WHERE business_day BETWEEN $1::date AND $2::date GROUP BY kind,business_day ORDER BY business_day,kind",[from,to]);
 return result.rows.map(value=>{const row=value as {kind:CurrentFactCount['kind'];business_day:string;event_count:number;actor_count:number};return {kind:row.kind,businessDay:row.business_day,eventCount:row.event_count,actorCount:row.actor_count};});
}
