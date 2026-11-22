import {expect,it} from 'vitest';
import {loginUrlForTarget,readLoginReturn,safeLoginReturn} from '../auth/login-return';
it('returns to the public entry or the private catalog bookmark list without external or encoded bypass',()=>{
 for(const target of ['/lumis/123e4567-e89b-42d3-a456-426614174001','/me/catalog-bookmarks']){
  expect(safeLoginReturn(target)).toBe(target);expect(readLoginReturn(new URLSearchParams(loginUrlForTarget(target).split('?')[1]))).toBe(target);
 }
 for(const target of ['//evil.test/me/catalog-bookmarks','/me/catalog-bookmarks/%2fother','/me/catalog-bookmarks/../me','/lumis/%252fprivate','/me/catalog-bookmarks/unrecognised'])expect(safeLoginReturn(target)).toBeNull();
});
