import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {syncWiki,verifyWiki} from './lib/lumi-wiki.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
try{
 const args=process.argv.slice(2);if(args.some(arg=>!['--force','--verify'].includes(arg)))throw Error('只支持--force或--verify');
 const result=args.includes('--verify')?await verifyWiki(JSON.parse(await readFile(resolve(root,'apps/client/src/catalog/wiki-catalog.json'),'utf8')),root):await syncWiki({root,force:args.includes('--force')});
 console.log('BWIKI同步：'+JSON.stringify(result));
}catch(error){console.error('BWIKI同步未完成，保留上次完整资料：'+error.message);process.exitCode=1;}
