import {ContractValidationError,decodeObjectId} from './core.ts';

export type PostInline={type:'text';text:string;bold?:true}|{type:'link';text:string;href:string};
export type PostBlock={type:'paragraph'|'heading'|'quote';children:PostInline[]}|{type:'list';items:PostInline[][]}|{type:'image';mediaId:string};
export interface PostDocument {version:1;blocks:PostBlock[]}
const fail=():never=>{throw new ContractValidationError('document');};
function obj(v:unknown){if(!v||typeof v!=='object'||Array.isArray(v))return fail();return v as Record<string,unknown>;}
function keys(v:Record<string,unknown>,allowed:string[]){if(Object.keys(v).some(k=>!allowed.includes(k)))fail();}
function text(v:unknown){if(typeof v!=='string'||v.length>60000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(v))return fail();return v.replace(/\r\n?/g,'\n');}
export function safePostLink(v:unknown){const s=text(v);if(s.length>2048||/[\s\\<>]/u.test(s))return fail();let url:URL;try{url=new URL(s);}catch{return fail();}if(url.protocol!=='https:'||url.username||url.password||!url.hostname)return fail();return url.href.replace(/\(/g,'%28').replace(/\)/g,'%29');}
export function decodePostDocument(value:unknown,mediaIds?:readonly string[]):PostDocument{
 const d=obj(value);keys(d,['version','blocks']);if(d.version!==1||!Array.isArray(d.blocks)||d.blocks.length>500)return fail();
 let count=0,links=0;const images=new Set<string>();
 function inline(v:unknown):PostInline[]{if(!Array.isArray(v)||v.length>500)return fail();return v.map(value=>{if(++count>2000)return fail();const n=obj(value);if(n.type==='text'){keys(n,['type','text','bold']);if(n.bold!==undefined&&n.bold!==true)return fail();return {type:'text',text:text(n.text),...(n.bold?{bold:true as const}:{})};}if(n.type==='link'){keys(n,['type','text','href']);if(++links>5)return fail();return {type:'link',text:text(n.text),href:safePostLink(n.href)};}return fail();});}
 const blocks:PostBlock[]=d.blocks.map(value=>{const b=obj(value);if(b.type==='image'){keys(b,['type','mediaId']);const id=decodeObjectId(b.mediaId);if(images.has(id)||images.size>=9||(mediaIds&&!mediaIds.includes(id)))return fail();images.add(id);return {type:'image',mediaId:id};}if(b.type==='list'){keys(b,['type','items']);if(!Array.isArray(b.items)||!b.items.length||b.items.length>100)return fail();return {type:'list',items:b.items.map(inline)};}if(b.type==='paragraph'||b.type==='heading'||b.type==='quote'){keys(b,['type','children']);return {type:b.type,children:inline(b.children)};}return fail();});
 const result:PostDocument={version:1,blocks};if([...postDocumentText(result)].length>30000)return fail();return result;
}
export function postDocumentText(d:PostDocument){const inline=(nodes:PostInline[])=>nodes.map(n=>n.text).join('');return d.blocks.map(b=>b.type==='image'?'':b.type==='list'?b.items.map(inline).join('\n'):inline(b.children)).filter(Boolean).join('\n').trim();}
export function postMediaIds(v:{mediaId?:string;mediaIds?:readonly string[]}){return v.mediaIds?[...v.mediaIds]:v.mediaId?[v.mediaId]:[];}
export function decodePostMediaIds(value:unknown):string[]{if(!Array.isArray(value)||value.length>9)return fail();const ids=value.map(decodeObjectId);if(new Set(ids).size!==ids.length)return fail();return ids;}

// A deliberately small authoring syntax. HTML is always literal text, never parsed.
const unescapeSource=(s:string)=>s.replace(/\\(n|.)/g,(_,c:string)=>c==='n'?'\n':c);
function inlineSource(line:string):PostInline[]{
 const result:PostInline[]=[];let literal='';const flush=()=>{if(literal){result.push({type:'text',text:literal});literal='';}};
 // Index unescaped delimiters once. Malformed text such as 30,000 '[' must
 // remain cheap to edit rather than scanning the remaining line per character.
 const positions:Record<string,number[]>={'**':[],'](':[],')':[]};
 for(let i=0;i<line.length;i++){if(line[i]==='\\'){i++;continue;}for(const token of ['**','](',')'])if(line.startsWith(token,i))positions[token].push(i);}
 const closing=(token:string,start:number)=>{const found=positions[token];let low=0,high=found.length;while(low<high){const mid=(low+high)>>>1;if(found[mid]<start)low=mid+1;else high=mid;}return found[low]??-1;};
 for(let i=0;i<line.length;){
  if(line[i]==='\\'&&i+1<line.length){literal+=line[i+1]==='n'?'\n':line[i+1];i+=2;continue;}
  if(line.startsWith('**',i)){const end=closing('**',i+2);if(end>i+2){flush();result.push({type:'text',text:unescapeSource(line.slice(i+2,end)),bold:true});i=end+2;continue;}}
  if(line[i]==='['){const mid=closing('](',i+1),end=mid<0?-1:closing(')',mid+2);if(mid>i+1&&end>mid+2){flush();result.push({type:'link',text:unescapeSource(line.slice(i+1,mid)),href:line.slice(mid+2,end)});i=end+1;continue;}}
  literal+=line[i++];
 }
 flush();return result;
}
export function composePostDocument(source:string):PostDocument{
 const blocks:PostBlock[]=[];for(const line of source.replace(/\r\n?/g,'\n').split('\n')){const image=/^!\[配图\]\(media:([^)]+)\)$/.exec(line);if(image){blocks.push({type:'image',mediaId:image[1]});continue;}if(line.startsWith('- ')){const last=blocks.at(-1);if(last?.type==='list')last.items.push(inlineSource(line.slice(2)));else blocks.push({type:'list',items:[inlineSource(line.slice(2))]});}else blocks.push({type:line.startsWith('## ')?'heading':line.startsWith('> ')?'quote':'paragraph',children:inlineSource(line.replace(/^(## |> )/,''))});}return decodePostDocument({version:1,blocks});
}
export function postDocumentSource(d:PostDocument){const escape=(s:string)=>s.replace(/\\/g,'\\\\').replace(/\n/g,'\\n').replace(/([*\[\]#>!\-])/g,'\\$1');const inline=(nodes:PostInline[])=>nodes.map(n=>n.type==='link'?`[${escape(n.text)}](${n.href.replace(/\(/g,'%28').replace(/\)/g,'%29')})`:n.bold?`**${escape(n.text)}**`:escape(n.text)).join('');return d.blocks.map(b=>b.type==='image'?`![配图](media:${b.mediaId})`:b.type==='list'?b.items.map(n=>'- '+inline(n)).join('\n'):(b.type==='heading'?'## ':b.type==='quote'?'> ':'')+inline(b.children)).join('\n');}
