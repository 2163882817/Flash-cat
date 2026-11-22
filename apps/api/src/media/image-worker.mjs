import sharp from 'sharp';
// Native decoding is isolated from the API process, with a parent-enforced deadline.
sharp.cache(false);
sharp.concurrency(1);
const chunks=[];
let size=0;
for await(const chunk of process.stdin){size+=chunk.length;if(size>10*1024*1024)process.exit(1);chunks.push(chunk);}
const source=Buffer.concat(chunks);
const options={limitInputPixels:40_000_000,failOn:'warning',animated:false};
try{
  // libvips may expose only the first frame of an APNG. Reject animation
  // control chunks independently of the decoder's page-count metadata.
  if(source.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){
    for(let offset=8;offset+12<=source.length;){
      const length=source.readUInt32BE(offset),end=offset+12+length;
      if(end>source.length)throw Error('truncated');
      if(source.toString('ascii',offset+4,offset+8)==='acTL')throw Error('animated');
      offset=end;
    }
  }
  const metadata=await sharp(source,options).metadata();
  if(!['jpeg','png','webp'].includes(metadata.format)||(metadata.pages??1)!==1||!metadata.width||!metadata.height||metadata.width*metadata.height>40_000_000)throw Error('invalid');
  // Sharp drops EXIF/ICC/XMP unless explicitly asked to retain metadata.
  const display=await sharp(source,options).rotate().resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer();
  const thumbnail=await sharp(display).resize({width:320,height:320,fit:'inside',withoutEnlargement:true}).webp({quality:75}).toBuffer();
  process.stdout.write(JSON.stringify({ok:true,contentType:'image/'+metadata.format,width:metadata.width,height:metadata.height,display:display.toString('base64'),thumbnail:thumbnail.toString('base64')}));
}catch{process.stdout.write(JSON.stringify({ok:false}));}
