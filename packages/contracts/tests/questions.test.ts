import {describe,expect,it} from 'vitest';
import {ContractValidationError,decodeQuestionInput,decodeQuestionDto,decodeQuestionPage,decodeQuestionSummary,decodeQuestionAvailability} from '@lumi/contracts';

const id='123e4567-e89b-42d3-a456-426614174000',authorId='123e4567-e89b-42d3-a456-426614174001';
const question={id,authorId,status:'PENDING_REVIEW',revision:1,title:'怎么配队',body:'我想请教这个阵容如何配置。',version:'版本未说明',createdAt:'2026-10-31T01:00:00.000Z'};

describe('提问输入',()=>{
  it('裁剪标题正文并统一换行，缺省版本明确为版本未说明',()=>{
    expect(decodeQuestionInput({title:'  怎么配队  ',body:'  第一句内容足够长\r\n第二句内容足够长  '})).toEqual({title:'怎么配队',body:'第一句内容足够长\n第二句内容足够长',version:'版本未说明'});
  });
  it('标题、正文按Unicode码点验证上下边界',()=>{
    expect(decodeQuestionInput({title:'😀'.repeat(60),body:'😀'.repeat(10000)}).title).toHaveLength(120);
    expect(decodeQuestionInput({title:'甲',body:'甲'.repeat(10)}).body).toBe('甲'.repeat(10));
    for(const input of [{title:'  ',body:'甲'.repeat(10)},{title:'😀'.repeat(61),body:'甲'.repeat(10)},{title:'甲',body:'😀'.repeat(9)},{title:'甲',body:'😀'.repeat(10001)}])expect(()=>decodeQuestionInput(input)).toThrow(ContractValidationError);
  });
  it('拒绝额外字段、非法控制字符和孤立代理字符',()=>{
    for(const input of [{title:'标题',body:'正文内容'.repeat(4),authorId:id},{title:'标\u0000题',body:'正文内容'.repeat(4)},{title:'标题',body:'正文内容'.repeat(4)+'\u0001'},{title:'标\uD800题',body:'正文内容'.repeat(4)}])expect(()=>decodeQuestionInput(input)).toThrow(ContractValidationError);
  });
  it('版本长度最多60码点',()=>{
    expect(decodeQuestionInput({title:'标题',body:'正文内容'.repeat(4),version:'😀'.repeat(60)}).version).toBe('😀'.repeat(60));
    expect(()=>decodeQuestionInput({title:'标题',body:'正文内容'.repeat(4),version:'😀'.repeat(61)})).toThrow(ContractValidationError);
  });
});

describe('提问响应',()=>{
  it('仅返回白名单且拒绝无效状态、标识和修订',()=>{
    const decoded=decodeQuestionDto({...question,privateNote:'secret'});
    expect(decoded).toMatchObject(question);expect(decoded).not.toHaveProperty('privateNote');
    expect(decodeQuestionDto({...question,status:'PUBLISHED'}).status).toBe('PUBLISHED');
    for(const change of [{status:'HIDDEN'},{id:'bad'},{revision:0},{createdAt:'bad'}])expect(()=>decodeQuestionDto({...question,...change})).toThrow(ContractValidationError);
  });
  it('分页响应拒绝畸形内容',()=>{
    expect(()=>decodeQuestionPage({items:'bad',hasMore:false,nextCursor:null})).toThrow(ContractValidationError);
  });
});

it('隐藏摘要强制脱敏，状态响应只保留 ID 和状态，不允许隐藏正文',()=>{
  const hidden={...question,status:'HIDDEN',review:{state:'REJECTED',reason:'私密原因',updatedAt:question.createdAt},mediaId:id};
  expect(decodeQuestionSummary(hidden)).toEqual({id,status:'HIDDEN',title:'已隐藏的提问',version:'暂不可查看',createdAt:question.createdAt});
  expect(()=>decodeQuestionDto(hidden)).toThrow();
  for(const status of ['PENDING_REVIEW','REJECTED','PUBLISHED','HIDDEN'])expect(decodeQuestionAvailability({...hidden,status})).toEqual({id,status});
  for(const status of ['DELETED','INVALID',['HIDDEN'],{toString:()=> 'HIDDEN'}])expect(()=>decodeQuestionAvailability({id,status})).toThrow();
});
