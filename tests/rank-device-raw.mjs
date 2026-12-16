import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import R from '../public/pl-creative-rules.js';
import {createTracker} from '../powerlink-track.mjs';

const id=(prefix,i)=>`${prefix}-a001-01-${String(i).padStart(15,'0')}`;
const G=id('grp',1), M=id('grp',2), K=id('nkw',1), KM=id('nkw',2), KX=id('nkw',3), A=id('nad',11), B=id('nad',22), C=id('nad',33);
const kw='검증키워드', items=[{kw,bid0:710,targetPc:2,targetMo:3}], devices=['pc','mo'];
const parse=(h,...rows)=>R.parseRaw([h,...rows]);
const exportHead=['키워드','총비용','입찰가 유형','입찰가','평균노출순위','노출수','클릭률(%)','클릭수','수정시각','PC 연결 URL','Mobile 연결 URL','평균 CPC','광고 연관지수','키워드 ID','등록시각','상태','클릭 기대지수'];
const exportLine=(keyword,kid,state='노출가능')=>[keyword,'0원','키워드',100,0,0,0,0,'2026-12-07T10:41:20+09:00','https://example.test/pc','https://example.test/mo','0원','-',kid,'2026-12-04T15:29:54+09:00',state,'-'];
const keywordHead=['키워드','광고그룹 ID','키워드 ID','광고 계정 ID'];
const adHead=['소재 ID','광고그룹 ID','소재 상태','광고 계정 ID'];
const pairHead=['키워드','광고그룹 ID','키워드 ID','소재 ID','광고 계정 ID'];
const keywordMaster=(...rows)=>parse(keywordHead,...rows.map(r=>[...r,'1234']));
const adMaster=(...rows)=>parse(adHead,...rows.map(([a,g,cid])=>[a,g,'ON',cid||'1234']));
const pair=(gid,kid,ad)=>parse(pairHead,[kw,gid,kid,ad,'1234']);
const list=(kid,status='노출가능')=>parse(exportHead,['키워드 1개 결과','0원'],exportLine(kw,kid,status));
const both={shared:R.mergeRaw([keywordMaster([kw,G,K],[kw,M,KM]),adMaster([A,G],[B,M])]),pc:list(K),mo:list(KM)};
const pcAndMobile=v=>v.rows.map(r=>[r.dev,r.status,r.gid,r.ids]);

test('광고관리 키워드 목록 엑셀 형식은 요약행을 건너뛰고 키워드 ID로만 읽는다',()=>{
  const parsed=parse(exportHead,['키워드 664개 결과','295,026원'],exportLine(kw,K),exportLine('중지키워드',KM,'중지: 키워드 노출 제한'));
  assert.deepEqual(parsed.refs.map(r=>[r.kw,r.kid,r.state]),[[kw,K,'ok'],['중지키워드',KM,'off']]);
  assert.equal(parsed.ads.length+parsed.keywords.length+parsed.pairs.length,0);
  assert.throws(()=>R.resolveDevices(items,{pc:parsed},['pc']),/PC: 키워드 목록은 읽었지만 광고그룹 ID가 없어요/);
  assert.throws(()=>parse(exportHead,exportLine(kw,A)),/키워드와 키워드 ID/);
});

test('공통 마스터와 기기별 키워드 목록의 정확한 키워드 ID로 서로 다른 그룹을 찾는다',()=>{
  const matched=R.resolveDevices(items,both,devices);
  assert.equal(matched.ready,2);
  assert.deepEqual(pcAndMobile(matched),[['pc','ready',G,[A]],['mo','ready',M,[B]]]);
  assert.deepEqual(pcAndMobile(R.resolveDevices(items,{...both,pc:list(KX)},devices)),[['pc','missing','',[]],['mo','ready',M,[B]]]);
  assert.equal(R.resolveDevices(items,{...both,pc:list(K,'중지: 키워드 노출 제한')},devices).byDevice.pc.rows[0].status,'inactive');
  assert.equal(R.resolveDevices(items,both,devices,{pc:M,mo:M}).byDevice.pc.rows[0].status,'scope');
});

