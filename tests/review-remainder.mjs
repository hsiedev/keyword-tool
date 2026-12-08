import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Creative from '../public/pl-creative-rules.js';
import Bid from '../public/bid-rules.js';
import {cleanTracker,createTracker} from '../powerlink-track.mjs';

const id=(prefix,i=1)=>`${prefix}-a001-01-${String(i).padStart(15,'0')}`;
const names=['정상키워드','한쪽검수','입찰가검수','전체검수'];
const items=names.map((kw,i)=>({kw,targetPc:i+1,targetMo:i+2}));
const devices=['pc','mo'];
const header=['키워드','광고그룹 ID','키워드 ID','소재 ID','키워드 상태','입찰가 유형','입찰가','광고 계정 ID'];
const raw=(dev,changes=[],cid='314')=>Creative.parseRaw([header,...names.map((kw,i)=>{
  const [state='노출가능',kind='개별',bid=400+i*10]=changes[i]||[];
  return [kw,id('grp'),id('nkw',i+1),id('nad',dev==='pc'?10:20),state,kind,bid,cid];
})]);
const normal={pc:raw('pc'),mo:raw('mo')};
const mixed={pc:raw('pc',[[],['검수중'],[],['검수중']]),mo:raw('mo',[[],[],['노출가능','그룹',''],['검수중']])};
const spec={name:'검수 제외 테스트',items,devices,notify:false,matchMode:'creative',start:true};
const activeDefault=[[names[0],'pc'],[names[0],'mo'],[names[1],'mo'],[names[2],'pc']];
function body(scopes,active,options={}) {
  const b={...spec,...options,creativeRawScopes:scopes};
  const v=Creative.resolveDevices(b.items,scopes,Creative.rawDevices(scopes,b.devices),b.creativeGroups,b.creativeManual);
  return {...b,creativeSignature:v.signature,...(active?{creativeReviewSignature:Creative.reviewSignature(Creative.reviewExclusions(v),active)}:{})};
}
const pairs=t=>t.items.flatMap(i=>t.devices.filter(d=>!i.creativeExcluded?.[d]&&(i.deviceOn?.[d]??i.on)).map(d=>[i.key,d]));

test('검수 제외는 키워드×기기 기준이고 검수 상태·명시적 금액 문제만 뺀다',()=>{
  const v=Creative.resolveDevices(items,mixed,devices);
  assert.deepEqual(Creative.reviewExclusions(v).map(r=>[r.key,r.dev,r.status,r.rawBidIssue]),[
    [names[1],'pc','inactive',undefined],[names[3],'pc','inactive',undefined],[names[2],'mo','ready','group'],[names[3],'mo','inactive',undefined],
  ]);
  const partial=cleanTracker(body(mixed,activeDefault));
  assert.deepEqual(pairs(partial),activeDefault);
  assert.deepEqual(partial.items.map(i=>i.key),names.slice(0,3));
  assert.deepEqual(partial.items[1].creativeByDevice.mo.ids,[id('nad',20)]);
  assert.equal(partial.items[1].creativeByDevice.pc,undefined);
  assert.equal(partial.items[2].bid0ByDevice.mo,undefined);
  assert.throws(()=>cleanTracker(body(mixed)),/PC · 한쪽검수/);
  const noBid=Creative.parseRaw([header.slice(0,4),[names[0],id('grp'),id('nkw'),id('nad',20)]]);
  assert.deepEqual(Creative.reviewExclusions(Creative.resolveDevices(items.slice(0,1),{mo:noBid},['mo'])),[]);
});

