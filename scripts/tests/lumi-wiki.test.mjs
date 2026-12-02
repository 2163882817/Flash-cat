import {test} from 'node:test';
import assert from 'node:assert/strict';
import {access,mkdir,mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {basename,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {atomicJson,DAY,imageReference,isDue,parseCatalog,parseDetail,syncWiki,verifyWiki} from '../lib/lumi-wiki.mjs';

const parent=resolve(fileURLToPath(new URL('../../artifacts/qa/lumi-wiki-tests/',import.meta.url)));
async function fixture(run){
  await mkdir(parent,{recursive:true});
  const root=resolve(await mkdtemp(join(parent,'fixture-')));
  try{await run(root);}finally{
    assert.equal(dirname(root),parent);assert.ok(basename(root).startsWith('fixture-'));
    await rm(root,{recursive:true,force:true});
  }
}
const name='测试噜咪',file='测试噜咪.png',imageUrl='https://patchwiki.biligame.com/images/lumi/test/test.png';
function catalog(elements='飞钢'){
  return `<div class="lumiwikitableSingle" data-param1="2" data-param2="${elements}"><div class="lumiwikitableSingle-name"><a href="/lumi/${encodeURIComponent(name)}">${name}</a></div><div class="lumiwikitableSingle-img"><img src="${imageUrl}" alt="${file}"></div></div>`;
}
const iconFile='蓄力冲击图标.png';
const skill=icon=>`<div class="lumiGuideSkill-infor">${icon?`<div class="lumiGuideSkill-inforImg"><img src="${imageUrl}" alt="${icon}"></div>`:''}<div class="lumiGuideSkill-inforText"><div><span>蓄力冲击</span></div><div>原始技能说明。</div></div></div>`;
const detail=`<div class="lumiGuide visible-lg"><div class="lumiGuideInfor"><span>噜咪属性：</span><span>飞钢</span><span>噜咪类型</span><span>山地</span><span>获取途径</span><span></span><span>工种</span><span><img alt="搬运.png"></span></div><div class="lumiGuideAttribute"><span>攻击</span><span>0</span><span>防御</span><span></span><span>生命</span><span>12.5</span><span>工作</span><span>0</span><span>我抵抗</span><span></span></div><div class="lumiGuideImg"><img src="${imageUrl}" alt="${file}"></div><div class="lumiGuideSkill-inherent">${skill(iconFile)}${skill(iconFile)}</div><div class="lumiGuideSkill-char"><div class="lumiGuideSkill-inforText"><div>营地伙伴</div><div>只保留原始描述。</div></div></div></div><div class="lumiGuide visible-xs"><div class="lumiGuideInfor"><span>噜咪属性</span><span>火</span></div><div class="lumiGuideSkill-inherent"><div class="lumiGuideSkill-inforText"><div><span>移动端重复内容</span></div><div>不应抓取。</div></div></div></div>`;
const now=Date.parse('2026-10-30T08:00:00Z');
function png(){const bytes=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);bytes.writeUInt32BE(4,16);bytes.writeUInt32BE(6,20);return bytes;}
function fakeFetcher({catalogHtml=catalog(),detailHtml=detail,image=png()}={}){
  const calls=[];
  const fetcher=async raw=>{
    const url=new URL(raw);calls.push(url.href);
    if(url.hostname==='patchwiki.biligame.com')return new Response(image,{status:200,headers:{'content-length':String(image.length)}});
    assert.equal(url.origin,'https://wiki.biligame.com');
    let data;
    if(url.searchParams.get('action')==='parse')data={parse:{pageid:101,revid:2,text:url.searchParams.get('page')==='噜咪图鉴'?catalogHtml:detailHtml}};
    else if(url.searchParams.get('prop')==='revisions')data={query:{pages:[{pageid:101,title:name,revisions:[{revid:2,timestamp:'2026-10-30T07:00:00Z'}]}]}};
    else if(url.searchParams.get('prop')==='imageinfo')data={query:{pages:[{title:'File:'+file,imageinfo:[{url:imageUrl,sha1:'fixture-source-sha1'}]}]}};
    else assert.fail('unexpected fake request');
    return new Response(JSON.stringify(data),{status:200});
  };
  return {fetcher,calls};
}

test('图鉴解析保留连写及中文逗号双属性、阶段和来源',()=>{
  for(const elements of ['飞钢','飞，钢','飞、钢']){
    const rows=parseCatalog(catalog(elements));assert.equal(rows.length,1);assert.deepEqual(rows[0].attributes,['飞','钢']);assert.equal(rows[0].stage,2);assert.equal(rows[0].name,name);assert.equal(rows[0].thumbnail.url,imageUrl);
  }
});
test('空图鉴、重复名称和未知属性拒绝发布',()=>{
  assert.throws(()=>parseCatalog('<div>页面结构改变</div>'),/图鉴结构发生变化/);
  assert.throws(()=>parseCatalog(catalog()+catalog()),/名称缺失或重复/);
  assert.throws(()=>parseCatalog(catalog('飞钢未知')),/属性格式发生变化/);
});
test('详情只读取桌面结构，保留数值0和空值，技能去重且不补参数',()=>{
  const record=parseDetail(detail,name);assert.deepEqual(record.attributes,['飞','钢']);assert.equal(record.type,'山地');assert.equal(record.acquisition,null);
  assert.deepEqual(record.stats,{attack:0,defense:null,health:12.5,work:0});assert.deepEqual(record.jobs,['搬运']);assert.equal(record.matchups.resists,'');
  assert.deepEqual(record.skills,[{category:'特性',name:'营地伙伴',description:'只保留原始描述。',energy:null,attribute:null,power:null,image:null},{category:'固有技能',name:'蓄力冲击',description:'原始技能说明。',energy:'',attribute:'',power:'',image:{url:imageUrl,file:iconFile}}]);
  assert.deepEqual(record.evolutions,[]);assert.equal(record.portrait.file,file);
});
test('详情缺少桌面信息区时拒绝猜测数据',()=>{
  assert.throws(()=>parseDetail('<div class="lumiGuide visible-xs"><div class="lumiGuideInfor"></div></div>',name),/详情结构发生变化/);
  assert.throws(()=>parseDetail('<div class="lumiGuide visible-lg"></div>',name),/详情结构发生变化/);
});
test('图片地址限定HTTPS官方图片域及lumi路径',()=>{
  assert.deepEqual(imageReference(imageUrl,file),{url:imageUrl,file});assert.equal(imageReference(null,file),null);
  for(const url of ['https://example.com/images/lumi/x.png','http://patchwiki.biligame.com/images/lumi/x.png','https://patchwiki.biligame.com.evil.test/images/lumi/x.png','https://user:pass@patchwiki.biligame.com/images/lumi/x.png','https://patchwiki.biligame.com/images/other/x.png','javascript:alert(1)'])assert.throws(()=>imageReference(url,file),/图片来源不符合预期/);
  assert.throws(()=>imageReference(imageUrl,'fixture.jpg'),/图片来源不符合预期/);
});
test('刷新期限按24小时边界判断，未来时间和无效时间需重新检查',()=>{
  assert.equal(isDue({checkedAt:new Date(now-DAY+1).toISOString()},now),false);
  assert.equal(isDue({checkedAt:new Date(now-DAY).toISOString()},now),true);
  assert.equal(isDue({checkedAt:new Date(now+1).toISOString()},now),true);
  for(const snapshot of [undefined,{}, {checkedAt:'broken'}])assert.equal(isDue(snapshot,now),true);
});
test('原子JSON替换发布完整文档，序列化失败保留旧文件',()=>fixture(async root=>{
  const path=join(root,'snapshot.json');await atomicJson(path,{version:1,entries:['old']});
  const before=await readFile(path,'utf8'),circular={};circular.self=circular;
  await assert.rejects(atomicJson(path,circular),/circular/i);assert.equal(await readFile(path,'utf8'),before);
  await atomicJson(path,{version:2,entries:['new']});assert.deepEqual(JSON.parse(await readFile(path,'utf8')),{version:2,entries:['new']});assert.deepEqual(await readdir(root),['snapshot.json']);
}));
test('隔离同步成功校验原图并在24小时内直接复用，不发网络请求',()=>fixture(async root=>{
  const fake=fakeFetcher(),result=await syncWiki({root,fetcher:fake.fetcher,now,log:()=>{}});
  assert.deepEqual(result,{status:'updated',count:1,images:2,imagesDownloaded:2,imagesReused:0});const snapshot=JSON.parse(await readFile(join(root,'apps/client/src/catalog/wiki-catalog.json'),'utf8'));
  assert.deepEqual(await verifyWiki(snapshot,root),{count:1,images:2});assert.deepEqual(snapshot.entries[0].attributes,['飞','钢']);assert.equal(snapshot.entries[0].thumbnail.path,snapshot.entries[0].portrait.path);
  assert.equal(snapshot.entries[0].skills[1].image.file,iconFile);assert.equal(snapshot.entries[0].skills[1].image.sha256,snapshot.assets[iconFile].sha256);assert.equal(snapshot.entries[0].skills[0].image,null);
  assert.deepEqual(await syncWiki({root,now:now+DAY-1,fetcher:()=>assert.fail('fresh snapshot must not fetch'),log:()=>{}}),{status:'fresh',count:1});
}));
test('同目录并发同步返回busy，持有者失败后可重新同步',()=>fixture(async root=>{
  let enter,release;
  const entered=new Promise(resolve=>{enter=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const broken=fakeFetcher({catalogHtml:'<div>changed</div>'});
  const first=syncWiki({root,force:true,now,log:()=>{},fetcher:async(...args)=>{enter();await gate;return broken.fetcher(...args);}});
  const rejected=assert.rejects(first,/图鉴结构发生变化/);
  try{
    await entered;
    assert.deepEqual(await syncWiki({root,force:true,now,log:()=>{},fetcher:()=>assert.fail('busy sync must not fetch')}),{status:'busy'});
  }finally{release();await rejected;}
  const good=fakeFetcher();
  assert.deepEqual(await syncWiki({root,force:true,now:now+1,log:()=>{},fetcher:good.fetcher}),{status:'updated',count:1,images:2,imagesDownloaded:2,imagesReused:0});
}));
test('主体revid未变仍重新解析模板渲染的技能与进化资料',()=>fixture(async root=>{
  await syncWiki({root,fetcher:fakeFetcher().fetcher,now,log:()=>{}});
  const evolution=`<div class="lumiGuideEvolution visible-lg"><div><img src="${imageUrl}" alt="测试噜咪进化链图1.png"></div><div><span>20</span></div></div>`;
  const changed=detail.replace('原始技能说明。','模板更新后的技能说明。').replace('<div class="lumiGuideSkill-inherent">',evolution+'<div class="lumiGuideSkill-inherent">');
  const fake=fakeFetcher({detailHtml:changed});await syncWiki({root,force:true,fetcher:fake.fetcher,now:now+DAY,log:()=>{}});
  const snapshot=JSON.parse(await readFile(join(root,'apps/client/src/catalog/wiki-catalog.json'),'utf8')),entry=snapshot.entries[0];
  assert.equal(entry.revision,2);assert.ok(entry.skills.some(s=>s.description==='模板更新后的技能说明。'));
  assert.equal(entry.evolutions.length,1);assert.equal(entry.evolutions[0].nextLevel,20);
  assert.ok(fake.calls.some(url=>new URL(url).searchParams.get('page')===name));
}));
test('7条移除1条且共享图更新仍发布完整快照，保留移除项详情及旧ID',()=>fixture(async root=>{
  const names=Array.from({length:7},(_,i)=>name+(i+1));let active=names,bytes=png();
  const fetcher=async raw=>{
    const url=new URL(raw);if(url.hostname==='patchwiki.biligame.com')return new Response(bytes);
    let data;
    if(url.searchParams.get('action')==='parse'){
      const page=url.searchParams.get('page');
      const html=page==='噜咪图鉴'?active.map(n=>catalog().replace('/lumi/'+encodeURIComponent(name),'/lumi/'+encodeURIComponent(n)).replace('>'+name+'</a>','>'+n+'</a>')).join(''):detail;
      data={parse:{pageid:101+names.indexOf(page),revid:2,text:html}};
    }else if(url.searchParams.get('prop')==='revisions')data={query:{pages:active.map(n=>({pageid:101+names.indexOf(n),title:n,revisions:[{revid:2,timestamp:'2026-10-30T07:00:00Z'}]}))}};
    else if(url.searchParams.get('prop')==='imageinfo')data={query:{pages:[{title:'File:'+file,imageinfo:[{url:imageUrl,sha1:createHash('sha1').update(bytes).digest('hex')}]}]}};
    else assert.fail('unexpected fixture request');
    return new Response(JSON.stringify(data));
  };
  await syncWiki({root,fetcher,now,log:()=>{}});
  const path=join(root,'apps/client/src/catalog/wiki-catalog.json'),before=JSON.parse(await readFile(path,'utf8')),removed=before.entries.at(-1);
  active=names.slice(0,6);bytes=png();bytes.writeUInt32BE(8,16);
  assert.deepEqual(await syncWiki({root,force:true,fetcher,now:now+DAY,log:()=>{}}),{status:'updated',count:6,images:2,imagesDownloaded:2,imagesReused:0});
  const after=JSON.parse(await readFile(path,'utf8')),retired=after.entries.find(e=>e.id===removed.id);
  assert.equal(after.entries.length,7);assert.equal(retired.name,removed.name);assert.equal(retired.retired,true);
  assert.deepEqual(retired.skills.map(s=>[s.category,s.name,s.description]),removed.skills.map(s=>[s.category,s.name,s.description]));assert.deepEqual(retired.stats,removed.stats);
  assert.equal(retired.skills[1].image.file,iconFile);assert.equal(retired.skills[1].image.sha256,after.assets[iconFile].sha256);assert.notEqual(retired.skills[1].image.sha256,removed.skills[1].image.sha256);
  assert.notEqual(retired.thumbnail.sha256,removed.thumbnail.sha256);assert.equal(retired.thumbnail.sha256,after.assets[file].sha256);assert.equal(retired.portrait.sha256,after.assets[file].sha256);
  assert.deepEqual(await verifyWiki(after,root),{count:6,images:2});
}));
for(const failure of ['catalog','detail','image'])test('同步'+failure+'失败保留旧完整快照及原图，并释放同步锁',()=>fixture(async root=>{
  const fake=fakeFetcher();await syncWiki({root,fetcher:fake.fetcher,now,log:()=>{}});
  const path=join(root,'apps/client/src/catalog/wiki-catalog.json'),before=await readFile(path,'utf8');
  const broken=fakeFetcher(failure==='catalog'?{catalogHtml:'<div>changed</div>'}:failure==='detail'?{detailHtml:'<div>changed</div>'}:{image:Buffer.from('not a PNG')});
  // Change the revision and SHA1 to require revalidation instead of cache reuse.
  const fetcher=async(...args)=>{
    const response=await broken.fetcher(...args);if(new URL(args[0]).hostname==='patchwiki.biligame.com')return response;
    const data=await response.json();if(data.query?.pages?.[0]?.revisions)data.query.pages[0].revisions[0].revid=3;if(data.query?.pages?.[0]?.imageinfo)data.query.pages[0].imageinfo[0].sha1='changed-source';return new Response(JSON.stringify(data),{status:200});
  };
  await assert.rejects(syncWiki({root,force:true,fetcher,now:now+DAY,log:()=>{}}));
  assert.equal(await readFile(path,'utf8'),before);assert.deepEqual(await verifyWiki(JSON.parse(before),root),{count:1,images:2});
  await assert.rejects(access(join(root,'.cache/lumi-wiki/sync.lock')),{code:'ENOENT'});
  const status=JSON.parse(await readFile(join(root,'.cache/lumi-wiki/status.json'),'utf8'));assert.ok(status.lastError);assert.equal(status.nextAttemptAt,new Date(now+DAY+30*60*1000).toISOString());
}));
