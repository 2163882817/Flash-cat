import {describe,expect,it} from 'vitest';
import {decodeLineupDraftWrite} from '../src/lineup-drafts.ts';
const id='10000000-0000-4000-8000-000000000001';
const input=()=>({gameplayId:'synthetic-mode',rulesetId:id,gameVersion:null,title:'测试阵容',strategy:'测试思路',slots:[{slotKey:'a',entryId:id,formId:null,build:{rank:1}}]});
describe('阵容草稿写入契约',()=>{
 it('保留明确未知版本并规范可选字段',()=>{const decoded=decodeLineupDraftWrite(input());expect(decoded).toMatchObject({gameVersion:null,investment:'UNSPECIFIED',alternatives:[],relatedPostId:null,slots:[{notes:''}]});});
 it.each([
  ['缺少版本',()=>{const v:Record<string,unknown>=input();delete v.gameVersion;return v;}],
  ['多余字段',()=>({...input(),extra:true})],
  ['空标题',()=>({...input(),title:' '})],
  ['空思路',()=>({...input(),strategy:' '})],
  ['不支持的投入标签',()=>({...input(),investment:'FREE'})],
  ['无效角色标识',()=>({...input(),slots:[{slotKey:'a',entryId:'invalid',formId:null,build:{}}]})],
  ['多余槽位字段',()=>({...input(),slots:[{...input().slots[0],extra:1}]})],
  ['非整数养成数值',()=>({...input(),slots:[{...input().slots[0],build:{rank:1.5}}]})],
 ])('拒绝%s',(_label,make)=>expect(()=>decodeLineupDraftWrite(make())).toThrow());
});
