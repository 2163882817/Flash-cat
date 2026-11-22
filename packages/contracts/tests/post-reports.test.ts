import {expect,it} from 'vitest';
import {decodePostReportInput,decodeReportReceipt,decodeAdminReportCase,decodePostReportDecision} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174004',time='2026-11-05T10:00:00.000Z';
it('举报内容限制原因、长度、纯文本及白名单',()=>{
 expect(decodePostReportInput({postId:id,reason:'SPAM',details:'  😀  ',evidence:'证据\r\n内容'})).toEqual({postId:id,reason:'SPAM',details:'😀',evidence:'证据\n内容'});
 for(const input of [{postId:id,reason:'FAKE'},{postId:id,reason:'SPAM',details:'😀'.repeat(1001)},{postId:id,reason:'SPAM',details:'\u0000'},{postId:id,reason:'SPAM',userId:id}])expect(()=>decodePostReportInput(input)).toThrow();
});
it('回执与管理员案件丢弃举报人身份，决定要求版本与有效结果',()=>{
 const receipt={id,postId:id,reason:'SPAM',details:'举报',evidence:'',status:'SUBMITTED',result:null,createdAt:time,updatedAt:time,reporterId:'secret'};
 expect(decodeReportReceipt(receipt)).not.toHaveProperty('reporterId');
 const item=decodeAdminReportCase({...receipt,version:1,title:'公开标题',body:'公开正文长度满足十个字符。',reviewCaseId:id,count:1,submissions:[receipt]});
 expect(JSON.stringify(item)).not.toContain('secret');
 for(const input of [{expectedVersion:0,status:'ACTIONED',result:'原因'},{expectedVersion:1,status:'SUBMITTED',result:'原因'},{expectedVersion:1,status:'ACTIONED',result:''}])expect(()=>decodePostReportDecision(input)).toThrow();
});
