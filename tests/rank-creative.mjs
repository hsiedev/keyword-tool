import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import R from '../public/pl-creative-rules.js';
import {createPowerlink,parseAds,trackedMatch,trackMobileRank} from '../powerlink-core.mjs';
import {createTracker} from '../powerlink-track.mjs';

const id=(prefix,i)=>`${prefix}-a001-01-${String(i).padStart(15,'0')}`;
const G=id('grp',1),G2=id('grp',2), K=id('nkw',1),K2=id('nkw',2), A=id('nad',11), B=id('nad',12), C=id('nad',13);
const kw='검증키워드';
const join=(...tab)=>R.mergeRaw(tab.map(r=>R.parseRaw(r)));
const namedKw=[['등록키워드','광고그룹 ID','키워드 ID','커스터머 ID'],[kw,G,K,'11001']];
const namedAds=[['소재ID','광고그룹ID','소재상태','커스터머 ID'],[A,G,'ON','11001']];
const htmlAds=arr=>arr.map(([rank,adId,display='www.example.invalid'])=>`<li data-nlog-params='${JSON.stringify({cr_rank_legacy:rank,...(adId?{ad_id:adId}:{gdid:A}),display_url:display})}'></li>`).join('');
const mo='https://m.ad.search.naver.com/search.naver?where=m_expd&query=test';
const mobile=(ads,total=ads.length,next='')=>`<div id="ct" data-adcount="${total}"><!--! ad-list -->${htmlAds(ads)}<!--! //ad-list -->${next?`<a id="_get_more" data-page-size="${ads.length}" data-total="${total}" data-more-ads-url="${next}">더보기</a>`:''}</div>`;

test('공식 머리글 없는 Keyword 13열, 단일 11열, 반응형 9열을 같은 계정·그룹으로 검증',()=>{
  const kwRow=['11001',G,K,kw,'730','','','0','20','0','2026-12-06T02:00:00Z','',''];
  const single=['11001',G,A,'20','검증용 제목','설명','','','0','2026-12-06T00:00:00Z',''];
  const responsive=['11001',G,B,'20','','','0','2026-12-06T00:00:00Z',''];
  const get = r => R.parseRaw(R.parseText('\ufeff'+r.join('\t')+'\r\n').rows);
  const ready=R.resolve([{kw:'검증 키워드'}],R.mergeRaw([get(kwRow),get(single),get(responsive)]));
  assert.deepEqual(ready.rows[0].ids,[A,B]); assert.equal(ready.rows[0].kid,K);
  assert.throws(()=>get(single.slice(0,-1)),/열 수/);
  assert.throws(()=>R.parseText('소재ID,광고그룹ID\n"깨진표'),/따옴표/);
  const off=single.map((v,i)=>i===8?'1':v); const deleted=responsive.map((v,i)=>i===8?'2026-12-06T03:00:00Z':v);
  assert.equal(R.resolve([{kw}],R.mergeRaw([get(kwRow),get(off),get(deleted)])).rows[0].status,'noCreative');
});

test('키워드·그룹·소재가 명확할 때만 통과하고 중복 그룹은 범위를 골라야 한다',()=>{
  const raw=join([...namedKw,[kw,G2,K2,'11001']], [...namedAds,[B,G2,'ON','11001']]);
  assert.equal(R.resolve([{kw}],raw).rows[0].status,'ambiguous');
  assert.deepEqual(R.resolve([{kw}],raw,G2).rows[0].ids,[B]);
  const kwHyphen=[...namedKw,['검증-키워드',G2,K2,'11001']];
  const split=R.resolve([{kw},{kw:'검증 -키워드'},{kw:'검증 키-워드'},{kw:'비슷한키워드'}],join(kwHyphen,[...namedAds,[B,G2,'ON','11001']]));
  assert.deepEqual(split.rows.map(r=>[r.status,r.ids]),[['ready',[A]],['ready',[B]],['missing',[]],['missing',[]]]);
  const combined=[['키워드','광고그룹ID','소재ID'],[kw,G,A]];
  assert.deepEqual(R.resolve([{kw}],join(combined,[...namedAds,[C,G,'ON','11001']])).rows[0].ids,[A]);
  assert.equal(R.resolve([{kw},{kw:'검증 키워드'}],raw,G).rows[1].status,'duplicate');
  assert.equal(R.resolve([{kw}],join([...namedKw,[kw,G,K2,'11001']],namedAds)).rows[0].status,'conflict');
  assert.throws(()=>R.resolve([{kw}],join(namedKw,[...namedAds,[B,G,'ON','22001']])),/다른 광고 계정/);
  assert.throws(()=>R.resolve([{kw}],join(namedKw,[...namedAds,[A,G2,'ON','11001']])),/같은 소재 ID/);
  assert.throws(()=>R.resolve([{kw}],join([...namedKw,['다른키워드',G,K,'11001']],namedAds)),/같은 키워드 ID/);
  assert.throws(()=>R.resolve([{kw}],join(namedKw,[...namedAds,[A,G,'OFF','11001']])),/상태가 RAW마다/);
  assert.throws(()=>R.parseRaw([namedKw[0],[kw,'grp-not-valid',K,'11001']]),/RAW 2행/);
});

