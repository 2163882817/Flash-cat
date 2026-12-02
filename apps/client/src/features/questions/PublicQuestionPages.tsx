import {NotificationReply} from '../notifications/NotificationReply';
import {usePageInteraction} from '../analytics/usePageInteraction';
import {PostBookmark} from './PostBookmark';
import {HelpfulFeedback} from './HelpfulFeedback';
import {PostLikes} from './PostLikes';
import {PublicFeed} from '../community/PublicFeed';
import {feedReturn} from '../community/feed-state';
import {PostBody} from './PostBody';
import {postDisplayTitle} from '@lumi/contracts';
import {PostTemplateMeta,PostCatalogLink} from './PostTemplateFields';
import {PostSafetyActions} from '../reports/PostSafetyActions';
import {useEffect,useState} from 'react';
import {Link,useLocation,useParams} from 'react-router-dom';
import {ArrowLeft,RefreshCw} from 'lucide-react';
import type {PublicQuestionDto} from '@lumi/contracts';
import {PublicQuestionError,readPublicQuestion} from './public-question-client';
import './questions.css';
const date=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
export function PublicQuestionListPage(){return <div className="public-feed-page"><PublicFeed/></div>;}
export function PublicQuestionDetailPage(){
 const {id}=useParams(),location=useLocation(),back=feedReturn(location.state);
 return <section className="surface question-page"><Link className="question-back" to={back?.path??'/questions'} state={back?{restoreFeed:back.key}:undefined}><ArrowLeft size={16}/>{back?'返回分享列表':'公开分享'}</Link><PublicQuestion key={id} id={id??''}/></section>;
}
function PublicQuestion({id}:{id:string}){
 const [post,setPost]=useState<PublicQuestionDto|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[unavailable,setUnavailable]=useState(false),[attempt,setAttempt]=useState(0),[imageFailed,setImageFailed]=useState(false);
 usePageInteraction('POST_VIEWED',!busy&&!error&&!!post,post?.id);
 useEffect(()=>{let active=true;const controller=new AbortController();setBusy(true);setPost(null);setError('');setUnavailable(false);setImageFailed(false);
  readPublicQuestion(id,controller.signal).then(value=>{if(active)setPost(value);}).catch(e=>{if(active){setError(e instanceof Error?e.message:'暂时无法读取提问。');setUnavailable(e instanceof PublicQuestionError&&e.status===404);}}).finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;controller.abort();};
 },[id,attempt]);
 if(busy)return <p className="question-state" role="status">正在读取提问…</p>;
 if(error)return <div className="question-state"><h1>{unavailable?'这篇内容暂时无法查看':'暂时无法读取提问'}</h1><p role={unavailable?'status':'alert'}>{error}</p><button className="button secondary" onClick={()=>setAttempt(value=>value+1)}><RefreshCw size={16}/>重新读取</button></div>;
 if(!post)return null;
 return <article><h1>{postDisplayTitle(post)}</h1><p className="question-help"><PostTemplateMeta value={{...post,body:''}}/> · {date(post.publishedAt)}</p><button className="button secondary" onClick={()=>setAttempt(value=>value+1)}><RefreshCw size={16}/>刷新内容</button><div className="question-body"><PostCatalogLink id={post.catalogEntryId}/><PostBody body={post.body} document={post.document} image={id=><img className="public-question-image" src={'/api/v1/posts/'+post.id+'/images/'+post.images?.indexOf(id)} alt="作者发布的分享配图" onError={()=>setImageFailed(true)}/>}/></div>{imageFailed&&<div className="question-feedback" role="status">配图暂时无法读取，请刷新内容核对最新状态。</div>}{Array.from({length:post.imageCount??(post.hasImage?1:0)},(_,i)=>post.document?.blocks.some(b=>b.type==='image'&&b.mediaId===post.images?.[i])?null:<img key={i} className="public-question-image" src={'/api/v1/posts/'+post.id+'/images/'+i} alt={'作者发布的分享配图 '+(i+1)} onError={()=>setImageFailed(true)}/>)}<PostBookmark postId={post.id}/><PostLikes postId={post.id}/>{post.type==='GUIDE'&&<HelpfulFeedback targetId={post.id} kind="GUIDE"/>}<PostSafetyActions postId={post.id}/><NotificationReply postId={post.id}/><PostComments postId={post.id} question={(post.type??'QUESTION')==='QUESTION'}/></article>;
}
import {PostComments} from '../comments/PostComments';
