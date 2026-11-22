// Aggregate only: never emit target IDs, content, remote errors or credentials.
export async function readSearchIndexMetrics(db,configured=['posts','catalog']){
 const result=await db.query(`SELECT kind,count(*)::int AS tracked,
  count(*) FILTER(WHERE generation>applied_generation)::int AS pending,
  count(*) FILTER(WHERE last_error IS NOT NULL)::int AS retrying,
  count(*) FILTER(WHERE pending_task_uid IS NOT NULL)::int AS remote_pending,
  count(*) FILTER(WHERE lease_until>clock_timestamp())::int AS leased,
  coalesce(max(greatest(0,extract(epoch FROM clock_timestamp()-pending_since))) FILTER(WHERE generation>applied_generation),0)::float8 AS oldest_pending_seconds
  FROM search_index_objects WHERE kind=ANY($1::text[]) GROUP BY kind ORDER BY kind`,[configured]);
 const kinds=configured.map(kind=>({kind,tracked:0,pending:0,retrying:0,remote_pending:0,leased:0,oldest_pending_seconds:0,...result.rows.find(row=>row.kind===kind)}));
 const oldest=Math.max(...kinds.map(row=>row.oldest_pending_seconds));
 return {component:'search-indexer',outcome:'metrics',status:oldest>600?'backlog':oldest>60?'delayed':kinds.some(row=>row.retrying>0)?'retrying':'ok',kinds};
}
