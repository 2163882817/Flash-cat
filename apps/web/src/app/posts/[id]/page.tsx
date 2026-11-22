import {postTaxonomyLabel} from '@lumi/contracts';
import {PostBody} from '../../../lib/PostBody';
import {postDisplayTitle,POST_TYPE_LABELS,HOME_DIRECTIONS} from '@lumi/contracts';
import {communityOrigin} from '../../../lib/public-api';
import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {readPublicPost} from '../../../lib/public-posts.server';
export const dynamic='force-dynamic';
export const revalidate=0;
type Props={params:Promise<{id:string}>};
export async function generateMetadata({params}:Props):Promise<Metadata>{
 const post=await readPublicPost((await params).id);if(!post)notFound();
 const description=[...(post.body||postDisplayTitle(post)).replace(/\s+/g,' ')].slice(0,120).join('');
 return {title:postDisplayTitle(post),description,openGraph:{title:postDisplayTitle(post),description,type:'article'}};
}
export default async function PostPage({params}:Props){
 const post=await readPublicPost((await params).id);if(!post)notFound();
 const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'long',timeStyle:'short',hour12:false}).format(new Date(post.publishedAt));
 return <main id="main" className="reading-sheet"><nav aria-label="面包屑"><a href="/">公开分享</a><span aria-hidden="true"> / </span><span>分享详情</span></nav><article><h1>{postDisplayTitle(post)}</h1>{postTaxonomyLabel(post)&&<p className="post-meta">{postTaxonomyLabel(post)}</p>}<div className="post-meta"><time dateTime={post.publishedAt}>{time}</time><span>{POST_TYPE_LABELS[post.type??'QUESTION']} · {post.version}{post.gameplay?' · '+post.gameplay:''}{post.direction?' · '+HOME_DIRECTIONS[post.direction]:''}</span></div><div className="post-body public-post-body"><PostBody body={post.body} document={post.document} image={id=><img className="public-post-image" src={'/posts/'+post.id+'/images/'+post.images?.indexOf(id)} alt="作者发布的分享配图"/>}/></div>{Array.from({length:post.imageCount??(post.hasImage?1:0)},(_,i)=>post.document?.blocks.some(b=>b.type==='image'&&b.mediaId===post.images?.[i])?null:<img key={i} className="public-post-image" src={'/posts/'+post.id+'/images/'+i} alt={'作者发布的分享配图 '+(i+1)}/>)}<p className="sources"><a href={communityOrigin()+'/questions/'+post.id+'#comments-title'}>到社区参与评论</a></p><p className="sources"><a href={communityOrigin()+'/questions/'+post.id+'#safety-actions'}>举报这条分享或管理拉黑</a></p></article></main>;
}
