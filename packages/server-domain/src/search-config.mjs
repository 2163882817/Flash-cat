export function readSearchConfig(env){
 const fields=[env.SEARCH_URL,env.SEARCH_API_KEY,env.SEARCH_POSTS_INDEX,env.SEARCH_CATALOG_INDEX],lineupsIndex=env.SEARCH_LINEUPS_INDEX||undefined;
 if(!lineupsIndex&&fields.every(value=>value===undefined||value===''))return undefined;
 if(fields.some(value=>!value))throw Error('SEARCH_CONFIGURATION_INVALID');
 const [raw,key,postsIndex,catalogIndex]=fields;let url;try{url=new URL(raw);}catch{throw Error('SEARCH_CONFIGURATION_INVALID');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/'||url.protocol==='http:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||key.length<16||key.length>512||/[\s\x00-\x1f\x7f]/.test(key)||![postsIndex,catalogIndex].every(index=>/^[a-zA-Z0-9_-]{1,100}$/.test(index))||postsIndex===catalogIndex)throw Error('SEARCH_CONFIGURATION_INVALID');
 if(lineupsIndex&&(!/^[a-zA-Z0-9_-]{1,100}$/.test(lineupsIndex)||[postsIndex,catalogIndex].includes(lineupsIndex)))throw Error('SEARCH_CONFIGURATION_INVALID');
 return {url:url.origin,key,postsIndex,catalogIndex,...lineupsIndex?{lineupsIndex}:{}};
}
