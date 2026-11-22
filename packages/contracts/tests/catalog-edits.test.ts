import {describe,expect,it} from 'vitest';
import {decodeCatalogEditFields,decodeCatalogEditInput,decodeCatalogEditState,decodeCatalogEditSubmission} from '../src/catalog-edits.ts';
const id='123e4567-e89b-42d3-a456-426614174000',entryId='123e4567-e89b-42d3-a456-426614174001';
const fields={name:'小火喵',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const input={expectedVersion:0,baseRevisionNo:1,fields,reason:'核实来源',evidenceUrl:'https://wiki.biligame.com/lumi/fire'};
const submission={id,entryId,version:1,currentVersion:1,baseRevisionNo:1,baseIsCurrent:true,state:'PENDING_REVIEW',review:null,fields,reason:input.reason,evidenceUrl:input.evidenceUrl,submittedBy:'editor-one',createdAt:'2026-11-12T12:09:01.421Z'};
describe('资料编辑提交契约',()=>{
 it('保留未知值与真实零值，并按 Unicode 码点校验文本',()=>{
  expect(decodeCatalogEditInput(input)).toEqual(input);expect(decodeCatalogEditFields({...fields,name:'噜'.repeat(200)}).name).toHaveLength(200);
  expect(decodeCatalogEditInput({...input,reason:'😀'.repeat(1000)}).reason).toBe('😀'.repeat(1000));expect(()=>decodeCatalogEditInput({...input,reason:'😀'.repeat(1001)})).toThrow();
  expect(decodeCatalogEditFields({...fields,category:'   ',gameVersion:''})).toMatchObject({category:null,gameVersion:null});
 });
 it('仅接受白名单字段和安全 HTTPS 证据，禁止伪造数值和对象',()=>{
  for(const value of [{...input,privateEmail:'secret'},{...input,fields:{...fields,skills:['fake']}},{...input,fields:{...fields,stats:{...fields.stats,attack:-1}}},{...input,fields:{...fields,stage:0}},{...input,fields:{...fields,attributes:['火','火']}},{...input,reason:''},{...input,evidenceUrl:'javascript:alert(1)'},{...input,evidenceUrl:'http://example.com/x'},{...input,evidenceUrl:'https://user:pass@example.com/x'},{...input,expectedVersion:-1}])expect(()=>decodeCatalogEditInput(value)).toThrow();
 });
 it('准确区分当前待复核、被更新的提交与空状态，拒绝伪造发布状态',()=>{
  expect(decodeCatalogEditState({version:0,latest:null})).toEqual({version:0,latest:null});expect(decodeCatalogEditSubmission(submission)).toEqual(submission);
  expect(decodeCatalogEditSubmission({...submission,currentVersion:2,state:'SUPERSEDED'}).state).toBe('SUPERSEDED');
  for(const value of [{...submission,state:'PUBLISHED'},{...submission,currentVersion:2},{...submission,currentVersion:0},{...submission,entryId:'bad'},{...submission,reviewer:'secret'}])expect(()=>decodeCatalogEditSubmission(value)).toThrow();
  for(const value of [{version:1,latest:null},{version:0,latest:submission},{version:2,latest:submission},{version:1,latest:{...submission,currentVersion:2,state:'SUPERSEDED'}}])expect(()=>decodeCatalogEditState(value)).toThrow();
 });
});
