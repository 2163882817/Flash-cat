import {describe,expect,it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('../../../scripts/search-index.mjs',import.meta.url));
function run(args:string[],extra:NodeJS.ProcessEnv={}){
 const env:NodeJS.ProcessEnv={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,NODE_ENV:'test',SEARCH_INDEXING_ENABLED:'false',...extra};
 return spawnSync(process.execPath,[script,...args],{env,encoding:'utf8',timeout:10000,windowsHide:true});
}
describe('index maintenance command guards',()=>{
 it('rejects missing and invalid commands before operating on an index or database',()=>{
  for(const args of [[],['unexpected'],['init','extra']]){const result=run(args);expect(result.status,result.stderr).toBe(1);expect(result.stdout).toBe('');}
 });
 it('does not initialize or rebuild while indexing is disabled',()=>{
  for(const command of ['init','rebuild']){const result=run([command]);expect(result.status,result.stderr).toBe(1);expect(result.stdout).toBe('');}
 });
 it('refuses to open PGlite for status, even if the indexing writer is disabled',()=>{
  const result=run(['status'],{AUTH_DATABASE_DRIVER:'pglite',AUTH_DATA_DIR:'unsafe-never-open'});
  expect(result.status,result.stderr).toBe(1);expect(result.stdout).toBe('');expect(result.stderr).toContain('status');
 });
 it('rejects production even with syntactically valid write configuration',()=>{
  const secret='isolated-secret-for-test-only';const result=run(['init'],{NODE_ENV:'production',SEARCH_INDEXING_ENABLED:'true',SEARCH_URL:'https://example.invalid',SEARCH_API_KEY:'unused-read-key-12345',SEARCH_WRITE_API_KEY:secret,SEARCH_POSTS_INDEX:'test_posts',SEARCH_CATALOG_INDEX:'test_catalog'});
  expect(result.status,result.stderr).toBe(1);expect(result.stdout).toBe('');expect(result.stderr).not.toContain(secret);
 });
});
