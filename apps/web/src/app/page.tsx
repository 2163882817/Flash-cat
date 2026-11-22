import {postTaxonomyLabel} from '@lumi/contracts';
import {postDisplayTitle,POST_TYPE_LABELS} from '@lumi/contracts';
import {readPublicPosts} from '../lib/public-posts.server';
export const dynamic='force-dynamic';
export const revalidate=0;
export default async function Home({searchParams}:{searchParams:Promise<{cursor?:string}>}){
 const {cursor}=await searchParams;const page=await readPublicPosts(typeof cursor==='string'?cursor:undefined);
 return <main id="main" className="reading-sheet"><h1>在营地，读一份分享</h1><p>这里展示已通过审核的攻略、提问、晒宠、家园与闲聊。</p>{page.items.length?<ul className="public-question-list">{page.items.map(post=><li key={post.id}><h2><a href={'/posts/'+post.id}>{postDisplayTitle(post)}</a></h2><p className="post-meta">{POST_TYPE_LABELS[post.type??'QUESTION']} · {post.version}{post.hasImage?' · 含配图':''}{postTaxonomyLabel(post)?' · '+postTaxonomyLabel(post):''}</p></li>)}</ul>:<p className="note">还没有可公开阅读的分享，审核通过后会出现在这里。</p>}{page.nextCursor&&<a className="reading-action" href={'/?cursor='+encodeURIComponent(page.nextCursor)}>下一页分享</a>}</main>;
}
