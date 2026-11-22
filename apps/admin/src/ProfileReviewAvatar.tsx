import {useEffect, useState} from 'react';
export function ProfileReviewAvatar({revisionId, variant, mediaId}: {
 revisionId: string; variant: 'submitted' | 'public'; mediaId: string | null;
}) {
 const [source, setSource] = useState<string | null>(null);
 const [failed, setFailed] = useState(false);
 useEffect(() => {
  let active = true, url: string | undefined;
  const controller = new AbortController(); setSource(null); setFailed(false);
  if (mediaId) void fetch('/api/admin/v1/profile-reviews/' + revisionId + '/avatar/' + variant, {
   credentials: 'include', cache: 'no-store', signal: controller.signal
  }).then(async response => {
   if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/webp') throw Error();
   const blob = await response.blob();
   if (active) {url = URL.createObjectURL(blob); setSource(url);}
  }).catch(() => {if (active) setFailed(true);});
  return () => {active = false; controller.abort(); if (url) URL.revokeObjectURL(url);};
 }, [revisionId, variant, mediaId]);
 return <div className="review-avatar"><span>{variant === 'submitted' ? '待审头像' : '当前公开头像'}</span>
  {!mediaId ? <span>系统默认</span> : source ? <a href={source} target="_blank" rel="noopener noreferrer" aria-label="查看头像大图"><img src={source} alt={variant === 'submitted' ? '待审核头像预览' : '当前公开头像预览'}/></a> : <span role="status">{failed ? '头像不可用，请刷新核对' : '正在读取头像…'}</span>}
 </div>;
}
