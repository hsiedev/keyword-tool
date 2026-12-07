import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createBidRaw } from '../bid-raw.mjs';

const ROOT='/api/bid-raw/';
const customer='7315747';
const grp='grp-test', cmp='cmp-1';
function harness(handler) {
  return function request(route, query={}, method='GET', headers={}) {
    const res=new EventEmitter();
    const received={headers:{}};
    res.setHeader=(k,v)=>{received.headers[k]=v;};
    const url=new URL(ROOT+route+'?'+new URLSearchParams(query),'http://localhost');
    const result=handler({method,headers},res,url,(_res,status,body)=>({...received,status,body}));
    return {result,close:()=>res.emit('close')};
  };
}

test('공식 페이지 쿼리와 필터로 걸러진 마지막 커서도 그대로 사용한다',async()=>{
  const first=Array.from({length:1000},(_,i)=>({nccCampaignId:`cmp-${i+1}`,name:'검증 캠페인',campaignTp:i===0?'WEB_SITE':'SHOPPING'}));
  const source=[{nccKeywordId:'nkw-1',keyword:'검증키워드',nccAdgroupId:grp,useGroupBidAmt:true,bidAmt:300},{nccKeywordId:'nkw-2',keyword:'다른키워드',useGroupBidAmt:false,bidAmt:950},{nccKeywordId:'nkw-3',keyword:'입찰미확인',bidAmt:900}];
  const calls=[];
  const request=harness(createBidRaw({accountId:customer,adRequest:async (method,uri,opts)=>{
    calls.push([method,uri,opts.query]);
    assert.equal(opts.retryRateLimit,false);
    if(uri.endsWith('/campaigns')) return opts.query.baseSearchId ? [{nccCampaignId:'cmp-1001',name:'다음 캠페인',campaignTp:'WEB_SITE'}] : first;
    if(uri.endsWith('/adgroups')) return [{nccAdgroupId:grp,nccCampaignId:cmp,name:'검증 그룹',bidAmt:1200}];
    return source;
  }}));
  const {body:{account,campaigns,otherCampaignCount},headers}=await request('campaigns').result;
  assert.equal(otherCampaignCount,999);
  assert.match(account,/^[a-f0-9]{64}$/);
  assert.notEqual(account,customer);
  assert.deepEqual(headers,{'Cache-Control':'no-store'});
  assert.deepEqual(campaigns.map(c=>c.id),[cmp,'cmp-1001']);
  assert.deepEqual((await request('groups',{account,campaign:cmp}).result).body,{groups:[{id:grp,name:'검증 그룹',bid:1200}]});
  const {body:{rows}}=await request('keywords',{account,group:grp}).result;
  assert.deepEqual(rows.map(r=>[r.gid,r.id,r.bidMode,r.bid]),[[grp,'nkw-1','group',null],[grp,'nkw-2','keyword',950],[grp,'nkw-3','',null]]);
  const paging={recordSize:1000};
  assert.deepEqual(calls,[['GET','/ncc/campaigns',paging],['GET','/ncc/campaigns',{...paging,baseSearchId:'cmp-1000',selector:'NEXT'}],['GET','/ncc/adgroups',{...paging,nccCampaignId:cmp}],['GET','/ncc/keywords',{...paging,nccAdgroupId:grp}]]);
});

test('캠페인 첫 페이지가 비면 기본 목록으로 확인하고 찾은 행부터 이어서 조회한다',async()=>{
  const queries=[];
  const request=harness(createBidRaw({accountId:customer,adRequest:async (_method,_uri,opts)=>{
    queries.push(opts.query);
    if (!opts.query) return [{nccCampaignId:cmp,campaignTp:'WEB_SITE',name:'기본 목록에서 확인'}];
    if (opts.query.baseSearchId) return [{nccCampaignId:'cmp-2',campaignTp:'SHOPPING',name:'다른 유형'}];
    return [];
  }}));
  const result=await request('campaigns').result;
  assert.equal(result.status,200);
  assert.deepEqual(result.body.campaigns.map(x=>x.id),[cmp]);
  assert.equal(result.body.otherCampaignCount,1);
  assert.deepEqual(queries,[{recordSize:1000},undefined,{recordSize:1000,baseSearchId:cmp,selector:'NEXT'}]);
});

test('페이지 반복, 그룹 불일치와 API 제한에서 RAW 일부도 반환하지 않는다', async()=>{
  let choose='loop';
  const repeated=Array.from({length:1000},(_,i)=>({nccKeywordId:`nkw-${i+1}`,keyword:`검증${i+1}`,nccAdgroupId:grp}));
  const request=harness(createBidRaw({accountId:customer,adRequest:async (_m,uri)=>{
    if(uri.endsWith('/campaigns')) return [{nccCampaignId:cmp,campaignTp:'WEB_SITE',name:'검증 캠페인'}];
    if(choose==='limited') throw Object.assign(Error('상류 메시지는 노출하지 않음'),{status:429});
    return choose==='loop' ? repeated : [{nccAdgroupId:'grp-other',nccKeywordId:'nkw-2',keyword:'범위불일치'}];
  }}));
  const {body:{account}}=await request('campaigns').result;
  for(const [scenario,expected] of [['loop',502],['wrongGroup',502],['limited',429]]) {
    choose=scenario;
    const {status,body}=await request('keywords',{account,group:grp}).result;
    assert.equal(status,expected);
    assert.equal(Object.keys(body).join(','),'error');
    assert.doesNotMatch(body.error,/상류 메시지/);
  }
});

test('계정 변경·다른 사이트·사용자 취소 시 진행 중 결과는 유효하지 않다',async()=>{
  let customerId=customer, savedOptions, resolveRows;
  const request=harness(createBidRaw({accountId:()=>customerId,adRequest:async (_m,uri,opts)=>{
    if(uri.endsWith('/campaigns')) return [{nccCampaignId:cmp,campaignTp:'WEB_SITE',name:'검증 캠페인'}];
    savedOptions=opts;
    return new Promise(resolve=>{resolveRows=resolve;});
  }}));
  const {body:{account}}=await request('campaigns').result;
  const query={account,group:grp};
  assert.equal((await request('keywords',query,'GET',{'sec-fetch-site':'cross-site'}).result).status,403);
  assert.equal((await request('keywords',query,'PUT').result).status,405);
  const stale=request('keywords',query);
  customerId='8617252';
  resolveRows([]);
  assert.equal((await stale.result).status,409);
  customerId=customer;
  const cancelled=request('keywords',query);
  cancelled.close();
  assert.equal(savedOptions.signal.aborted,true);
  resolveRows([]);
  assert.equal(await cancelled.result,undefined);
});
