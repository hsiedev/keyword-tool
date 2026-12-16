import {test} from 'node:test';
import assert from 'node:assert/strict';
import R from '../public/pl-creative-rules.js';
import {cleanTracker} from '../powerlink-track.mjs';
import {bidReport, existingBid, buildBidText, buildBidXlsx} from '../track-report.mjs';

const id=(s,n)=>`${s}-a001-01-${String(n).padStart(15,'0')}`;
const kw='검증키워드', K=id('nkw',1), M=id('nkw',2), G=id('grp',1), GM=id('grp',2), A=id('nad',1), AM=id('nad',2), A2=id('nad',3);
const items=[{kw,bid0:666}], devices=['pc','mo'], manual={pc:[A],mo:[AM]};
const list=(kid,value,type='키워드')=>R.parseRaw([['키워드','키워드 ID','입찰가 유형','입찰가','상태'],[kw,kid,type,value,'노출가능']]);
const master=(kid,gid,value,flag)=>R.parseRaw([['77',gid,kid,kw,value,'','',0,20,flag,'','','']]);
const prepare=(raw, checked=devices, extra={}, entered=manual, chosen=devices)=>({name:'검증',devices:chosen,items,matchMode:'creative',creativeRawScopes:raw,creativeManual:entered,creativeSignature:R.resolveDevices(items,raw,checked,extra,entered).signature,creativeGroups:extra});

test('같은 키워드라도 PC·모바일 RAW의 소재 ID, 키워드 ID, 입찰가 유형과 0원을 독립 적용',()=>{
  const scopes={pc:list(K,'₩ 1,200'),mo:list(M,0,'기본')};
  const check=R.resolveDevices(items,scopes,devices,{},manual);
  assert.deepEqual(check.rows.map(r=>[r.kid,r.ids[0],r.rawBid,r.rawBidKind]),[[K,A,1200,undefined],[M,AM,0,'group-display']]);
  const t=cleanTracker(prepare(scopes));
  assert.deepEqual(t.items[0].bid0ByDevice,{pc:{value:1200,kind:'raw'},mo:{value:0,kind:'group-display'}});
  assert.equal(t.items[0].bid0,666);
  assert.ok(!('creativeRawScopes' in t));
});

test('금액, 유형 또는 기기 범위가 검증 후 바뀌면 저장 거부',()=>{
  const scopes={pc:list(K,1200),mo:list(M,880)};
  const b=prepare(scopes);
  for(const pc of [list(K,1201),list(K,1200,'기본')])assert.throws(()=>cleanTracker({...b,creativeRawScopes:{...scopes,pc}}),/화면에서 검증한 소재 ID 또는 입찰가/);
  assert.throws(()=>cleanTracker(prepare({pc:list(K,1000)},['pc'])),/모바일의 키워드 RAW/);
});

test('복수의 금액, 소수, 범위 초과, 잘못된 유형, 그룹 기본가 불명은 자동 입력하지 않음',()=>{
  const res=raw=>R.resolveDevices(items,{pc:raw},['pc'],{},manual).rows[0];
  assert.equal(res(R.mergeRaw([list(K,500),list(K,600)])).rawBidIssue,'conflict');
  for(const [bid,type] of [[100001,'키워드'],[44.8,'키워드'],['3,00','키워드'],['-1','키워드'],[300,'기타']]) assert.equal(res(list(K,bid,type)).rawBidIssue,'invalid');
  assert.equal(res(list(K,'')).rawBid,undefined);
  assert.equal(res(list(K,'','기본')).rawBidIssue,'group');
  const t=cleanTracker(prepare({pc:R.mergeRaw([list(K,500),list(K,600)]),mo:list(M,'')}));
  assert.equal(existingBid(t.items[0],'pc'),null,'공통 키워드 파일 값으로 충돌을 덮지 않음');
  assert.equal(existingBid(t.items[0],'mo'),666,'RAW 금액 자체가 없으면 기존 공통값 유지');
});

test('등록 키워드 마스터의 개별가·그룹 기본가 플래그와 광고관리 표시 금액 구분',()=>{
  const res=raw=>R.resolveDevices(items,{pc:raw},['pc'],{},manual).rows[0];
  assert.equal(res(master(K,G,380,'0')).rawBid,380);
  assert.equal(res(master(K,G,380,'1')).rawBidIssue,'group');
  assert.equal(res(master(K,G,380,'')).rawBidIssue,'invalid');
  const joined=res(R.mergeRaw([master(K,G,380,'1'),list(K,1200,'기본')]));
  assert.deepEqual([joined.rawBid,joined.rawBidKind],[1200,'group-display']);
  assert.equal(res(R.mergeRaw([master(K,G,380,'1'),list(K,1200)])).rawBidIssue,'conflict');
});