test('소재 ID 비교는 같은 표시 URL을 무시하고 ID가 없는 응답·중복 후보는 보류',async()=>{
  const urls=['https://example.invalid/Event?q=some'];
  assert.equal(trackedMatch(parseAds(htmlAds([[1,B],[2,A]])),urls,{creativeIds:[A]}).me.rank,2);
  assert.equal(trackedMatch(parseAds(htmlAds([[1,B,'https://example.invalid/Event?q=some']])),urls,{creativeIds:[A]}).me,null);
  assert.match(trackedMatch(parseAds(htmlAds([[1,A],[2,B]])),urls,{creativeIds:[A,B]}).unsure,/여러 개/);
  assert.match(trackedMatch(parseAds(htmlAds([[1,B],[1,A]])),urls,{creativeIds:[A]}).unsure,/서로 달라/);
  assert.match(trackedMatch(parseAds(htmlAds([[1,A]])),urls,{creativeIds:[]}).unsure,/검증된 소재/);
  const check=(ads)=>trackMobileRank(mo,urls,async()=>mobile(ads),()=>false,{creativeIds:[A]});
  assert.equal((await check([[1,B],[2,A]])).adId,A);
  assert.equal((await check([[1,B],[2,'']])).coverage,'partial');
  assert.equal((await check([[1,B]])).coverage,'complete');
  const calls=[]; const route='/search.naver?where=m_expd&amp;query=test';
  const ans=await trackMobileRank(mo,urls,async(u,more)=>{calls.push([u,more]);return more?mobile([[2,A]],2):mobile([[1,B]],2,route);},()=>false,{creativeIds:[A]});
  assert.equal(ans.rank,2); assert.equal(ans.adId,A); assert.deepEqual(calls.map(x=>x[1]),[false,true]);
});

test('PC 소재 ID 판정은 공개 목록만 읽고 검색광고 API를 부르지 않는다',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'rank-creative-pc-'));
  const real=globalThis.fetch; const calls=[];
  globalThis.fetch=async u=>{const url=new URL(u);calls.push(url.hostname);return new Response(htmlAds([[1,B],[2,A]]));};
  try {
    const pub=createPowerlink({dataDir:root,hasAd:()=>false,adRequest:()=>{throw Error('광고 API를 부르면 안 돼요');}});
    const r=await pub.rankOnce('검증',[], 'pc',()=>false,{creativeIds:[A]});
    assert.deepEqual([r.rank,r.adId,r.coverage],[2,A,'found']);assert.deepEqual(calls,['ad.search.naver.com']);
  }finally{globalThis.fetch=real;fs.rmSync(root,{recursive:true,force:true});}
});

test('서버 재검증, URL→소재 기준 변경, 이전 기록 보존, 잘못된 실제 결과 보류',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'rank-creative-save-'));
  let signal='correct'; const calls=[];
  const apiOpts={root,limiter:()=>({pauseUntil:0,mode:'ready'}),hasAd:()=>false,rankOnce:async(_kw,_urls,dev,_stop,opts)=>{
    calls.push({dev,ids:opts?.creativeIds});
    return opts?{rank:4,total:6,coverage:'found',adId:signal==='correct'?A:B}:{rank:3,total:5,coverage:'found'};
  }};
  const tr=createTracker(apiOpts);
  const call=(route,body,other=tr)=>other.handle({method:body?'POST':'GET'},{},new URL('/api/pl/track'+route,'http://localhost'),async()=>body,(_,status,json)=>({status,json:structuredClone(json)}));
  const body={name:'검증용 기존 추적',urls:['https://example.invalid'],devices:['mo'],items:[{kw,bid0:730,targetMo:2}],start:true,notify:false};
  const raw=join(namedKw,namedAds), check=R.resolve(body.items,raw);
  try {
    const {json:{id:trackerId}}=await call('/save',body);
    const dest=path.join(root,'track',trackerId), poll=async(other=tr)=>(await call('?view=poll&id='+trackerId,undefined,other)).json.selected;
    await tr._tick();
    await call('/bid',{id:trackerId,dev:'mo',key:kw,bid:820});
    const first=(await poll());assert.equal(first.rows[0].r,3);assert.equal(first.matchMode,'url');
    const log=path.join(dest,fs.readdirSync(dest).find(x=>x.endsWith('.jsonl'))), before=fs.readFileSync(log,'utf8');
    const change={...body,id:trackerId,urls:[],matchMode:'creative',creativeRaw:raw,creativeGroup:'',baseCreative:'url',creativeSignature:check.signature,start:false};
    assert.equal((await call('/save',{...change,creativeSignature:'forged'})).status,400);
    assert.equal((await call('/save',{...change,creativeRaw:null})).status,400);
    assert.equal((await poll()).matchMode,'url');
    assert.equal((await call('/save',change)).status,200);
    const after=await poll();assert.equal(after.matchMode,'creative');assert.equal(after.rows[0].r,null);assert.equal(after.bids[0].bid,820);
    assert.equal((await call('/save',change)).status,409);
    assert.equal((await call('/add-keywords',{id:trackerId,keywords:'다른키워드'})).status,409);
    assert.equal((await call('/save',{...change,baseCreative:after.creativeRevision,creativeRaw:null,items:[...body.items,{kw:'새키워드'}]})).status,400);
    signal='wrong'; await tr._tick();let current=await poll();
    assert.match(current.rows[0].ambiguous.reason,/소재 ID와 순위/);assert.equal(current.rows[0].r,null);
    assert.equal(fs.readFileSync(log,'utf8'),before);
    signal='correct';tr._T.get(trackerId).nextAt=0;await tr._tick();current=await poll();
    assert.deepEqual(calls.map(c=>c.ids),[undefined,[A],[A]]);
    assert.equal(current.rows[0].r,4);assert.equal(current.rows[0].creativeId,A);
    const afterLog=fs.readFileSync(log,'utf8');assert.ok(afterLog.startsWith(before));
    assert.equal(JSON.parse(afterLog.slice(before.length).trim())[5].adId,A);
    await call('/stop',{id:trackerId});
    const restarted=createTracker(apiOpts);const re=await poll(restarted);assert.deepEqual(re.items[0].creative.ids,[A]);assert.equal(re.bids[0].bid,820);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
