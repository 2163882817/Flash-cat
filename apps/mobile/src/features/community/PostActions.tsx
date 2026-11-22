import { Bookmark, Heart, MessageCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Post } from '../../data';
import { seedComments } from '../../data';
import { useCamp } from '../../context';

export function PostActions({ post,hrefPrefix='' }: { post: Post;hrefPrefix?:string }) {
  const { state, like, favorite } = useCamp();
  const comments = [...seedComments, ...state.comments].filter(c => c.postId === post.id).length;
  const liked = state.liked.includes(post.id);
  const saved = state.favorites.includes(`post:${post.id}`);
  return <div className="post-actions">
    <button className={liked ? 'is-selected' : ''} aria-pressed={liked} onClick={() => like(post.id)}><Heart size={17} fill={liked ? 'currentColor' : 'none'} /><span>{liked ? '已喜欢' : '喜欢'}</span><span className="action-count">{post.likes + Number(liked)}</span></button>
    <Link to={`${hrefPrefix}/posts/${post.id}#comments`}><MessageCircle size={17} /><span>参与讨论</span>{comments > 0 && <span className="action-count">{comments}</span>}</Link>
    <button className={saved ? 'is-selected' : ''} aria-pressed={saved} onClick={() => favorite(`post:${post.id}`)}><Bookmark size={17} fill={saved ? 'currentColor' : 'none'} /><span>{saved ? '已收藏' : '收藏'}</span></button>
  </div>;
}
