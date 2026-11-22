import {expect,it} from 'vitest';
import {decodeCommentInput,decodeCommentImageInput,decodeCommentImage,decodeCommentImageGrant} from '@lumi/contracts';
const a='123e4567-e89b-42d3-a456-426614174001',b='123e4567-e89b-42d3-a456-426614174002',c='123e4567-e89b-42d3-a456-426614174003',d='123e4567-e89b-42d3-a456-426614174004';
it('评论最多三个不同配图，保留顺序',()=>{
 expect(decodeCommentInput({body:'示例',mediaIds:[c,a,b]})).toMatchObject({mediaIds:[c,a,b]});
 for(const mediaIds of [[a,a],[a,b,c,d],['invalid']])expect(()=>decodeCommentInput({body:'示例',mediaIds})).toThrow();
});
it('图片申请严格限制用途、媒体类型、大小及凭证',()=>{
 expect(decodeCommentImageInput({purpose:'COMMENT_IMAGE',contentType:'image/png',sizeBytes:1}).sizeBytes).toBe(1);
 for(const value of [{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:1},{purpose:'COMMENT_IMAGE',contentType:'image/svg+xml',sizeBytes:1},{purpose:'COMMENT_IMAGE',contentType:'image/png',sizeBytes:10485761},{purpose:'COMMENT_IMAGE',contentType:'image/png',sizeBytes:0}])expect(()=>decodeCommentImageInput(value)).toThrow();
 expect(()=>decodeCommentImageGrant({mediaId:a,uploadToken:'invalid',expiresAt:'2026-11-10T00:00:00.000Z'})).toThrow();
});
it('技术检查与状态、尺寸严格一致',()=>{
 expect(decodeCommentImage({mediaId:a,status:'PROCESSING',technicalChecked:true,width:1,height:1}).technicalChecked).toBe(true);
 for(const p of [{status:'READY',technicalChecked:false,width:null,height:null},{status:'REJECTED',technicalChecked:true,width:1,height:1},{status:'PROCESSING',technicalChecked:true,width:40001,height:1000},{status:'PROCESSING',technicalChecked:true,width:1,height:null}])expect(()=>decodeCommentImage({mediaId:a,...p})).toThrow();
});
