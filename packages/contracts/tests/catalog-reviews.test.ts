import {describe,expect,it} from 'vitest';
import {decodeCatalogReviewInput,decodeCatalogReviewItem,decodeCatalogReviewPage} from '../src/catalog-reviews.ts';
import {decodeCatalogEditState,decodeCatalogEditSubmission} from '../src/catalog-edits.ts';
const id='123e4567-e89b-42d3-a456-426614174000',entryId='123e4567-e89b-42d3-a456-426614174001',reviewId='123e4567-e89b-42d3-a456-426614174002',time='2026-11-12T12:09:01.421Z';
const fields={name:'Candidate',attributes:['火'],stage:null,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const submission={id,entryId,version:1,currentVersion:1,baseRevisionNo:1,baseIsCurrent:true,state:'PENDING_REVIEW',review:null,fields,reason:'Proposed correction',evidenceUrl:'https://wiki.biligame.com/lumi/fire',submittedBy:'editor-one',createdAt:time};
const review={id:reviewId,action:'approve',reason:'Compared with source',reviewedBy:'editor-two',createdAt:time};
const item={submission,baseline:{...fields,name:'Original'},sourceUrl:'https://wiki.biligame.com/lumi/fire',eligibility:'ELIGIBLE'};
describe('catalog edit review contract',()=>{
 it('accepts only a bounded versioned decision and preserves Unicode codepoints',()=>{
  const value={expectedVersion:1,baseRevisionNo:1,action:'approve',reason:'😀'.repeat(1000)};expect(decodeCatalogReviewInput(value)).toEqual(value);
  for(const bad of [{...value,reason:'😀'.repeat(1001)},{...value,reason:'  '},{...value,action:'publish'},{...value,extra:'private'},{...value,expectedVersion:0},{...value,baseRevisionNo:-1}])expect(()=>decodeCatalogReviewInput(bad)).toThrow();
 });
 it('keeps pending, superseded and immutable decision states distinct from publication',()=>{
  expect(decodeCatalogEditSubmission(submission)).toEqual(submission);expect(decodeCatalogEditSubmission({...submission,currentVersion:2,state:'SUPERSEDED'}).state).toBe('SUPERSEDED');
  const approved={...submission,currentVersion:2,state:'APPROVED',review};expect(decodeCatalogEditSubmission(approved)).toEqual(approved);
  const rejected={...submission,state:'REJECTED',review:{...review,action:'reject'}};expect(decodeCatalogEditState({version:1,latest:rejected}).latest?.state).toBe('REJECTED');
  for(const bad of [{...submission,state:'PUBLISHED'}, {...submission,state:'APPROVED'}, {...submission,review}, {...approved,state:'SUPERSEDED'}, {...submission,state:'REJECTED',review}, {...approved,review:{...review,privateEmail:'secret'}}])expect(()=>decodeCatalogEditSubmission(bad)).toThrow();
 });
 it('validates the baseline and availability instead of accepting contradictory review claims',()=>{
  expect(decodeCatalogReviewItem(item)).toEqual(item);expect(decodeCatalogReviewPage({items:[item],hasMore:false,nextCursor:null}).items).toHaveLength(1);
  expect(decodeCatalogReviewItem({...item,submission:{...submission,state:'APPROVED',review},eligibility:'DECIDED'}).eligibility).toBe('DECIDED');
  for(const bad of [{...item,privateEmail:'secret'}, {...item,sourceUrl:'javascript:alert(1)'}, {...item,sourceUrl:'https://attacker.invalid/lumi/fire'}, {...item,eligibility:'DECIDED'}, {...item,submission:{...submission,baseIsCurrent:false}}, {...item,submission:{...submission,currentVersion:2,state:'SUPERSEDED'}}])expect(()=>decodeCatalogReviewItem(bad)).toThrow();
 });
});
