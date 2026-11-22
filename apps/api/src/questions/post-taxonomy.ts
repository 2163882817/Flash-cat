import {HttpException} from '@nestjs/common';
import {decodePostTaxonomyDictionary} from '@lumi/contracts';
import type {PostClassification} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
export const taxonomyColumns=`r.board_id,r.tag_ids,
 (SELECT jsonb_build_object('id',b.id,'name',b.name,'enabled',b.posting_enabled) FROM boards b WHERE b.id=r.board_id AND b.catalogued) AS board_term,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'enabled',t.enabled) ORDER BY t.id) FROM post_revision_tags rt JOIN post_taxonomy_tags t ON t.id=rt.tag_id WHERE rt.post_id=r.post_id AND rt.revision_no=r.revision_no),'[]'::jsonb) AS tag_terms`;
export interface TaxonomyRow {board_id?:string|null;tag_ids?:string[];board_term?:unknown;tag_terms?:unknown[]}
export function taxonomyFields(row:TaxonomyRow):PostClassification {
 if(!row.board_id&&!row.tag_ids?.length)return {};
 return {...(row.board_id?{boardId:row.board_id}:{}),...(row.tag_ids?.length?{tagIds:row.tag_ids}:{}),taxonomy:{...(row.board_term?{board:row.board_term as NonNullable<PostClassification['taxonomy']>['board']} :{}),tags:(row.tag_terms??[]) as NonNullable<PostClassification['taxonomy']>['tags']}};
}
export async function readPostTaxonomy(client:Pick<DatabaseSqlClient,'query'>){
 const boards=await client.query('SELECT id,slug,name,posting_enabled AS enabled FROM boards WHERE catalogued ORDER BY slug',[]);
 const tags=await client.query('SELECT id,slug,name,enabled FROM post_taxonomy_tags ORDER BY slug',[]);
 return decodePostTaxonomyDictionary({boards:boards.rows,tags:tags.rows});
}
export async function validateRevisionTaxonomy(tx:DatabaseSqlClient,input:PostClassification){
 if(input.boardId){const board=await tx.query('SELECT id FROM boards WHERE id=$1 AND catalogued AND posting_enabled FOR SHARE',[input.boardId]);if(!board.rows.length)throw new HttpException('板块已停用或不可用，请重新选择',422);}
 if(input.tagIds?.length){const tags=await tx.query('SELECT id FROM post_taxonomy_tags WHERE id=ANY($1::uuid[]) AND enabled ORDER BY id FOR SHARE',[input.tagIds]);if(tags.rows.length!==input.tagIds.length)throw new HttpException('标签已停用或不可用，请重新选择',422);}
}
export async function writeRevisionTaxonomy(tx:DatabaseSqlClient,postId:string,revision:number,input:PostClassification){
 // Classification belongs to the immutable revision, never the mutable post.
 for(const tag of input.tagIds??[])await tx.query('INSERT INTO post_revision_tags(post_id,revision_no,tag_id) VALUES($1,$2,$3)',[postId,revision,tag]);
}