test('기기 소재는 공통 소재나 다른 기기의 소재와 섞지 않는다',()=>{
  const shared=R.mergeRaw([keywordMaster([kw,G,K]),adMaster([C,G])]);
  const v=R.resolveDevices(items,{shared,pc:adMaster([A,G]),mo:adMaster([B,G])},devices);
  assert.deepEqual(v.rows.map(r=>r.ids),[[A],[B]]);
  assert.throws(()=>R.resolveDevices(items,{pc:pair(G,K,A)},devices),/모바일: 키워드 RAW가 없어요/);
  assert.throws(()=>R.resolveDevices(items,{shared,pc:adMaster([A,G,'9999'])},['pc']),/서로 다른 광고 계정/);
  assert.throws(()=>R.resolveDevices(items,{pc:pair(G,K,A),mo:pair(M,KM,A)},devices),/같은 소재 ID/);
  assert.equal(R.resolveDevices(items,{shared:pair(G,K,A),pc:keywordMaster([kw,G,KX])},['pc']).rows[0].status,'conflict');
});

test('PC·모바일 ID를 서버에서 별도 재검증하고 변경된 기기의 최근 순위만 초기화한다',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'rank-raw-device-'));
  const calls=[];
  const options={root,hasAd:()=>false,limiter:()=>({pauseUntil:0,mode:'ready'}),rankOnce:async(_kw,_urls,dev,_stop,opts)=>{
    calls.push([dev,opts?.creativeIds]);
    return {rank:dev==='pc'?3:5,total:7,coverage:'found',adId:dev==='pc'?A:B};
  }};
  const tr=createTracker(options);
  const call=(route,body,srv=tr)=>srv.handle({method:body?'POST':'GET'},{},new URL('/api/pl/track'+route,'http://localhost'),async()=>body,(_,status,json)=>({status,json:structuredClone(json)}));
  const spec={name:'기기별 RAW 검증',urls:[],matchMode:'creative',items,devices,notify:false,start:true,creativeGroups:{pc:G,mo:M}};
  const payload=(scopes,base=spec)=>({...base,creativeRawScopes:scopes,creativeSignature:R.resolveDevices(base.items,scopes,base.devices,base.creativeGroups).signature});
  try{
    const first=payload(both);
    assert.equal((await call('/save',{...first,creativeRawScopes:{...both,pc:both.mo,mo:both.pc}})).status,400);
    const {status,json:{id:tid}}=await call('/save',first);assert.equal(status,200);
    const poll=async(srv=tr)=>(await call('?view=poll&id='+tid,undefined,srv)).json.selected;
    await tr._tick(); let state=await poll();
    assert.deepEqual(new Map(calls),new Map([['pc',[A]],['mo',[B]]]));
    assert.deepEqual(new Map(state.rows.map(r=>[r.dev,[r.r,r.creativeId,r.creativeCount]])),new Map([['pc',[3,A,1]],['mo',[5,B,1]]]));
    assert.deepEqual(state.items[0].creativeByDevice,{pc:{gid:G,kid:K,ids:[A]},mo:{gid:M,kid:KM,ids:[B]}});
    assert.deepEqual(state.creativeGroups,{pc:G,mo:M});
    const dir=path.join(root,'track',tid), f=path.join(dir,fs.readdirSync(dir).find(x=>x.endsWith('.jsonl')));
    const history=fs.readFileSync(f,'utf8');
    assert.deepEqual(new Set(history.trim().split('\n').map(l=>JSON.parse(l)[5].adId)),new Set([A,B]));
    await call('/bid',{id:tid,dev:'pc',key:kw,bid:880,focus:false});
    const body={...spec,id:tid,baseCreative:state.creativeRevision,start:false};
    const changed=payload({...both,pc:R.mergeRaw([both.pc,adMaster([C,G])])},body);
    assert.equal((await call('/save',changed)).status,200);
    state=await poll();const byDev=new Map(state.rows.map(r=>[r.dev,r]));
    assert.equal(byDev.get('pc').r,null);assert.equal(byDev.get('mo').r,5);assert.equal(byDev.get('mo').creativeId,B);
    assert.equal(state.bids.find(b=>b.dev==='pc').bid,880);assert.equal(fs.readFileSync(f,'utf8'),history);
    assert.equal((await call('/save',changed)).status,409);
    assert.equal((await call('/save',{...body,baseCreative:state.creativeRevision})).status,200);
    await call('/stop',{id:tid});
    const again=await poll(createTracker(options));
    assert.deepEqual(again.items[0].creativeByDevice.pc.ids,[C]);
    const single={...spec,devices:['pc'],start:false,creativeGroups:{pc:G}};
    const saved=await call('/save',payload({pc:pair(G,K,A)},single));assert.equal(saved.status,200);
    assert.equal((await call('/save',{...single,id:saved.json.id,devices})).status,400);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
