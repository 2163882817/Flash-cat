const base='https://lumi.invalid';
const staticRoutes=new Set(['/','/search','/discover','/messages','/me','/me/records','/me/drafts','/me/questions','/create','/me/posts','/me/reports','/me/comment-appeals','/me/catalog-corrections','/me/catalog-bookmarks','/me/lineup-bookmarks','/questions','/questions/new','/events','/about','/settings/blocks','/settings/deletion','/local/me','/lumis','/lineups','/recruitments']);

// Return only a recognised client route. Never hand arbitrary URL input to navigation.
export function safeLoginReturn(value:unknown):string|null{
  if(typeof value!=='string'||value.length>2048||!value.startsWith('/')||value.startsWith('//')||/[\\\u0000-\u0020\u007f]/.test(value)||/%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(value))return null;
  try{
    const rawPath=value.split(/[?#]/,1)[0],decoded=decodeURIComponent(rawPath);
    if(/%2f|%5c|%25/i.test(rawPath)||decoded.split('/').some(part=>part==='.'||part==='..'))return null;
    const url=new URL(value,base),path=decodeURIComponent(url.pathname),lookup=path==='/'?path:path.replace(/\/$/,'');
    if(url.origin!==base||url.username||url.password||path.includes('\\'))return null;
    if(!staticRoutes.has(lookup)&&!/^\/lumis\/[A-Za-z0-9_-]+\/correct\/?$/.test(path)&&!/^\/me\/catalog-corrections\/[A-Za-z0-9_-]+\/?$/.test(path)&&!/^\/me\/comments\/[A-Za-z0-9_-]+\/appeal\/?$/.test(path)&&!/^\/me\/questions\/[A-Za-z0-9_-]+\/edit\/?$/.test(path)&&!/^\/questions\/[A-Za-z0-9_-]+\/report\/?$/.test(path)&&!/^\/(?:(?:local\/)?(?:posts|lumis|lineups|recruitments)|users|questions|events|me\/questions|me\/records\/recruitments)\/[A-Za-z0-9_-]+\/?$/.test(path))return null;
    return path+url.search+url.hash;
  }catch{return null;}
}

export function readLoginReturn(params:URLSearchParams){
  const values=params.getAll('returnTo');
  return values.length===1?safeLoginReturn(values[0]):null;
}
export function loginUrlForTarget(value:unknown){
  const target=safeLoginReturn(value);
  return target?'/login?'+new URLSearchParams({returnTo:target}).toString():'/login';
}
export function loginUrlFromLocation(location:{pathname:string;search:string;hash:string}){
  const target=location.pathname==='/login'||location.pathname==='/auth-policy'
    ?readLoginReturn(new URLSearchParams(location.search))
    :safeLoginReturn(location.pathname+location.search+location.hash);
  return loginUrlForTarget(target);
}
export function policyUrlWithReturn(url:string,target:string|null){
  if(!target)return url;
  const parsed=new URL(url,base);
  // Do not send the user's task URL to external policy providers.
  if(parsed.origin!==base||parsed.pathname!=='/auth-policy')return url;
  parsed.searchParams.set('returnTo',target);
  return parsed.pathname+parsed.search+parsed.hash;
}
