import assert from 'node:assert/strict';
import { trackMobileRank } from '../powerlink-rank.mjs';
import { createTracker } from '../powerlink-track.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const url='https://m.ad.search.naver.com/search.naver?where=m_expd&query=fixture';
const base='/search.naver?where=m_expd&amp;query=fixture&amp;buckets=fixture';
const target=['https://target.invalid/path'];
const ranks=(from,n)=>Array.from({length:n},(_,i)=>i+from);
const list=(rs,found)=>rs.map(r=>`<li data-nlog-params='${JSON.stringify({cr_rank_legacy:r,ad_id:'nad-a001-01-fixture',display_url:r===found?'https://target.invalid/path':'https://other.invalid'})}'></li>`).join('');
const page=(rs,total,found,more=base,size=15)=>`<div id="ct" data-adcount="${total}"><!--! ad-list -->${list(rs,found)}<!--! //ad-list --><em id="_total_count">${total}</em>${more?`<a id="_get_more" data-page-size="${size}" data-total="${total}" data-more-ads-url="${more}">더보기</a>`:''}</div>`;
const first=page(ranks(1,15),18);
const end=page(ranks(16,3),18,16,null);
const go=async(...scenes)=>{const calls=[];const result=await trackMobileRank(url,target,async(u,extra)=>{calls.push([u,extra]);const v=scenes.shift();if(v instanceof Error)throw v;return v||'';});return {result,calls};};
let a=await go(first,end);
assert.equal(a.result.rank,16);assert.equal(a.result.total,18);assert.equal(a.result.coverage,'found');
assert.equal(a.calls[0][1],false);assert.equal(a.calls[1][1],true);
assert.equal(new URL(a.calls[1][0]).searchParams.get('page'),'2');
assert.equal(new URL(a.calls[1][0]).searchParams.get('buckets'),'fixture');
a=await go(page(ranks(1,15),18,4),end);assert.equal(a.result.rank,4);assert.equal(a.calls.length,1);
a=await go(first,page(ranks(16,3),18,null,null));assert.equal(a.result.rank,null);assert.equal(a.result.coverage,'complete');
a=await go(first,new Error('fetch failed'));assert.equal(a.result.coverage,'partial');assert.equal(a.result.total,15);assert.equal(a.result.listed,18);
a=await go(first,first);assert.equal(a.result.coverage,'partial');assert.equal(a.calls.length,2);
a=await go(first,page([17,18],18,17));assert.equal(a.result.rank,null);assert.equal(a.result.coverage,'partial');
a=await go(page(ranks(1,15),18,null,'//example.invalid/search.naver'));assert.equal(a.calls.length,1);assert.equal(a.result.coverage,'partial');
a=await go(page(ranks(1,15),18,null,base.replace('query=fixture','query=other')));assert.equal(a.calls.length,1);assert.equal(a.result.coverage,'partial');
a=await go(page([1,2],2,null,null));assert.equal(a.result.coverage,'complete');assert.equal(a.calls.length,1);
const across = (total, found) => Array.from({length:Math.ceil(total/15)}, (_,i)=>
  page(ranks(i*15+1, Math.min(15,total-i*15)),total,found,(i+1)*15<total?base:null));
a=await go(...across(99,76)); // 6페이지에서 찾으면 7페이지까지 불필요하게 조회하지 않음
assert.equal(a.result.rank,76);assert.equal(a.result.coverage,'found');assert.equal(a.calls.length,6);
assert.deepEqual(a.calls.map(([u])=>Number(new URL(u).searchParams.get('page')||1)),[1,2,3,4,5,6]);
a=await go(...across(99));assert.equal(a.result.rank,null);assert.equal(a.result.coverage,'complete');
assert.equal(a.result.total,99);assert.equal(a.calls.length,7);
const longList=across(99);
a=await go(...longList.slice(0,5),longList[4]);assert.equal(a.result.coverage,'partial');assert.equal(a.result.total,75);assert.equal(a.calls.length,6);
a=await go(...longList.slice(0,5),new Error('fetch failed'));assert.equal(a.result.coverage,'partial');assert.equal(a.result.total,75);
const guarded=Object.assign(new Error('검색 보호 대기'),{code:'PL_SEARCH_HOLD'});
await assert.rejects(go(...longList.slice(0,5),guarded),e=>e===guarded);
let pagesRead=0;
await assert.rejects(trackMobileRank(url,target,async()=>longList[pagesRead++],()=>pagesRead===5),/STOP/);
assert.equal(pagesRead,5);
await assert.rejects(trackMobileRank(url,target,async()=>first,()=>true),/STOP/);

// Exercise real tracker persistence: incomplete observation preserves previous rank,
// does not add a history point, and cannot emit a false gone transition.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'rank-pagination-'));
try {
  const id='tr1796093990982test',folder=path.join(root,'track',id);fs.mkdirSync(folder,{recursive:true});
  const now=Date.now(), urlList=['https://target.invalid/path'];
  fs.writeFileSync(path.join(folder,'tracker.json'),JSON.stringify({id,name:'fixture',urls:urlList,devices:['mo'],items:[{key:'fixture',kw:'fixture',on:true}],last:{'fixture|mo':{r:7,at:now-60000,total:15,n:1,state:'show'}},interval:5,on:true,checks:1,rounds:0}));
  let answer={rank:null,total:15,listed:18,coverage:'partial',reason:'fixture page ended'};
  const tr=createTracker({root,rankOnce:async()=>answer,limiter:()=>({pauseUntil:0}),hasAd:()=>false});
  const report=async()=>{let text;const route='/api/pl/track/report?id='+id+'&format=txt';await tr.handle({method:'GET'},{writeHead:s=>assert.equal(s,200),end:x=>{text=x;}},new URL('http://localhost'+route),()=>({}),()=>assert.fail('report failed'));return text;};
  const request=async(route='/api/pl/track')=>tr.handle({method:'GET'},{},new URL('http://localhost'+route),()=>({}),(_res,status,body)=>{assert.equal(status,200);return body;});
  await tr._tick();
  let view=await request();const firstRow=view.trackers[0].rows[0];
  assert.equal(view.trackers[0].checks,1); assert.equal(firstRow.r,7); assert.equal(firstRow.partial.checked,15);assert.equal(firstRow.partial.listed,18);
  assert.equal(view.events.some(e=>e.type==='gone'),false);assert.equal(fs.readdirSync(folder).filter(f=>f.endsWith('.jsonl')).length,0);
  assert.match(await report(),/fixture\t[^\t]*\t미확인\r?\n/);
  answer=(await go(...across(99,76))).result;
  tr._T.get(id).nextAt=0;await tr._tick();view=await request();
  assert.match(await report(),/fixture\t[^\t]*\t76위\(더보기\)\r?\n/);
  assert.equal(view.trackers[0].rows[0].r,76);assert.equal(view.trackers[0].rows[0].partial,null);assert.equal(view.trackers[0].checks,2);
} finally {fs.rmSync(root,{recursive:true,force:true});}
console.log('순위 추적: 6페이지 76위 발견과 7페이지 끝까지 확인, 미완료/미노출 구분, 기록·알림 보존 통과');
