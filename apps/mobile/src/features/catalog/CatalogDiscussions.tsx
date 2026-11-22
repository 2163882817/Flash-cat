import {useState} from 'react';
import {PublicTitleResults,PublicCatalogResults} from '../search/PublicSearchPage';
import {decodeFeedQuery} from '@lumi/contracts';
import {Link} from 'react-router-dom';

export function CatalogDiscussions({name,entryId}:{name:string;entryId:string}){
 const [expanded,setExpanded]=useState(false);
 let searchable=true;try{decodeFeedQuery({q:name});}catch{searchable=false;}
 return <section className="catalog-discussions" aria-label="资料相关讨论">
  <h2>作者关联{name}的讨论</h2>
  <p className="published-catalog-help">仅展示作者选择关联这份资料、且当前已审核公开的帖子。资料改名后关联仍保留；请核对帖子的适用版本。</p>
  <PublicCatalogResults key={entryId} entryId={entryId}/>
  <details onToggle={event=>setExpanded(event.currentTarget.open)}><summary>其他标题提及{name}的讨论</summary>
  {expanded&&<>
  {searchable?<><p className="published-catalog-help">按当前资料名称匹配公开帖子标题。同名提及不代表作者确认了资料关联；点开帖子可核对正文与适用版本。</p><PublicTitleResults key={name} query={name}/></>:<p className="published-catalog-help">当前名称超过搜索长度或包含换行等字符，无法自动按完整名称匹配。可<Link to="/search">前往搜索</Link>输入简短关键词查找公开讨论。</p>}
 </>}
  </details>
 </section>;
}
