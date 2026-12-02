import {expect,it} from 'vitest';
import {loginUrlForTarget,readLoginReturn,safeLoginReturn} from '../auth/login-return';
it('round trips correction and own receipt routes without accepting external or encoded traversal',()=>{
 for(const target of ['/lumis/fire/correct','/lumis/123e4567-e89b-42d3-a456-426614174000/correct','/me/catalog-corrections','/me/catalog-corrections/123e4567-e89b-42d3-a456-426614174001']){
  expect(safeLoginReturn(target)).toBe(target);expect(readLoginReturn(new URLSearchParams(loginUrlForTarget(target).split('?')[1]))).toBe(target);
 }
 for(const target of ['//evil.test/lumis/fire/correct','/lumis/%2f%2fevil/correct','/lumis/fire/../correct','/me/catalog-corrections/%252fprivate','/me/catalog-corrections/x/other'])expect(safeLoginReturn(target)).toBeNull();
});
