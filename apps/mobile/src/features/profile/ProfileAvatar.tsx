import {useEffect, useRef, useState} from 'react';
import {UserRound} from 'lucide-react';
import {useAccount} from '../auth/AccountContext';
import {withAuthLock} from '../auth/auth-client';
import {readOwnProfile} from './profile-client';
import './profile.css';

type AvatarProps = {compact?: boolean; mediaId?: string | null; owner?: string; privateImage?: boolean};
export function ProfileAvatar(props: AvatarProps) {
 return <AvatarImage key={[props.owner, props.mediaId, props.privateImage].join(':')} {...props}/>;
}
function AvatarImage({compact=false, mediaId, owner, privateImage=false}: AvatarProps) {
 const [source, setSource] = useState<string | null>(null);
 useEffect(() => {
  if (!mediaId || !owner) return;
  let active = true, url: string | undefined, request: AbortController | undefined, ticket = 0;
  function clear() { request?.abort(); if (url) URL.revokeObjectURL(url); url = undefined; }
  async function load() {
   clear(); const current = ++ticket; setSource(null);
   if (document.visibilityState !== 'visible') return;
   const controller = new AbortController(); request = controller;
   const read = async () => {
    const response = await fetch(privateImage ? '/api/v1/avatar-images/' + mediaId + '/preview' : '/api/v1/users/' + owner + '/avatar/' + mediaId, {
     credentials: privateImage ? 'include' : 'omit', cache: 'no-store', signal: controller.signal,
     headers: privateImage ? {'X-Expected-Account': owner!} : undefined
    });
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/webp') throw Error('头像不可用');
    return response.blob();
   };
   try {
    const blob = await (privateImage ? withAuthLock(read) : read());
    if (!active || current !== ticket || controller.signal.aborted) return;
    url = URL.createObjectURL(blob); setSource(url);
   } catch { /* Keep the system avatar when the image is no longer available. */ }
  }
  const focus = () => void load();
  window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus); void load();
  return () => { active = false; ticket++; clear(); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus); };
 }, [mediaId, owner, privateImage]);
 return <span className={'account-avatar' + (compact ? ' compact' : '')} aria-hidden="true">
  {source ? <img src={source} alt=""/> : <UserRound size={compact ? 21 : 32} strokeWidth={1.6}/>}
 </span>;
}

export function MyAccountAvatar({compact=false}: {compact?: boolean}) {
 const {user, generation, loading, verificationError} = useAccount();
 return user && !loading && !verificationError
  ? <OwnAvatar key={user.id + ':' + generation} owner={user.id} compact={compact}/>
  : <ProfileAvatar compact={compact}/>;
}
function OwnAvatar({owner, compact}: {owner: string; compact: boolean}) {
 const [mediaId, setMediaId] = useState<string | null>(null);
 const ticket = useRef(0);
 useEffect(() => {
  let active = true;
  async function load() {
   const current = ++ticket.current; setMediaId(null);
   if (document.visibilityState !== 'visible') return;
   try {
    const profile = await readOwnProfile();
    if (active && current === ticket.current && profile.userId === owner) setMediaId(profile.publishedProfile?.avatarMediaId ?? null);
   } catch { /* Revert to the system avatar if current identity cannot be verified. */ }
  }
  const refresh = () => void load();
  window.addEventListener('focus', refresh); window.addEventListener('lumi-profile-updated', refresh);
  document.addEventListener('visibilitychange', refresh); void load();
  return () => {active = false; ticket.current++; window.removeEventListener('focus', refresh); window.removeEventListener('lumi-profile-updated', refresh); document.removeEventListener('visibilitychange', refresh);};
 }, [owner]);
 return <ProfileAvatar compact={compact} owner={owner} mediaId={mediaId}/>;
}
