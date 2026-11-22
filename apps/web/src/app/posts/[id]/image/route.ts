import {decodeObjectId} from '@lumi/contracts';
import {fetchPublic} from '../../../../lib/public-api';
export const dynamic='force-dynamic';
export const revalidate=0;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"};
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 let id:string;try{id=decodeObjectId((await params).id);}catch{return new Response(null,{status:404,headers});}
 try{const response=await fetchPublic('/'+id+'/image');
  if(response.status===404)return new Response(null,{status:404,headers});
  if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='image/webp')return new Response(null,{status:503,headers});
  return new Response(await response.arrayBuffer(),{headers:{...headers,'Content-Type':'image/webp'}});
 }catch{return new Response(null,{status:503,headers});}
}
