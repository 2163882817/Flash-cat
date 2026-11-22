import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {canonicalPostInput,composePostDocument,decodeCommunityPostInput,decodePostDocument,postDocumentSource,postDocumentText,postMediaIds} from '../src/index.ts';

describe('多图与富文本契约',()=>{
 const ids=Array.from({length:10},()=>randomUUID());
 const base={type:'CHAT',title:'',body:'分享'};
 it('允许0至9张有序且不重复的配图，单图兼容原格式',()=>{
  expect(postMediaIds(decodeCommunityPostInput({...base,mediaIds:ids.slice(0,9)}))).toEqual(ids.slice(0,9));
  expect(decodeCommunityPostInput({...base,mediaIds:[ids[0]]}).mediaId).toBe(ids[0]);
  for(const mediaIds of [ids,[ids[0],ids[0]],[ids[0],'broken']])expect(()=>decodeCommunityPostInput({...base,mediaIds})).toThrow();
  expect(()=>decodeCommunityPostInput({...base,mediaId:ids[0],mediaIds:[ids[1]]})).toThrow();
  expect(canonicalPostInput(decodeCommunityPostInput({...base,mediaIds:[ids[0]]}))).toEqual(canonicalPostInput(decodeCommunityPostInput({...base,mediaId:ids[0]})));
 });
 it('只允许白名单节点、绑定的图片和 HTTPS 链接',()=>{
  const doc={version:1,blocks:[{type:'heading',children:[{type:'text',text:'标题',bold:true}]},{type:'paragraph',children:[{type:'link',text:'查看',href:'https://example.org/'}]},{type:'image',mediaId:ids[0]}]};
  expect(decodeCommunityPostInput({type:'CHAT',title:'',mediaId:ids[0],document:doc}).body).toBe('标题\n查看');
  expect(()=>decodeCommunityPostInput({type:'CHAT',title:'',mediaId:ids[1],document:doc})).toThrow();
  for(const href of ['javascript:alert(1)','http://example.org/','https://user:pass@example.org/','https://example.org/ a'])expect(()=>decodePostDocument({version:1,blocks:[{type:'paragraph',children:[{type:'link',text:'x',href}]}]})).toThrow();
  for(const node of [{type:'html',html:'<script>alert(1)</script>'},{type:'paragraph',children:[{type:'text',text:'文字',onclick:'alert(1)'}]},{type:'image',mediaId:ids[0],src:'https://example.org/'}])expect(()=>decodePostDocument({version:1,blocks:[node]})).toThrow();
 });
 it('限制链接数量、文档图片重复引用和正文伪造',()=>{
  expect(()=>decodePostDocument({version:1,blocks:[{type:'paragraph',children:Array.from({length:6},()=>({type:'link',text:'x',href:'https://example.org/'}))}]})).toThrow();
  expect(()=>decodePostDocument({version:1,blocks:[{type:'image',mediaId:ids[0]},{type:'image',mediaId:ids[0]}]},[ids[0]])).toThrow();
  expect(()=>decodeCommunityPostInput({type:'CHAT',body:'伪造摘要',document:{version:1,blocks:[{type:'paragraph',children:[{type:'text',text:'真实内容'}]}]}})).toThrow();
 });
 it('提取可见文本并恢复格式，HTML作为普通文字',()=>{
  const source='## 标题\n文字 **加粗** [链接](https://example.org/)\n- 第一项\n- 第二项\n> 引用\n<script>alert(1)</script>\n![配图](media:'+ids[0]+')';
  const doc=composePostDocument(source);
  expect(postDocumentText(doc)).toBe('标题\n文字 加粗 链接\n第一项\n第二项\n引用\n<script>alert(1)</script>');
  expect(composePostDocument(postDocumentSource(doc))).toEqual(doc);
 });
 it('内容长度按可见 Unicode 码点而不是格式标记计算',()=>{
  const doc=composePostDocument('**😀😀😀😀😀😀😀😀😀😀**');
  expect(decodeCommunityPostInput({type:'QUESTION',title:'问题',document:doc}).body).toBe('😀'.repeat(10));
  expect(()=>decodeCommunityPostInput({type:'QUESTION',title:'问题',document:composePostDocument('**😀😀😀😀😀😀😀😀😀**')})).toThrow();
 });
 it('正文往返保留转义标记、行内换行、链接文字与网址',()=>{
  const original=decodePostDocument({version:1,blocks:[
   {type:'paragraph',children:[{type:'text',text:'## 一般文字 *星号* [括号] \\路径\n第二行'}]},
   {type:'paragraph',children:[{type:'text',text:'> 引用 - 列表 ![配图](media:fake)',bold:true}]},
   {type:'list',items:[[{type:'text',text:'列表 # [x] \\'}]]},
   {type:'quote',children:[{type:'link',text:'说明 [附注] *重点*\n第二行',href:'https://example.org/a(b)'}]}
  ]});
  const restored=composePostDocument(postDocumentSource(original));
  expect(postDocumentText(restored)).toBe(postDocumentText(original));
  expect(restored.blocks[0]).toEqual(original.blocks[0]);expect(restored.blocks[1]).toEqual(original.blocks[1]);expect(restored.blocks[2]).toEqual(original.blocks[2]);
  expect(restored.blocks[3]).toMatchObject({type:'quote',children:[{type:'link',text:'说明 [附注] *重点*\n第二行',href:'https://example.org/a%28b%29'}]});
 });
 it('长未闭合链接标记和反斜杠按文字处理，序列化后语义保持',()=>{
  const plain='['.repeat(30000);
  expect(postDocumentText(composePostDocument(plain))).toBe(plain);
  const doc=decodePostDocument({version:1,blocks:[{type:'paragraph',children:[{type:'text',text:'\\\\n \\[字] \\\\path \\*星号\\*'}]}]});
  expect(postDocumentText(composePostDocument(postDocumentSource(doc)))).toBe(postDocumentText(doc));
 });
});
