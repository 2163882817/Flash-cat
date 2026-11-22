import type {PostDocument,PostInline} from '@lumi/contracts';
import type {ReactNode} from 'react';
export function PostBody({body,document,image}:{body:string;document?:PostDocument;image?:(id:string)=>ReactNode}){
 const inline=(nodes:PostInline[])=>nodes.map((n,i)=>n.type==='link'?<span key={i} className="post-external"><span>{n.text}</span><span className="post-link-confirm"><span>外部网址：{n.href}。请核对后访问。</span><a href={n.href} target="_blank" rel="noopener noreferrer nofollow ugc" referrerPolicy="no-referrer">确认访问外部网站</a></span></span>:n.bold?<strong key={i}>{n.text}</strong>:<span key={i}>{n.text}</span>);
 return <div className="safe-post-body">{document?document.blocks.map((b,i)=>b.type==='image'?<figure key={i}>{image?.(b.mediaId)??<figcaption>配图</figcaption>}</figure>:b.type==='list'?<ul key={i}>{b.items.map((nodes,j)=><li key={j}>{inline(nodes)}</li>)}</ul>:b.type==='heading'?<h2 key={i}>{inline(b.children)}</h2>:b.type==='quote'?<blockquote key={i}>{inline(b.children)}</blockquote>:<p key={i}>{inline(b.children)}</p>):body}</div>;
}
