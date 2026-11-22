import {beforeEach,expect,it,vi} from 'vitest';
const owner='123e4567-e89b-42d3-a456-426614174001';
const mediaId='123e4567-e89b-42d3-a456-426614174002';
const token='a'.repeat(64);
const json=(data:unknown)=>new Response(JSON.stringify({data}),{headers:{'Content-Type':'application/json'}});
const config=()=>json({enabled:true,channel:'isolated-test',development:true,csrfToken:'token-1',policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'}});
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('授权、上传与完成均绑定当前账号，上传原始字节和一次性令牌',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(json({mediaId,uploadToken:token,expiresAt:'2099-11-11T12:00:00.000Z'})).mockResolvedValueOnce(json({mediaId,status:'PENDING_UPLOAD',technicalChecked:false,width:null,height:null})).mockResolvedValueOnce(json({mediaId,status:'PROCESSING',technicalChecked:true,width:12,height:12}));
 vi.stubGlobal('fetch',fetcher);
 const {grantAvatarImage,uploadAvatarImage,completeAvatarImage}=await import('./avatar-client');
 const file=new File(['fake bytes'],'avatar.png',{type:'image/png'}),grant=await grantAvatarImage(file,owner);
 await uploadAvatarImage(file,grant,owner);const image=await completeAvatarImage(mediaId,owner);
 expect(image.technicalChecked).toBe(true);
 const calls=fetcher.mock.calls as unknown as [string,RequestInit][];
 expect(calls[1][0]).toBe('/api/v1/avatar-images');expect(JSON.parse(String(calls[1][1].body))).toEqual({purpose:'PROFILE_AVATAR',contentType:'image/png',sizeBytes:file.size});
 expect((calls[1][1].headers as Record<string,string>)['X-Expected-Account']).toBe(owner);
 expect(calls[2][0]).toBe('/api/v1/avatar-images/'+mediaId+'/bytes');expect(calls[2][1].body).toBe(file);
 expect(calls[2][1].headers).toMatchObject({'X-Expected-Account':owner,'X-Upload-Token':token,'X-CSRF-Token':'token-1','Content-Type':'application/octet-stream'});
 expect(calls[3][0]).toBe('/api/v1/avatar-images/'+mediaId+'/complete');expect(JSON.parse(String(calls[3][1].body))).toEqual({});
 expect((calls[3][1].headers as Record<string,string>)['X-Expected-Account']).toBe(owner);
});
it('授权失败不伪造上传成功且保留可诊断状态',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(new Response('',{status:412})));
 const {grantAvatarImage}=await import('./avatar-client');
 await expect(grantAvatarImage(new File(['x'],'avatar.png',{type:'image/png'}),owner)).rejects.toMatchObject({status:412});
});
