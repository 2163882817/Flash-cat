import {describe,expect,it} from 'vitest';
import {ContractValidationError,decodeQuestionImage,decodeQuestionImageGrant,decodeQuestionImageInput,decodeQuestionInput,decodeQuestionDto,MAX_UPLOAD_BYTES} from '@lumi/contracts';

const id='123e4567-e89b-42d3-a456-426614174004';
const grant={mediaId:id,uploadToken:'ab'.repeat(32),expiresAt:'2026-11-04T12:00:00.000Z'};
const question={id,authorId:id,status:'PENDING_REVIEW',revision:1,title:'问题',body:'这是一个足够长的正文内容',version:'版本未说明',createdAt:'2026-11-04T12:00:00.000Z'};

describe('提问图片契约',()=>{
  it('仅接受合法用途、格式、大小及字段',()=>{
    for(const contentType of ['image/jpeg','image/png','image/webp'])expect(decodeQuestionImageInput({purpose:'POST_IMAGE',contentType,sizeBytes:MAX_UPLOAD_BYTES})).toMatchObject({contentType});
    for(const value of [{purpose:'AVATAR',contentType:'image/jpeg',sizeBytes:1},{purpose:'POST_IMAGE',contentType:'image/svg+xml',sizeBytes:1},{purpose:'POST_IMAGE',contentType:'image/jpeg',sizeBytes:0},{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:MAX_UPLOAD_BYTES+1},{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:1,ownerId:id}])expect(()=>decodeQuestionImageInput(value)).toThrow(ContractValidationError);
  });
  it('上传凭证与图片状态完整性',()=>{
    expect(decodeQuestionImageGrant(grant)).toEqual(grant);
    for(const value of [{...grant,uploadToken:'secret'},{...grant,mediaId:'bad'},{...grant,expiresAt:'bad'}])expect(()=>decodeQuestionImageGrant(value)).toThrow();
    expect(decodeQuestionImage({mediaId:id,status:'PROCESSING',technicalChecked:true,width:20,height:30})).toMatchObject({technicalChecked:true});
    expect(decodeQuestionImage({mediaId:id,status:'READY',technicalChecked:true,width:20,height:30}).status).toBe('READY');
    for(const value of [{mediaId:id,status:'READY',technicalChecked:false,width:null,height:null},{mediaId:id,status:'PROCESSING',technicalChecked:true,width:20,height:null},{mediaId:id,status:'FAILED',technicalChecked:true,width:20,height:30},{mediaId:id,status:'PROCESSING',technicalChecked:true,width:8000,height:5001}])expect(()=>decodeQuestionImage(value)).toThrow();
  });
  it('提问允许零张或一张合法媒体，拒绝多图及非法标识',()=>{
    const {title,body,version}=question;
    expect(decodeQuestionInput({title,body,version})).not.toHaveProperty('mediaId');
    expect(decodeQuestionInput({title,body,version,mediaId:id}).mediaId).toBe(id);
    expect(()=>decodeQuestionInput({title,body,version,mediaId:'bad'})).toThrow();
    expect(()=>decodeQuestionInput({title,body,version,mediaIds:[id,id]})).toThrow();
    expect(decodeQuestionDto({...question,mediaId:id}).mediaId).toBe(id);
  });
});
