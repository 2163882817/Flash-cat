import {load} from 'cheerio';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdir,rename,unlink,realpath} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {createServer} from 'node:net';

export const WIKI='https://wiki.biligame.com/lumi/';
export const CATALOG_URL=WIKI+encodeURIComponent('噜咪图鉴');
export const DAY=24*60*60*1000;
export const ELEMENTS=['普','水','火','草','电','土','飞','冰','龙','光','暗','格斗','超能','精灵','钢','王','神'];
const aliases={'小火喵':'fire','小叶鼠':'leaf','水母贝贝':'jelly','猫鲨':'shark','卡皮巴拉':'capy'};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const clean=value=>String(value??'').replace(/\s+/g,' ').trim();
export function attributes(value){
 const text=clean(value),parts=text.match(/格斗|超能|精灵|普|水|火|草|电|土|飞|冰|龙|光|暗|钢|王|神/g)??[];
 if(!parts.length||text.replace(/格斗|超能|精灵|普|水|火|草|电|土|飞|冰|龙|光|暗|钢|王|神|[\s,，、/]/g,''))throw Error('BWIKI属性格式发生变化');
 return [...new Set(parts)];
}
export function imageReference(url,file){
 if(!url)return null;
 const parsed=new URL(url,'https://patchwiki.biligame.com');
 if(parsed.protocol!=='https:'||parsed.hostname!=='patchwiki.biligame.com'||!parsed.pathname.startsWith('/images/lumi/')||parsed.username||parsed.password||!file?.endsWith('.png'))throw Error('BWIKI图片来源不符合预期');
 return {url:parsed.href,file};
}
export function parseCatalog(html){
 const $=load(html),seen=new Set(),rows=[];
 $('.lumiwikitableSingle').each((_,node)=>{
  const el=$(node),link=el.find('.lumiwikitableSingle-name a').first(),name=clean(link.text());
  if(!name||seen.has(name))throw Error('BWIKI图鉴名称缺失或重复');seen.add(name);
  const href=link.attr('href');if(!href)throw Error('BWIKI详情链接缺失');
  const url=new URL(href,WIKI);if(url.origin!==new URL(WIKI).origin||!url.pathname.startsWith('/lumi/')||url.search)throw Error('BWIKI详情地址不符合预期');
  const img=el.find('.lumiwikitableSingle-img img').first(),stage=Number(el.attr('data-param1'));
  rows.push({name,sourceUrl:url.href,attributes:attributes(el.attr('data-param2')),stage:[1,2,3].includes(stage)?stage:null,thumbnail:imageReference(img.attr('src'),img.attr('alt'))});
 });
 if(!rows.length)throw Error('BWIKI图鉴结构发生变化，未发布空图鉴');
 return rows;
}
export function parseDetail(html,name){
 const $=load(html),root=$('.lumiGuide.visible-lg').first();
 if(!root.length||!root.find('.lumiGuideInfor').length)throw Error('BWIKI详情结构发生变化：'+name);
 const fields={};root.find('.lumiGuideInfor span,.lumiGuideAttribute span').each((_,node)=>{
  const el=$(node),label=clean(el.text()).replace(/[：:]$/,'');
  if(['噜咪属性','噜咪类型','我克制','抵抗我','克制我','我抵抗','获取途径','攻击','防御','生命','工作','工种'].includes(label)&&el.next('span').length){
   const next=el.next('span');fields[label]=label==='工种'?next.find('img').map((_,img)=>clean($(img).attr('alt')).replace(/\.png$/,'')).get().filter(Boolean):clean(next.text());
  }
 });
 const number=label=>/^\d+(?:\.\d+)?$/.test(fields[label]??'')?Number(fields[label]):null;
 const portrait=root.find('.lumiGuideImg img').first(),skills=[],seen=new Set();
 for(const [selector,category]of [['.lumiGuideSkill-char','特性'],['.lumiGuideSkill-inherent','固有技能'],['.lumiGuideSkill-replace','可替换技能']]){
  root.find(selector+' .lumiGuideSkill-inforText').each((_,node)=>{
   const el=$(node),header=el.children('div').first(),spans=header.children('span'),title=clean(spans.length?spans.first().text():header.text()),description=clean(el.children('div').eq(1).text());
   if(!title)return;
   const icon=el.closest('.lumiGuideSkill-infor').find('.lumiGuideSkill-inforImg img').first();
   const skill={category,name:title,description,energy:spans.length?clean(spans.eq(1).text()):null,attribute:spans.length?clean(spans.eq(2).text()):null,power:spans.length?clean(spans.eq(3).text()):null,image:icon.length?imageReference(icon.attr('src'),icon.attr('alt')):null};
   const key=JSON.stringify(skill);if(!seen.has(key)){seen.add(key);skills.push(skill);}
  });
 }
 const evolutions=[];root.find('.lumiGuideEvolution.visible-lg').first().find('img').each((_,node)=>{
  const el=$(node),file=el.attr('alt');if(!/进化链图\d+\.png$/.test(file??''))return;
  const image=imageReference(el.attr('src'),file),level=clean(el.parent().next('div').find('span').first().text());
  if(image&&!evolutions.some(e=>e.image.file===file))evolutions.push({image,nextLevel:/^\d+$/.test(level)?Number(level):null});
 });
 return {attributes:fields['噜咪属性']?attributes(fields['噜咪属性']):null,type:fields['噜咪类型']||null,acquisition:fields['获取途径']||null,stats:{attack:number('攻击'),defense:number('防御'),health:number('生命'),work:number('工作')},jobs:fields['工种']??[],matchups:{strongAgainst:fields['我克制']??'',resistedBy:fields['抵抗我']??'',weakAgainst:fields['克制我']??'',resists:fields['我抵抗']??''},portrait:imageReference(portrait.attr('src'),portrait.attr('alt')),skills,evolutions};
}
export async function atomicJson(path,value){await mkdir(dirname(path),{recursive:true});const temporary=path+'.'+randomUUID()+'.tmp';await writeFile(temporary,JSON.stringify(value,null,2)+'\n','utf8');try{await rename(temporary,path);}catch(error){await unlink(temporary).catch(()=>{});throw error;}}
async function readJson(path){try{return JSON.parse(await readFile(path,'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw error;}}
async function syncLock(root){
 const canonical=await realpath(root),identity=hash(process.platform==='win32'?canonical.toLowerCase():canonical),server=createServer(socket=>socket.destroy());
 try{await new Promise((resolve,reject)=>{server.once('error',reject);const ready=()=>{server.off('error',reject);resolve();};if(process.platform==='win32')server.listen('\\\\.\\pipe\\lumi-wiki-sync-'+identity,ready);else server.listen({host:'127.0.0.1',port:61000+parseInt(identity.slice(0,8),16)%4000,exclusive:true},ready);});}catch(error){if(error.code==='EADDRINUSE')return null;throw error;}
 return ()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
}
export function isDue(snapshot,now=Date.now()){const time=Date.parse(snapshot?.checkedAt??'');return !Number.isFinite(time)||time>now||now-time>=DAY;}
async function mapLimit(items,limit,run){let index=0,failure;const values=new Array(items.length);await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(!failure&&index<items.length){const i=index++;try{values[i]=await run(items[i],i);}catch(error){failure??=error;}}}));if(failure)throw failure;return values;}
async function jsonRequest(params,fetcher){
 const url=new URL('api.php',WIKI);for(const [key,value]of Object.entries({...params,format:'json',formatversion:'2'}))url.searchParams.set(key,value);
 let last;for(let attempt=0;attempt<3;attempt++){
  try{const response=await fetcher(url.href,{headers:{'User-Agent':'LumiCampCatalogSync/1.0 (local community catalog)','Accept':'application/json'},signal:AbortSignal.timeout(25000),redirect:'error'});if(!response.ok)throw Error('BWIKI响应 '+response.status);const text=await response.text();if(text.length>12_000_000)throw Error('BWIKI响应过大');const data=JSON.parse(text);if(data.error)throw Error('BWIKI接口：'+data.error.code);return data;}catch(error){last=error;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));}
 }throw last;
}
function parseHtml(data){const text=data.parse?.text;if(typeof text==='string')return text;if(typeof text?.['*']==='string')return text['*'];throw Error('BWIKI未返回页面内容');}
function refsFor(record){return [record.thumbnail,record.portrait,...(record.skills??[]).map(s=>s.image),...(record.evolutions??[]).map(e=>e.image)].filter(Boolean);}
function pngInfo(bytes){if(bytes.length<24||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('BWIKI图片不是PNG');const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);if(!width||!height||width>8192||height>8192)throw Error('BWIKI图片尺寸不符合预期');return {width,height};}
export async function syncWiki({root,force=false,fetcher=fetch,now=Date.now(),log=console.log}={}){
 const output=resolve(root,'apps/mobile/src/catalog/wiki-catalog.json'),cacheRoot=resolve(root,'.cache/lumi-wiki'),statusPath=join(cacheRoot,'status.json');
 await mkdir(cacheRoot,{recursive:true});
 const old=await readJson(output);
 if(!force&&!isDue(old,now))return {status:'fresh',count:old.entries.filter(e=>!e.retired).length};
 const status=await readJson(statusPath);
 if(!force&&status?.nextAttemptAt&&Date.parse(status.nextAttemptAt)>now)return {status:'backoff',count:old?.entries?.length??0};
 const release=await syncLock(root);if(!release)return {status:'busy'};
 try{
  const catalog=await jsonRequest({action:'parse',page:'噜咪图鉴',prop:'text|revid'},fetcher),rows=parseCatalog(parseHtml(catalog));
  const previous=old?.entries??[],activePrevious=previous.filter(e=>!e.retired);
  if(activePrevious.length&&rows.length<activePrevious.length*0.85)throw Error('BWIKI条目数量异常下降，保留旧资料等待检查');
  const revisions=new Map();
  for(let i=0;i<rows.length;i+=50){const data=await jsonRequest({action:'query',prop:'revisions',rvprop:'ids|timestamp',titles:rows.slice(i,i+50).map(e=>e.name).join('|')},fetcher);for(const page of data.query?.pages??[])revisions.set(page.title.replaceAll('_',' '),page);}
  log('BWIKI图鉴：'+rows.length+'条，开始检查详情');
  const entries=await mapLimit(rows,3,async(row,index)=>{
   const revision=revisions.get(row.name),saved=previous.find(e=>e.pageId===revision?.pageid||e.name===row.name);
   // Rendered details also depend on transcluded templates and pages. Their
   // edits do not change the subject page revision, so parse each daily check.
   let detail=null,parsed=null;
   if(!revision?.missing){parsed=await jsonRequest({action:'parse',page:row.name,prop:'text|revid'},fetcher);detail=parseDetail(parseHtml(parsed),row.name);}
   const pageId=parsed?.parse?.pageid??revision?.pageid??null;
   const entry={...row,...detail,attributes:detail?.attributes??row.attributes,id:saved?.id??aliases[row.name]??('wiki-'+(pageId??hash(row.name).slice(0,16))),pageId,revision:parsed?.parse?.revid??null,sourceUpdatedAt:revision?.revisions?.[0]?.timestamp??null,detailAvailable:!!detail,retired:false};
   if((index+1)%25===0)log('详情 '+(index+1)+'/'+rows.length);
   return entry;
  });
  const ids=new Set();for(const entry of entries){if(ids.has(entry.id))throw Error('BWIKI图鉴ID重复');ids.add(entry.id);}
  const references=new Map();for(const entry of entries)for(const ref of refsFor(entry))references.set(ref.file,ref);
  const fileNames=[...references.keys()],fileInfo=new Map();
  for(let i=0;i<fileNames.length;i+=50){const data=await jsonRequest({action:'query',prop:'imageinfo',iiprop:'url|sha1|timestamp|size',titles:fileNames.slice(i,i+50).map(name=>'File:'+name).join('|')},fetcher);for(const page of data.query?.pages??[]){const info=page.imageinfo?.[0];if(info)fileInfo.set(page.title.replace(/^(?:File|文件):/,'').replaceAll('_',' '),info);}}
  log('开始校验原图：'+references.size+'张');
  const assets={},digestWrites=new Map();let processed=0;
  await mapLimit([...references],4,async([file,reference])=>{
   const info=fileInfo.get(file.replaceAll('_',' ')),url=imageReference(info?.url??reference.url,file).url,saved=old?.assets?.[file];
   if(saved&&saved.url===url&&info?.sha1&&saved.sourceSha1===info.sha1){try{const bytes=await readFile(resolve(root,'public'+saved.path));if(hash(bytes)===saved.sha256){assets[file]=saved;return;}}catch(error){if(error.code!=='ENOENT')throw error;}}
   let bytes;
   for(let attempt=0;attempt<3;attempt++)try{const response=await fetcher(url,{headers:{'User-Agent':'LumiCampCatalogSync/1.0','Referer':CATALOG_URL},signal:AbortSignal.timeout(25000),redirect:'error'});if(!response.ok)throw Error('BWIKI原图响应 '+response.status);if(Number(response.headers.get('content-length'))>8_000_000)throw Error('BWIKI原图过大');bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>8_000_000)throw Error('BWIKI原图过大');pngInfo(bytes);break;}catch(error){if(attempt===2)throw error;await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));}
   const digest=hash(bytes),path='/assets/lumi/wiki/'+digest+'.png';
   // Content-addressed paths make identical bytes from different file names collide on one target; write each digest once.
   let stored=digestWrites.get(digest);
   if(!stored){stored=(async()=>{await mkdir(resolve(root,'public/assets/lumi/wiki'),{recursive:true});const target=resolve(root,'public'+path),temporary=target+'.'+randomUUID()+'.tmp';await writeFile(temporary,bytes);await rename(temporary,target);})();digestWrites.set(digest,stored);}
   await stored;
   assets[file]={file,url,path,sha256:digest,sourceSha1:info?.sha1??null,bytes:bytes.length,...pngInfo(bytes)};
   processed++;if(processed%50===0)log('原图 '+processed+'/'+references.size);
  });
  const attach=ref=>ref?assets[ref.file]:null;
  for(const entry of entries){entry.thumbnail=attach(entry.thumbnail);entry.portrait=attach(entry.portrait);entry.skills=(entry.skills??[]).map(s=>({...s,image:attach(s.image)}));entry.evolutions=(entry.evolutions??[]).map(e=>({...e,image:attach(e.image)}));}
  const retired=previous.filter(e=>!ids.has(e.id)).map(e=>({...e,retired:true}));
  for(const entry of retired)for(const ref of refsFor(entry))if(ref?.file&&!assets[ref.file])assets[ref.file]=old.assets[ref.file];
  for(const entry of retired){entry.thumbnail=attach(entry.thumbnail);entry.portrait=attach(entry.portrait);entry.skills=(entry.skills??[]).map(s=>({...s,image:attach(s.image)}));entry.evolutions=(entry.evolutions??[]).map(e=>({...e,image:attach(e.image)}));}
  const timestamp=new Date(now).toISOString(),snapshot={schemaVersion:1,sourceUrl:CATALOG_URL,catalogRevision:catalog.parse.revid,checkedAt:timestamp,entries:[...entries,...retired],assets};
  await verifyWiki(snapshot,root);
  await atomicJson(output,snapshot);await atomicJson(statusPath,{lastSuccessAt:timestamp,lastError:null,nextAttemptAt:null});
  return {status:'updated',count:entries.length,images:Object.keys(assets).length,imagesDownloaded:processed,imagesReused:references.size-processed};
 }catch(error){await atomicJson(statusPath,{lastError:clean(error.message).slice(0,300),lastAttemptAt:new Date(now).toISOString(),nextAttemptAt:new Date(now+30*60*1000).toISOString()});throw error;}
 finally{await release();}
}
export async function verifyWiki(snapshot,root){
 if(snapshot?.schemaVersion!==1||!Array.isArray(snapshot.entries)||!snapshot.entries.length)throw Error('图鉴快照为空或版本不符');
 const seen=new Set();for(const record of snapshot.entries){if(!/^(?:fire|leaf|jelly|capy|shark|wiki-[a-z0-9]+)$/.test(record.id)||seen.has(record.id))throw Error('图鉴ID无效');seen.add(record.id);if(!record.name||!record.attributes?.length)throw Error('图鉴基本字段缺失');}
 for(const asset of Object.values(snapshot.assets)){
  imageReference(asset.url,asset.file);
  if(!/^\/assets\/lumi\/wiki\/[a-f0-9]{64}\.png$/.test(asset.path))throw Error('图鉴素材路径无效');
  const bytes=await readFile(resolve(root,'public'+asset.path));if(hash(bytes)!==asset.sha256)throw Error('图鉴素材校验失败：'+asset.file);pngInfo(bytes);
  if(/^[a-f0-9]{40}$/i.test(asset.sourceSha1??'')&&createHash('sha1').update(bytes).digest('hex')!==asset.sourceSha1.toLowerCase())throw Error('BWIKI原图SHA1不匹配：'+asset.file);
 }
 for(const record of snapshot.entries)for(const ref of refsFor(record))if(!ref?.sha256||snapshot.assets[ref.file]?.sha256!==ref.sha256)throw Error('图鉴素材引用不完整');
 return {count:snapshot.entries.filter(e=>!e.retired).length,images:Object.keys(snapshot.assets).length};
}
