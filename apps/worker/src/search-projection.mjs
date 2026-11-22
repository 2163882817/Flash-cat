import {publicQuestionFrom,publicCatalogFrom,publicLineupRoots,currentPublicLineup} from '@lumi/server-domain/public-visibility';

// One statement reads both visibility and generation from the same DB snapshot.
export async function readSearchProjection(db,kind,id){
 const content=kind==='lineups'?`SELECT jsonb_build_object('id',l.id,'revision',head.id,'title',head.payload->>'title',
   'body',concat_ws(' ',head.payload->>'strategy',head.payload->>'sequence',head.payload->>'limitations',
    head.payload->>'stage',head.payload->>'season',head.payload->>'investmentNotes',head.payload->>'testingNotes'),
   'version',head.payload->>'gameVersion','gameplay',head.payload->>'gameplayId','aliases','[]'::jsonb)
   ${publicLineupRoots} ${currentPublicLineup} WHERE l.id=state.target_id`:
 kind==='posts'?`SELECT jsonb_build_object('id',p.id,'revision',p.published_revision,'title',r.title,'body',r.plain_text,'version',r.version_label,'aliases','[]'::jsonb,'gameplay',COALESCE(r.template_data->>'gameplay','')) ${publicQuestionFrom} AND p.id=state.target_id`:
 `SELECT jsonb_build_object('id',e.id,'revision',p.id,'title',s.payload->>'name','body',COALESCE(s.payload->>'acquisition',''),'version',s.payload->>'gameVersion','aliases',COALESCE((SELECT jsonb_agg(a.alias ORDER BY a.alias) FROM catalog_aliases a WHERE a.entry_id=e.id),'[]'::jsonb),'gameplay','') ${publicCatalogFrom} WHERE e.id=state.target_id`;
 const result=await db.query(`SELECT state.generation,(${content}) AS document FROM search_index_objects state WHERE kind=$1 AND target_id=$2`,[kind,id]);
 const row=result.rows[0];if(!row)return null;
 return {kind,id,generation:row.generation,document:row.document?{...row.document,generation:row.generation,documentId:kind+'_'+id+'_'+row.generation}:null};
}

// Rebuild also retains tombstones for disappeared objects. No payload is copied into the queue.
export async function requestSearchRebuild(db,kinds=['posts','catalog']){return db.transaction(async tx=>{
 await tx.query("INSERT INTO search_index_objects(kind,target_id) SELECT 'posts',id FROM posts ON CONFLICT DO NOTHING",[]);
 await tx.query("INSERT INTO search_index_objects(kind,target_id) SELECT 'catalog',id FROM catalog_entries ON CONFLICT DO NOTHING",[]);
 if(kinds.includes('lineups'))await tx.query(`INSERT INTO search_index_objects(kind,target_id)
  SELECT 'lineups',l.id ${publicLineupRoots} ${currentPublicLineup} ON CONFLICT DO NOTHING`,[]);
 const changed=await tx.query('UPDATE search_index_objects SET generation=generation+1,priority=100,next_attempt_at=clock_timestamp(),pending_since=coalesce(pending_since,clock_timestamp()),attempts=0,last_error=NULL WHERE kind=ANY($1::text[]) RETURNING kind',[kinds]);
 return {queued:changed.rows.length};
});}
