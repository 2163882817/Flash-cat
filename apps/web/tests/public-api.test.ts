import {afterEach,expect,it,vi} from 'vitest';
import {fetchPublicQuestion,publicApiOrigin,PublicReadingError} from '../src/lib/public-api';
const id='123e4567-e89b-42d3-a456-426614174004';
afterEach(()=>vi.unstubAllGlobals());
it('服务来源限制为无凭据回环 HTTP',()=>{
 expect(publicApiOrigin('http://127.0.0.1:4002')).toBe('http://127.0.0.1:4002');
 for(const value of ['https://127.0.0.1:4002','http://example.com','http://user:pass@localhost','http://localhost/path'])expect(()=>publicApiOrigin(value)).toThrow(PublicReadingError);
});
it('服务404视为不存在，服务异常不回退样例，且不转发Cookie',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('{}',{status:404})).mockResolvedValueOnce(new Response('{}',{status:503}));vi.stubGlobal('fetch',fetcher);
 expect(await fetchPublicQuestion(id)).toBeNull();await expect(fetchPublicQuestion(id)).rejects.toBeInstanceOf(PublicReadingError);
 expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'omit',cache:'no-store',redirect:'error'});
});
