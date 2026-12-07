import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import R from '../public/pl-creative-rules.js';
import {createTracker} from '../powerlink-track.mjs';

const id=(prefix,i)=>`${prefix}-a001-01-${String(i).padStart(15,'0')}`;
const G=id('grp',1), M=id('grp',2), K=id('nkw',1), KM=id('nkw',2), A=id('nad',11), B=id('nad',22), C=id('nad',33);
const kw='검증키워드', items=[{kw,bid0:700}], devices=['pc','mo'];
const refs=(...rows)=>R.parseRaw([['키워드','키워드 ID','상태'],...rows]);
const active=refs([kw,K,'노출가능']);
const keyword=(...rows)=>R.parseRaw([['키워드','광고그룹 ID','키워드 ID'],...rows]);
const ads=(...rows)=>R.parseRaw([['소재 ID','광고그룹 ID','소재 상태'],...rows]);
const verified=(scope={shared:active},manual={shared:[A],mo:[B]},targets=items,d=devices)=>R.resolveDevices(targets,scope,d,{},manual);

test('소재 ID 텍스트는 한 칸당 5개, 정확한 파워링크 ID만 받고 중복은 막는다',()=>{
  const five=Array.from({length:5},(_,i)=>id('nad',i+1));
  assert.deepEqual(R.parseManualIds([...five].reverse().join('\r\n')),five);
  assert.deepEqual(R.parseManualIds(`${A}, ${B}\t${C}`),[A,B,C]);
  assert.throws(()=>R.parseManualIds([...five,A].join('\n')),/최대 5개/);
  assert.throws(()=>R.parseManualIds(`${A}\n${A}`),/중복/);
  assert.throws(()=>R.parseManualIds(K),/파워링크 소재 ID/);
  assert.throws(()=>R.parseManualIds('https://example.test/'),/파워링크 소재 ID/);
  assert.throws(()=>R.normalizeManual({mo:['URL']}),/모바일 전용/);
  assert.throws(()=>R.normalizeManual({shared:A}),/텍스트로/);
});

test('키워드 ID만 있는 RAW와 직접 입력을 대조하고 광고그룹은 만들어 내지 않는다',()=>{
  const check=verified();
  assert.equal(check.ready,2);
  assert.deepEqual(check.rows.map(r=>[r.dev,r.gid,r.kid,r.manual,r.ids]),[['pc','',K,true,[A]],['mo','',K,true,[B]]]);
  assert.match(check.rows[0].reason,/광고그룹 관계 미확인/);
  assert.equal(check.byDevice.pc.groups.length,0);
  assert.deepEqual(verified({shared:active},{shared:[A]}).rows.map(r=>r.ids),[[A],[A]]);
  assert.throws(()=>verified({}, {shared:[A]}),/키워드 RAW가 없어요/);
  assert.throws(()=>verified({shared:active},{pc:[A]}),/모바일:/);
  assert.equal(verified({shared:active},{shared:[A]},[{kw:'RAW에없는키워드'}]).rows[0].status,'missing');
  assert.equal(verified({shared:refs([kw,K,'중지: 키워드 노출 제한'])},{shared:[A]}).rows[0].status,'inactive');
  assert.equal(verified({shared:refs([kw,K,'노출가능'],[kw,KM,'노출가능'])},{shared:[A]}).rows[0].status,'ambiguous');
});

test('광고그룹·소재 자료가 있는 경우 다른 그룹·비활성·유효하지 않은 선택은 보류한다',()=>{
  const one=keyword([kw,G,K]);
  const scope={shared:R.mergeRaw([one,ads([A,G,'ON'],[B,G,'OFF'],[C,M,'ON'])])};
  assert.deepEqual(verified(scope,{shared:[A]},items,['pc']).rows[0].ids,[A]);
  for(const b of [B,C])assert.equal(verified(scope,{shared:[A,b]},items,['pc']).rows[0].status,'conflict');
  const multi=keyword([kw,G,K],['다른키워드',M,KM]);
  assert.deepEqual(verified({shared:multi},{shared:[A]},[...items,{kw:'다른키워드'}],['pc']).rows.map(r=>r.status),['scope','scope']);
  assert.throws(()=>verified({pc:one,mo:keyword([kw,M,KM])},{shared:[A]}),/서로 다른 광고그룹/);
  assert.deepEqual(verified({pc:one,mo:keyword([kw,M,KM])},{pc:[A],mo:[B]}).rows.map(r=>r.ids),[[A],[B]]);
});