test('PC RAW만 다시 검증하면 모바일 저장값 보존, 재검증 없는 수정과 새 기기는 거부',()=>{
  const t=cleanTracker(prepare({pc:list(K,1200),mo:list(M,880)}));
  const scopes={pc:list(K,1450)}, entered={...manual,pc:[A2]};
  const next=cleanTracker(prepare(scopes,['pc'],{},entered),t,1000);
  assert.deepEqual(next.items[0].creativeByDevice.mo,t.items[0].creativeByDevice.mo);
  assert.deepEqual(next.items[0].bid0ByDevice.mo,t.items[0].bid0ByDevice.mo);
  assert.equal(existingBid(next.items[0],'pc'),1450);
  assert.equal(existingBid(next.items[0],'pc',999),1200);
  assert.throws(()=>cleanTracker(prepare(scopes,['pc'],{mo:GM},entered),t),/모바일의 키워드 RAW/);
  assert.throws(()=>cleanTracker(prepare(scopes,['pc'],{},{...entered,mo:[A]}),t),/모바일 소재 ID가 바뀌었어요/);
  const incomplete=cleanTracker(prepare({pc:list(K,'','기본')},['pc'],{},entered),next,2000);
  assert.equal(existingBid(incomplete.items[0],'pc'),1450,'새 RAW에 같은 등록 키워드의 금액이 없으면 이전 검증값을 지우지 않음');
  const other=cleanTracker(prepare({pc:list(id('nkw',3),'')},['pc'],{},entered),next,2000);
  assert.equal(existingBid(other.items[0],'pc'),null,'등록 키워드 ID가 바뀌면 이전 RAW 값 미사용');
  const back=cleanTracker({items,devices,notify:false,matchMode:'url',urls:['https://example.test']},next,3000);
  assert.equal(existingBid(back.items[0],'pc'),666);
  assert.equal(existingBid(back.items[0],'pc',2500),1450);
});

test('새 검증에서 비선택 기기의 예전 매핑·입찰가 유지, 다른 광고그룹에 소재 중복은 거부',()=>{
  const t=cleanTracker(prepare({pc:master(K,G,1000,0),mo:master(M,GM,2000,0)}));
  assert.throws(()=>cleanTracker(prepare({pc:master(K,G,3000,0)},['pc'],{},{...manual,pc:[AM]}),t),/서로 다른 광고그룹/);
  const next=cleanTracker(prepare({pc:master(K,G,3000,0)},['pc'],{},manual,['pc']),t);
  assert.deepEqual(next.items[0].creativeByDevice.mo,t.items[0].creativeByDevice.mo);
  assert.equal(existingBid(next.items[0],'mo'),2000);
  const restored=cleanTracker({items,devices,matchMode:'creative',creativeManual:manual},JSON.parse(JSON.stringify(next)));
  assert.equal(existingBid(restored.items[0],'mo'),2000);
});

test('수동 입찰 기록의 당시 기기별 기준값을 사용해 RAW 교체 전후 보고서와 엑셀·TXT 금액을 맞춤',()=>{
  const t0=cleanTracker(prepare({pc:list(K,1200),mo:list(M,880)}));
  const date=new Date(2026,11,8,12).getTime();
  const t=cleanTracker(prepare({pc:list(K,1550)},['pc']),t0,date);
  t.bids=[{key:kw,dev:'pc',at:date-1000,bid:1500},{key:kw,dev:'mo',at:date+1000,bid:950},{key:kw,dev:'pc',at:date+2000,bid:1800}];
  const rep=bidReport(t,[],{from:date-2000,to:date+3000});
  assert.deepEqual(rep.rows.map(r=>[r.dev,r.bid0,r.bid1]),[['pc',1200,1500],['pc',1500,1800],['mo',880,950]]);
  const s={...rep,name:'검증',title:'검증',updated:date};
  assert.match(buildBidText([s]),/PC\t1200\t1500/);
  assert.ok(buildBidXlsx([s]).length>512);
});
