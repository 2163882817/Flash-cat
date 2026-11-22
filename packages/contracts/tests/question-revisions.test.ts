import {expect,it} from 'vitest';
import {decodeQuestionDto,decodePublicQuestionDto,decodePostReviewItem} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174004',at='2026-11-04T12:00:00.000Z';
const question={id,authorId:id,status:'PENDING_REVIEW',revision:2,publishedRevision:1,title:'新版标题',body:'新版正文至少有十个以上的字符。',version:'版本二',createdAt:at};
it('新版修订携带最新与公开版本，旧客户端数据仍可解析',()=>{
 expect(decodeQuestionDto(question)).toMatchObject({revision:2,publishedRevision:1});
 expect(decodeQuestionDto({...question,revision:1,publishedRevision:undefined})).toMatchObject({revision:1,publishedRevision:null});
 expect(decodeQuestionDto({...question,status:'PUBLISHED',revision:1,publishedRevision:undefined})).toMatchObject({revision:1,publishedRevision:1});
 for(const change of [{revision:0},{revision:1.5},{publishedRevision:0},{publishedRevision:3}])expect(()=>decodeQuestionDto({...question,...change})).toThrow();
});
it('公开与审核契约可表示更高的不可变修订',()=>{
 expect(decodePublicQuestionDto({...question,publishedAt:at,hasImage:false}).revision).toBe(2);
 const review={id,postId:id,authorId:id,revision:2,version:1,state:'PENDING_REVIEW',question:{title:question.title,body:question.body,version:question.version},createdAt:at,updatedAt:at,lastReason:null,history:[]};
 expect(decodePostReviewItem(review).revision).toBe(2);
});