test('stale 승인, 전체 제외, 미선택 기기의 RAW 누락, 계정 혼합은 진행하지 않는다',()=>{
  assert.throws(()=>cleanTracker({...body(mixed,activeDefault),creativeReviewSignature:'stale'}),/범위가 바뀌었어요/);
  assert.throws(()=>cleanTracker(body(mixed,activeDefault,{start:false})),/시작할 때만/);
  assert.throws(()=>cleanTracker(body(normal,activeDefault)),/제외할 검수 대상이 없어요/);
  assert.throws(()=>cleanTracker(body(mixed,[],{items:items.slice(3)})),/시작할 수 있는 행이 없어요/);
  assert.throws(()=>cleanTracker(body({pc:mixed.pc},[[names[0],'pc']]),null),/모바일의 키워드 RAW/);
  assert.throws(()=>body({...mixed,mo:raw('mo',[],'999')},activeDefault),/광고 계정의 RAW가 섞였어요/);
  assert.throws(()=>cleanTracker({...body(mixed,activeDefault),items:items.slice(0,2)}),/다시 검증/);
  const changed={...mixed,pc:raw('pc',[[],['중지'],[],['노출가능']])};
  assert.throws(()=>cleanTracker({...body(mixed,activeDefault),creativeRawScopes:changed}),/다시 검증/);
  const candidates=[...items,{kw:'길'.repeat(61)},{kw:'정상 키워드',targetPc:1}];
  const p=cleanTracker(body(mixed,activeDefault,{items:candidates.filter((_,i)=>i!==5)}));
  assert.deepEqual(pairs(p),activeDefault);
  assert.equal(p.items.length,3);
  const canonical=body(mixed,activeDefault,{items:candidates.slice(0,4)});
  const dup=cleanTracker({...canonical,items:[...canonical.items,candidates[5]]});
  assert.deepEqual(pairs(dup),activeDefault);
  const changedSwitch=cleanTracker(body(normal,undefined,{items:[{...items[0],on:false},...items.slice(1)]}));
  changedSwitch.items[1].deviceOn={mo:false}; changedSwitch.items[2].on=false;
  assert.throws(()=>cleanTracker(body(mixed,activeDefault),changedSwitch),/시작할 수 있는 행이 없어요/);
});

