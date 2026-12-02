import { Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Avatar, PetArt, Tag } from '../../components';
import { useCamp } from '../../context';
import { postTypes } from '../../data';
import type { Post } from '../../data';
import { dateLabel } from '../../lib/camp';
import { PostActions } from './PostActions';

export function PostCard({ post,hrefPrefix='' }: { post: Post;hrefPrefix?:string }) {
  const { state, follow } = useCamp();
  const own = post.authorId === 'me';
  const followed = state.following.includes(post.authorId);
  return <article className="post-card">
    <div className="post-author"><Avatar pet={post.pet} /><div><span className="author-name">{post.author}</span><span className="post-date">{dateLabel(post.createdAt)}</span></div>{!own && <button className={`follow-button ${followed ? 'is-following' : ''}`} onClick={() => follow(post.authorId)} aria-pressed={followed}>{followed ? <><Check size={13} />已关注</> : '+ 关注'}</button>}</div>
    <div className="post-card-body"><div className="post-copy"><Link to={`${hrefPrefix}/posts/${post.id}`} className="post-title-link"><h2>{post.title}</h2></Link><div className="tags"><Tag>{postTypes[post.type]}</Tag>{post.tags.slice(0, 2).map(t => <span className="plain-tag" key={t}>{t}</span>)}</div><p className="post-excerpt">{post.body.split('\n')[0]}</p></div><Link to={`${hrefPrefix}/posts/${post.id}`} tabIndex={-1} className={`post-thumbnail pet-${post.pet}`} aria-hidden="true">{post.images?.[0] ? <img src={post.images[0]} alt="" className="uploaded-thumb" /> : <PetArt id={post.pet} />}</Link></div>
    <PostActions post={post} hrefPrefix={hrefPrefix} />
  </article>;
}
