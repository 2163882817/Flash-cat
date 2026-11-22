import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
export interface DecodedImage {contentType:string;width:number;height:number;display:Buffer;thumbnail:Buffer}
export type ImageDecoder=(source:Buffer)=>Promise<DecodedImage|null>;
export const decodeImage:ImageDecoder=source=>new Promise((resolve,reject)=>{
  const child=execFile(process.execPath,['--max-old-space-size=192',fileURLToPath(new URL('./image-worker.mjs',import.meta.url))],{timeout:12000,maxBuffer:16*1024*1024,windowsHide:true,encoding:'utf8',env:{...(process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{}),...(process.env.TEMP?{TEMP:process.env.TEMP}:{}),...(process.env.TMP?{TMP:process.env.TMP}:{}),UV_THREADPOOL_SIZE:'1'}},(error,stdout)=>{
    if(error){reject(Error('IMAGE_DECODER_UNAVAILABLE'));return;}
    try{const value=JSON.parse(stdout);if(!value.ok){resolve(null);return;}
      if(!['image/jpeg','image/png','image/webp'].includes(value.contentType)||!Number.isSafeInteger(value.width)||!Number.isSafeInteger(value.height)||value.width<1||value.height<1||value.width*value.height>40_000_000||typeof value.display!=='string'||typeof value.thumbnail!=='string')throw Error();
      resolve({contentType:value.contentType,width:value.width,height:value.height,display:Buffer.from(value.display,'base64'),thumbnail:Buffer.from(value.thumbnail,'base64')});
    }catch{reject(Error('IMAGE_DECODER_UNAVAILABLE'));}
  });
  child.stdin?.on('error',()=>{ /* Exit/timeout is reported by execFile. */ });
  child.stdin?.end(source);
});
