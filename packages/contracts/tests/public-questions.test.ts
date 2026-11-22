import {expect,it} from 'vitest';
import {decodePublicQuestionSummary,decodePublicQuestionDto,decodePublicQuestionPage} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174004';
const dto={id,title:'真实公开标题',body:'真实公开正文满足最小长度要求。',version:'版本未说明',publishedAt:'2026-11-05T10:00:00.000Z',hasImage:true,revision:1};
it('公开响应只返回白名单且摘要不包含正文',()=>{
 expect(decodePublicQuestionDto({...dto,token:'secret',authorId:'secret'})).toEqual({...dto,type:'QUESTION'});
 const {body,revision,...summary}=dto;void body;void revision;
 expect(decodePublicQuestionSummary({...dto,token:'secret'})).toEqual({...summary,type:'QUESTION'});
 expect(decodePublicQuestionPage({items:[dto],hasMore:false,nextCursor:null}).items).toEqual([{...summary,type:'QUESTION'}]);
});
it('拒绝异常标识、图片标记、修订和正文',()=>{
 for(const field of [{id:'bad'},{hasImage:'true'},{revision:0},{body:'短'},{publishedAt:'bad'}])expect(()=>decodePublicQuestionDto({...dto,...field})).toThrow();
});
