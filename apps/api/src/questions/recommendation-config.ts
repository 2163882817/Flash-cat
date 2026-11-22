import {decodeRecommendationConfig} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
type Row={revision:number;weights:unknown;featured:unknown;reason:string;updated_at:Date;editor:string|null};
export const recommendationConfigDto=(row:Row)=>decodeRecommendationConfig({revision:row.revision,weights:row.weights,featured:row.featured,reason:row.reason,updatedAt:new Date(row.updated_at).toISOString(),editor:row.editor});
export const recommendationConfigSelect=`SELECT r.*,a.login_name AS editor FROM recommendation_revisions r LEFT JOIN admin_accounts a ON a.id=r.admin_id`;
export async function readRecommendationConfig(tx:Pick<DatabaseSqlClient,'query'>,lock:'SHARE'|'UPDATE'='SHARE'){
 const head=await tx.query('SELECT revision FROM recommendation_head WHERE id=1 FOR '+lock,[]),revision=(head.rows[0] as {revision:number}|undefined)?.revision;
 if(!revision)throw Error('推荐配置未就绪');const row=await tx.query(recommendationConfigSelect+' WHERE r.revision=$1',[revision]);return recommendationConfigDto(row.rows[0] as Row);
}