test('검수 제외 저장, 확인 회차, 기존 설정·로그·입찰 기록, 재시작과 재검증',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'review-remainder-'));
  const calls=[];
  const options={root,hasAd:()=>false,limiter:()=>({mode:'ready',pauseUntil:0}),rankOnce:async(kw,_urls,d)=>{
    calls.push([kw,d]);return {rank:d==='pc'?2:4,total:8,coverage:'found',adId:id('nad',d==='pc'?10:20)};
  }};
  const call=(tracker,route,data)=>tracker.handle({method:data?'POST':'GET'},{},new URL('/api/pl/track'+route,'http://localhost'),async()=>data,(_,status,json)=>({status,json:structuredClone(json)}));
  try {
    let t=createTracker(options);
    const send=(route,b)=>call(t,route,b);
    assert.equal((await send('/save',body(mixed,activeDefault))).status,400);
    assert.equal((await send('/save-reviewed',body(normal))).status,400);
    const made=await send('/save',body(normal));assert.equal(made.status,200,JSON.stringify(made));
    const tid=made.json.id, poll=async()=> (await send('?view=poll&id='+tid)).json.selected;
    assert.equal((await send('?lite=1')).json.reviewRemainder,true);
    await t._tick(); assert.equal(calls.splice(0).length,8);
    const dir=path.join(root,'track',tid), points=path.join(dir,fs.readdirSync(dir).find(x=>x.endsWith('.jsonl')));
    await send('/bid',{id:tid,key:names[1],dev:'pc',bid:880,focus:false});
    const bidFile=path.join(dir,'bids.json'), oldPoints=fs.readFileSync(points,'utf8'), oldBids=fs.readFileSync(bidFile,'utf8');
    await send('/bulk',{id:tid,rows:[{key:names[0],dev:'mo'}],on:false});
    const head=await poll(), short=activeDefault.filter(([k,d])=>k!==names[0]||d!=='mo');
    const draft=body(mixed,short,{id:tid,baseCreative:head.creativeRevision,baseKeys:head.items.map(i=>i.key),items:items.map(x=>({...x,targetPc:8,bid0:990}))});
    let res=await send('/save-reviewed',{...draft,creativeReviewSignature:'stale'}); assert.equal(res.status,400);assert.deepEqual((await poll()).items,head.items);
    res=await send('/save-reviewed',draft); assert.equal(res.status,200,JSON.stringify(res));
    let now=await poll(); assert.deepEqual(now.rows.filter(r=>r.on).map(r=>[r.key,r.dev]),short);
    assert.equal(now.items.length,4);
    const historical=now.rows.find(r=>r.key===names[1]&&r.dev==='pc');
    assert.ok(historical.reviewExcluded);assert.equal(historical.r,2);assert.equal(historical.target,2);
    assert.equal(now.items.find(r=>r.key===names[3]).bid0,null);
    assert.equal(now.bids.find(b=>b.key===names[1]).bid,880);
    assert.equal(fs.readFileSync(points,'utf8'),oldPoints);
    assert.equal(fs.readFileSync(bidFile,'utf8'),oldBids);
    assert.equal((await send('/save-reviewed',draft)).status,409);
    const attempt=await send('/bulk',{id:tid,rows:[{key:names[1],dev:'pc'}],on:true});
    assert.equal(attempt.json.on,0);assert.equal(attempt.json.skipped.length,1);
    await t._tick();assert.deepEqual(calls.splice(0),short);
    await send('/stop',{id:tid}); t=createTracker(options);
    now=await poll();assert.equal(now.rows.filter(r=>r.reviewExcluded).length,4);
    const reused=await send('/save',{...spec,id:tid,baseCreative:now.creativeRevision,start:false});
    assert.equal(reused.status,200,JSON.stringify(reused));
    assert.equal((await poll()).items[1].creativeByDevice.pc.ids[0],id('nad',10));
    const repaired=await send('/save',body(normal,undefined,{id:tid,start:false,baseCreative:(await poll()).creativeRevision}));
    assert.equal(repaired.status,200,JSON.stringify(repaired));
    now=await poll();assert.equal(now.rows.filter(r=>r.reviewExcluded).length,0);
    assert.equal(now.rows.find(r=>r.key===names[1]&&r.dev==='pc').on,true);
    assert.equal(now.rows.find(r=>r.key===names[0]&&r.dev==='mo').on,false);
    assert.ok(fs.readFileSync(points,'utf8').startsWith(oldPoints));assert.equal(fs.readFileSync(bidFile,'utf8'),oldBids);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('입찰가 CSV 재검증 결과에서 바뀐 행만 분리하고 원래 검토는 변경하지 않는다',()=>{
  const targets=Bid.parseTargets([['키워드','변경입찰가'],[names[0],700],['다른키워드',800]]);
  const source=Bid.parseRaw([['키워드','광고그룹 ID','키워드 ID','키워드입찰가','입찰가 유형'],[names[0],id('grp'),id('nkw'),400,'키워드입찰가'],['다른키워드',id('grp'),id('nkw',2),500,'키워드입찰가']]);
  const reviewed=Bid.review(Bid.match(targets,source));
  const selected=reviewed.filter(r=>r.status==='ready');
  assert.equal(selected.length,2);
  const before=structuredClone(selected), fresh=source.map((r,i)=>i?{...r,bid:600}:r);
  const check=Bid.assessExport(targets,fresh,selected);
  assert.deepEqual(check.verified.map(r=>[r.kw,r.bid]),[[names[0],700]]);
  assert.equal(check.excluded[0].kw,'다른키워드');
  assert.deepEqual(selected,before);
  assert.throws(()=>Bid.validateExport(targets,fresh,selected),/RAW 재검증/);
  assert.equal(Bid.assessExport(targets,[],selected).verified.length,0);
  assert.equal(Bid.assessExport(targets,source,[selected[0],selected[0]]).verified.length,0);
});
