import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createBidReview, createBidAccountBinding, parsePosition3 } from '../bid-review.mjs';
import B from '../public/bid-rules.js';

const load = p => readFileSync(new URL(`../public/${p}`,import.meta.url));
const context = {window:{}, document:{addEventListener() {}}, TextDecoder, TextEncoder, Blob};
vm.runInNewContext(load('xlsx-lite.js').toString('utf8'),context);
const X = context.window.XlsxLite;
const template = load('ko_add_keyword_template.csv');
const gid = 'grp-a001-01-000000000000001';
const id = 'nkw-a001-01-000000000000001';
const key = '가입보험';

function response(body, fn, opts = {}) {
  const res = Object.assign(new EventEmitter(),{setHeader(){},writableEnded:false,destroyed:false});
  const bindingFor = opts.bindingFor || createBidAccountBinding();
  const api = createBidReview({adRequest:fn,accountId:opts.accountId || (()=>'sample'),bindingFor,readBody:async()=>body});
  return api({method:opts.method || 'POST',headers:opts.headers || {}},res,(_r,status,json)=>({status,json}));
}

test('3순위 참고값: 순서가 바뀌거나 비슷한 키워드는 정확히 구분하고 중복·0원·잘못된 기기는 넣지 않음',()=>{
  const item = (keyword,bid,other={})=>({keyword,position:3,bid,...other});
  const allowed = new Set(['가입보험','실손보험','자동차보험','A1'.toLowerCase()]);
  const estimate = [item('가입보험추천',1100),item('실손보험',450),item('실손보험',490),item('자동차보험',0),item('가입 보험',527),item('가입보험',600,{position:2}),item('a1',400,{device:'MOBILE'})];
  assert.deepEqual([...parsePosition3({estimate,device:'PC'},'PC',allowed)],[['가입보험',527]]);
  assert.throws(()=>parsePosition3({estimate,device:'MOBILE'},'PC',allowed),/응답 형식/);
});

test('3순위 견적은 공식 읽기 전용 견적 두 번, 기기별 실패와 누락은 별도로 남김',async()=>{
  const calls=[];
  const result=await response({keywords:[key,'가입 보험','다른키워드']},async (method,url,{body,signal,retryRateLimit})=>{
    calls.push([method,url,body.device]);
    assert.equal(retryRateLimit,false); assert.equal(signal.aborted,false);
    assert.deepEqual(body.items,[{key,position:3},{key:'다른키워드',position:3}]);
    if(body.device==='MOBILE') throw Object.assign(Error('internal sensitive text'),{status:502});
    return {estimate:[{keyword:key,position:3,bid:1234}]};
  });
  assert.equal(result.status,200);
  assert.deepEqual(calls,['PC','MOBILE'].map(device=>['POST','/estimate/average-position-bid/keyword',device]));
  assert.deepEqual(result.json.rows,[{keyword:key,pc:1234,mobile:null},{keyword:'다른키워드',pc:null,mobile:null}]);
  assert.deepEqual(result.json.errors,{mobile:'unavailable'});
  assert.doesNotMatch(JSON.stringify(result),/internal sensitive text/);
});

test('서로 다른 계정, 조회 중 계정 바뀜, 미설정, 호출 한도, 잘못된 요청을 구분',async()=>{
  let account='sample'; const bindingFor=createBidAccountBinding(); const opts={bindingFor,accountId:()=>account};
  const fail=()=>{assert.fail('네트워크 호출은 불가');};
  assert.equal((await response({keywords:[key],scope:bindingFor('other')},fail,opts)).status,409);
  assert.equal((await response({keywords:Array(51).fill(key)},fail,opts)).status,400);
  assert.equal((await response({keywords:[key]},fail,{method:'GET'})).status,405);
  assert.equal((await response({keywords:[key]},fail,{headers:{'sec-fetch-site':'cross-site'}})).status,403);
  const stale=await response({keywords:[key]},async()=>{account='other';return {estimate:[]};},opts);
  assert.equal(stale.status,409);
  assert.equal((await response({keywords:[key]},fail,{accountId:()=>null})).status,503);
  let calls=0;
  const rate=await response({keywords:[key]},async()=>{calls++;throw Object.assign(Error('rate'),{status:429});});
  assert.equal(calls,1); assert.deepEqual(rate.json.errors,{pc:'rate',mobile:'rate'});
});

test('관련 없는 엑셀 수식은 제외하지 않고 키워드·ID·직접 입력 입찰가 수식만 막음',()=>{
  const rows=[['키워드','키워드ID','입찰가','변경입찰가','노출수'],[key,id,'500','','']];
  const other=new Set(['2:4']);
  assert.equal(B.readTargets(rows,{formulas:other}).rows.length,1);
  assert.equal(B.inspectRaw(rows,{formulas:other}).rows.length,1);
  assert.throws(()=>B.readTargets(rows,{formulas:new Set(['2:3'])}),/2행.*수식/);
  assert.throws(()=>B.inspectRaw(rows,{formulas:new Set(['2:1'])}),/2행.*수식/);
});

test('검토 엑셀: 원본 키워드 등록 양식 그대로 A:E, 7행부터 키워드, 새 입찰가와 F:G 참고값 분리',()=>{
  const selected=B.review(B.match(B.parseTargets([['키워드'],[key]]),[{gid,id,kw:key,bid:550}]));
  assert.equal(createHash('sha256').update(template).digest('hex'),'efee0a12b6dcbb8dc73f2a6e299f7f5a13cbe890e7b800ed5818971a49b78230');
  const rows=B.reviewWorkbookRows(template,X.parseCsv,selected,new Map([[key,{pc:1237,mobile:'조회 실패'}]]),['검토용']);
  const original=X.parseCsv(new TextDecoder('euc-kr').decode(template).replace(/\r+\n/g,'\n'),true,',');
  assert.equal(JSON.stringify(rows.slice(0,6).map(r=>r.slice(0,5))),JSON.stringify(original));
  assert.equal(JSON.stringify(rows[6]),JSON.stringify([gid,key,'','',null,1237,'조회 실패']));
  const withBid={...selected[0],newBid:710};
  assert.equal(JSON.stringify(B.reviewWorkbookRows(template,X.parseCsv,[withBid],new Map())[6]),JSON.stringify([gid,key,'','',710,'미조회','미조회']));
  assert.throws(()=>B.reviewWorkbookRows(template,X.parseCsv,[withBid,withBid],new Map()),/1:1 일치/);
  assert.throws(()=>B.reviewWorkbookRows(load('ko_edit_keyword_bid_template.csv'),X.parseCsv,[withBid],new Map()),/등록 원본 양식/);
});
