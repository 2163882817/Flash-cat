import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {decodeClientInteractionInput,decodeClientInteractionReceipt} from '../src/client-interactions.js';

describe('client interaction contracts',()=>{
 const eventId=randomUUID(),postId=randomUUID();
 it('accepts only the two minimal event shapes',()=>{
  expect(decodeClientInteractionInput({eventId,kind:'FEED_VIEWED'})).toEqual({eventId,kind:'FEED_VIEWED'});
  expect(decodeClientInteractionInput({eventId,kind:'POST_VIEWED',postId})).toEqual({eventId,kind:'POST_VIEWED',postId});
  for(const field of ['userId','url','query','body','time','device','serverFactType'])expect(()=>decodeClientInteractionInput({eventId,kind:'FEED_VIEWED',[field]:'secret'})).toThrow();
  for(const value of [null,[],{}, {eventId:'bad',kind:'FEED_VIEWED'}, {eventId,kind:'POST_VIEWED'}, {eventId,kind:'FEED_VIEWED',postId}, {eventId,kind:'POST_PUBLISHED'}])expect(()=>decodeClientInteractionInput(value)).toThrow();
 });
 it('accepts only strict receipts',()=>{
  expect(decodeClientInteractionReceipt({eventId,accepted:true})).toEqual({eventId,accepted:true});
  for(const value of [{eventId,accepted:false},{eventId,accepted:true,outcome:'RECORDED'},{eventId:'bad',accepted:true}])expect(()=>decodeClientInteractionReceipt(value)).toThrow();
 });
});
