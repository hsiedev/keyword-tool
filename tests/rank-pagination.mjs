import assert from 'node:assert/strict';
import { trackMobileRank } from '../powerlink-core.mjs';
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
a=await go(page([1,2],71,null,base,2),page([3,4],71,null,base,2),page([5,6],71,null,base,2),page([7,8],71,null,base,2));assert.equal(a.calls.length,4);assert.equal(a.result.coverage,'partial');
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
  const request=async(route='/api/pl/track')=>tr.handle({method:'GET'},{},new URL('http://localhost'+route),()=>({}),(_res,status,body)=>{assert.equal(status,200);return body;});
  await tr._tick();
  let view=await request();const firstRow=view.trackers[0].rows[0];
  assert.equal(view.trackers[0].checks,1); assert.equal(firstRow.r,7); assert.equal(firstRow.partial.checked,15);assert.equal(firstRow.partial.listed,18);
  assert.equal(view.events.some(e=>e.type==='gone'),false);assert.equal(fs.readdirSync(folder).filter(f=>f.endsWith('.jsonl')).length,0);
  answer={rank:16,total:18,listed:18,coverage:'found',display:'target.invalid/path'};
  tr._T.get(id).nextAt=0;await tr._tick();view=await request();
  assert.equal(view.trackers[0].rows[0].r,16);assert.equal(view.trackers[0].rows[0].partial,null);assert.equal(view.trackers[0].checks,2);
} finally {fs.rmSync(root,{recursive:true,force:true});}
console.log('순위 추적: 15→18개 조회와 16위 발견, 미완료/미노출 구분, 기록·알림 보존 통과');