const run=(track)=>(route,body)=>track.handle({method:body?'POST':'GET'},{},new URL('/api/pl/track'+route,'http://localhost'),async()=>body,(_,status,json)=>({status,json:structuredClone(json)}));
test('서버는 직접 입력을 다시 대조해 기기별로 기록하고 편집·재기동 후에도 보존한다', async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'rank-manual-creative-'));
  const calls=[];
  const options={root,hasAd:()=>false,limiter:()=>({pauseUntil:0,mode:'ready'}),rankOnce:async(_kw,_urls,dev,_stop,opts)=>{
    calls.push([dev,opts?.creativeIds]);
    return {rank:dev==='pc'?2:3,total:5,coverage:'found',adId:dev==='pc'?A:B};
  }};
  const t=createTracker(options), call=run(t);
  const body={name:'직접 소재 ID 검증',urls:[],items,devices,matchMode:'creative',notify:false,start:true};
  const manual={shared:[C,A],mo:[B]}, rawScopes={shared:active};
  const payload={...body,creativeRawScopes:rawScopes,creativeManual:manual,creativeSignature:verified(rawScopes,manual).signature};
  try{
    assert.equal((await call('/save',{...payload,creativeManual:{shared:[C],mo:[B]}})).status,400);
    assert.equal((await call('/save',{...payload,creativeManual:{shared:[A,B,C,id('nad',4),id('nad',5),id('nad',6)]}})).status,400);
    assert.equal((await call('/save',{...body,creativeManual:manual})).status,400);
    const saved=await call('/save',payload);assert.equal(saved.status,200);
    const tid=saved.json.id, route='?view=poll&id='+tid, poll=async(c=call)=>(await c(route)).json.selected;
    await t._tick(); const prev=await poll();
    assert.deepEqual(new Map(calls),new Map([['pc',[A,C]],['mo',[B]]]));
    assert.deepEqual(new Map(prev.rows.map(r=>[r.dev,[r.r,r.creativeId]])),new Map([['pc',[2,A]],['mo',[3,B]]]));
    assert.deepEqual(prev.items[0].creativeByDevice.pc,{gid:'',kid:K,ids:[A,C],manual:true});
    assert.deepEqual(prev.creativeManual,{shared:[A,C],mo:[B]});
    const d=path.join(root,'track',tid), log=path.join(d,fs.readdirSync(d).find(n=>n.endsWith('.jsonl'))), priorLog=fs.readFileSync(log,'utf8');
    const edit={...body,id:tid,baseCreative:prev.creativeRevision,start:false};
    assert.equal((await call('/save',{...edit,creativeManual:{shared:[B]}})).status,400);
    assert.equal((await call('/save',{...edit,creativeManual:{shared:[C,A],mo:[B]}})).status,200);
    assert.equal(fs.readFileSync(log,'utf8'),priorLog);
    await call('/stop',{id:tid});
    const restored=await poll(run(createTracker(options)));
    assert.deepEqual(restored.creativeManual,prev.creativeManual);
    assert.deepEqual(restored.items[0].creativeByDevice,prev.items[0].creativeByDevice);
    const nextManual={shared:[C],mo:[B]};
    const changed=await call('/save',{...edit,creativeRawScopes:rawScopes,creativeManual:nextManual,creativeSignature:verified(rawScopes,nextManual).signature});
    assert.equal(changed.status,200);
    const newer=await poll(), now=new Map(newer.rows.map(row=>[row.dev,row.r]));
    assert.deepEqual(now,new Map([['pc',null],['mo',3]]));
    assert.notEqual(newer.creativeRevision,prev.creativeRevision);
    assert.equal(fs.readFileSync(log,'utf8'),priorLog);
    assert.equal((await call('/save',{...edit,baseCreative:newer.creativeRevision,matchMode:'url',urls:['https://example.invalid']})).status,200);
    assert.equal((await poll()).creativeManual,undefined);
    assert.equal(fs.readFileSync(log,'utf8'),priorLog);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
