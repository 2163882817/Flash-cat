import {beforeEach,expect,it,vi} from 'vitest';
const entry='123e4567-e89b-42d3-a456-426614174000',other='123e4567-e89b-42d3-a456-426614174001',id='123e4567-e89b-42d3-a456-426614174002';
const fields={name:'小火喵',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const input={expectedVersion:0,baseRevisionNo:1,fields,reason:'依据来源修订',evidenceUrl:'https://wiki.biligame.com/lumi/fire'};
const row={id,entryId:entry,version:1,currentVersion:1,baseRevisionNo:1,baseIsCurrent:true,state:'PENDING_REVIEW',review:null,fields,reason:input.reason,evidenceUrl:input.evidenceUrl,submittedBy:'editor-one',createdAt:'2026-11-12T12:09:01.421Z'};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('读取当前与历史提交绑定对象、版本及预期管理员',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({version:1,latest:row})).mockResolvedValueOnce(response({...row,entryId:other})).mockResolvedValueOnce(response({...row,version:2,currentVersion:2})).mockResolvedValueOnce(response({version:1,latest:{...row,entryId:other}}));vi.stubGlobal('fetch',fetcher);
 const {readCatalogEditState,readCatalogEditVersion}=await import('./admin-client');expect((await readCatalogEditState('editor-one',entry)).latest?.id).toBe(id);
 await expect(readCatalogEditVersion('editor-one',entry,1)).rejects.toMatchObject({status:0});await expect(readCatalogEditVersion('editor-one',entry,1)).rejects.toMatchObject({status:0});await expect(readCatalogEditState('editor-one',entry)).rejects.toMatchObject({status:0});
 expect(fetcher.mock.calls[0][1].headers['X-Expected-Admin']).toBe('editor-one');expect(fetcher.mock.calls[0][0]).toBe('/api/admin/v1/catalog/'+entry+'/edits');
});
it('失败后调用方重试原键和原内容，响应必须匹配提交',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'csrf'})).mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(response(row));vi.stubGlobal('fetch',fetcher);
 const {submitCatalogEdit}=await import('./admin-client');const key='123e4567-e89b-42d3-a456-426614174003';
 await expect(submitCatalogEdit('editor-one',entry,input,key)).rejects.toMatchObject({status:503});expect(await submitCatalogEdit('editor-one',entry,input,key)).toEqual(row);
 const posts=fetcher.mock.calls.filter(call=>call[1]?.method==='POST');expect(posts).toHaveLength(2);for(const call of posts){expect(JSON.parse(call[1].body)).toEqual(input);expect(call[1].headers).toMatchObject({'X-Expected-Admin':'editor-one','X-CSRF-Token':'csrf','Idempotency-Key':key});}
});
it('拒绝错对象、字段或被伪造的成功回执',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'csrf'})).mockResolvedValueOnce(response({...row,entryId:other})).mockResolvedValueOnce(response({...row,fields:{...fields,name:'篡改'}})).mockResolvedValueOnce(response({...row,state:'PUBLISHED'}));vi.stubGlobal('fetch',fetcher);
 const {submitCatalogEdit}=await import('./admin-client'),key='123e4567-e89b-42d3-a456-426614174003';for(let i=0;i<3;i++)await expect(submitCatalogEdit('editor-one',entry,input,key)).rejects.toMatchObject({status:0});
});
