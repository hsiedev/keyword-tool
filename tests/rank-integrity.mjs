import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTracker } from '../powerlink-track.mjs';
import { bidReport, ymd } from '../track-report.mjs';
import Creative from '../public/pl-creative-rules.js';

const key = '보험검증', d0 = new Date(2026, 11, 8, 9).getTime();
const url = 'https://example.test';
const idFor = (p, n) => `${p}-a001-01-${String(n).padStart(15, '0')}`;
const [A, B, C] = [11, 12, 13].map(n => idFor('nad', n));
const call = t => async (route, body) => {
  let result;
  const res = {writeHead(status) {result = {status};}, end(data) {result.data = data;}};
  await t.handle({method:body ? 'POST' : 'GET'}, res, new URL('/api/pl/track'+route,'http://localhost'), async()=>body,
    (_,status,data)=>{result = {status, data:structuredClone(data)};});
  return result;
};
async function fixture(fn, opts={}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-rank-integrity-'));
  const realNow = Date.now, tracks = [], exitHandlers = new Set(getEventListeners(process,'exit'));
  let now = d0;
  Date.now = () => now;
  const boot = () => {
    const tr = createTracker({root, hasAd:()=>false, rankOnce:async()=>({rank:4,total:6,coverage:'found'}), ...opts});
    tracks.push(tr);
    return tr;
  };
  try { await fn({root, boot, advance: (n=1000)=>{now+=n;}}); }
  finally {
    for (const tr of tracks) for (const id of [...tr._T.keys()]) await call(tr)('/delete',{id});
    for (const f of getEventListeners(process,'exit')) if (!exitHandlers.has(f)) process.removeListener('exit', f);
    Date.now = realNow;
    fs.rmSync(root,{recursive:true,force:true});
  }
}
const logAt = (root,id,ms=d0) => path.join(root,'track',id,'p-'+ymd(ms,'')+'.jsonl');
const cfg = {name:'검증 추적', urls:[url], devices:['pc'], items:[{kw:key,targetPc:3,bid0:800}], notify:false, interval:1};
const must = async (req, route, body) => {
  const r = await req(route,body); assert.equal(r.status,200,JSON.stringify(r.data)); return r.data;
};
const load = (req,id) => must(req,'?view=poll&id='+id).then(x=>x.selected);
const points = (req,id,dev='pc') => must(req,'/points?id='+id+'&key='+encodeURIComponent(key)+'&dev='+dev);
const cash = (req, id, bid, dev='pc') => must(req,'/bid',{id,key,dev,bid,focus:false});
const found = (rank,adId) => ({rank,total:7,coverage:'found',adId});

test('소재 변경 후 해당 기기의 그래프·입찰 순위를 분리하고 재시작해도 원본 기록은 남긴다', async () => {
  await fixture(async({root,boot,advance})=>{
    const tr=boot(), req=call(tr), items=[{kw:key,bid0:800}], devices=['pc','mo'];
    const raw={shared:Creative.parseRaw([['키워드','키워드 ID'],[key,idFor('nkw',2)]])};
    const settings=(ad,extra={})=>{
      const manual={pc:[ad],mo:[B]};
      return {...cfg,urls:[],matchMode:'creative',items,devices,creativeRawScopes:raw,creativeManual:manual,
        creativeSignature:Creative.resolveDevices(items,raw,devices,{},manual).signature,...extra};
    };
    const {id}=await must(req,'/save',settings(A,{start:true}));
    await tr._tick();
    advance(); await cash(req,id,'1,200원','both');
    await must(req,'/stop',{id});
    const file=logAt(root,id), oldLog=fs.readFileSync(file,'utf8');
    const originalBids=fs.readFileSync(path.join(root,'track',id,'bids.json'),'utf8');
    advance();
    await must(req,'/save',settings(C,{id}));
    const before=(await load(req,id)).rows;
    assert.deepEqual(before.map(r=>[r.dev,r.r,r.sp.length]),[['pc',null,0],['mo',3,1]]);
    assert.equal(fs.readFileSync(file,'utf8'),oldLog);
    assert.equal(fs.readFileSync(path.join(root,'track',id,'bids.json'),'utf8'),originalBids);
    const resumed=boot(), loaded=call(resumed), after=(await load(loaded,id)).rows;
    assert.deepEqual(after.map(r=>[r.dev,r.r,r.sp.length]),[['pc',null,0],['mo',3,1]]);
    assert.deepEqual((await points(loaded,id)).pts,[]);
    assert.equal((await points(loaded,id)).previousCount,1);
    advance(); await cash(loaded,id,1350);
    advance(); await must(loaded,'/start',{id}); await resumed._tick(); await must(loaded,'/stop',{id});
    assert.deepEqual((await points(loaded,id)).pts,[[Date.now(),7]]);
    const journal=fs.readFileSync(file,'utf8'); assert.ok(journal.startsWith(oldLog));
    const rows=bidReport(resumed._T.get(id),journal.trim().split('\n').map(JSON.parse),{from:d0,to:Date.now(),device:'pc'}).rows;
    assert.deepEqual(rows.map(r=>[r.bid1,r.r0,r.r1]),[[1200,2,undefined],[1350,undefined,7]]);
    const rawText=await must(loaded,`/xlsx?id=${id}&format=txt`);
    assert.ok(rawText.includes(A)); assert.ok(rawText.includes(C));
  },{rankOnce:async (_k,_u,dev,_stop,{creativeIds})=>dev==='mo'?found(3,B):creativeIds[0]===A?found(2,A):found(7,C)});
});

test('뺐다가 파일이나 직접 입력으로 다시 추가한 키워드는 예전 순위를 현재값으로 되살리지 않는다', async () => {
  await fixture(async({boot,advance})=>{
    const tr=boot(), req=call(tr);
    const {id}=await must(req,'/save',{...cfg,start:true}); await tr._tick();
    await must(req,'/stop',{id}); advance();
    await must(req,'/save',{...cfg,id,items:['남는키워드']});
    await must(req,'/add-keywords',{id,keywords:key});
    const getRow = async r => (await load(r,id)).rows.find(x=>x.key===key);
    assert.deepEqual([(await getRow(req)).at,(await getRow(req)).sp.length],[null,0]);
    assert.deepEqual((await points(call(boot()),id)).pts,[]);
  });
});

test('양식에서 목표만 바꾸면 기존 관측은 보존하고 이전 목표 때문에 이탈 알림을 만들지 않는다', async () => {
  await fixture(async({boot,advance})=>{
    const tr=boot(), req=call(tr);
    const {id}=await must(req,'/save',{...cfg,items:[{kw:key,targetPc:5}],start:true});
    await tr._tick(); assert.equal((await load(req,id)).rows[0].r,4);
    advance(); await must(req,'/save',{...cfg,id,items:[{kw:key,targetPc:2}]});
    assert.equal((await load(req,id)).rows[0].r,4);
    await tr._tick(); advance(60001); await tr._tick();
    assert.equal(tr._T.get(id).events.some(e=>e.type==='lost'),false);
  });
});

test('입찰 리포트는 선택 종료일 밖 관측과 입찰 기록 전에 시작한 조회를 변경 후 순위로 쓰지 않는다', () => {
  const bidAt=d0+100, end=new Date(2026,11,8,23,59,59,999).getTime();
  const t={devices:['pc'],items:[{kw:key,key,bid0:700}],bids:[{at:bidAt,key,dev:'pc',bid:900}]};
  const data=[[d0,key,'pc',4,6],[bidAt+30,key,'pc',2,6,{checkStartedAt:bidAt-15}],[end+500,key,'pc',1,6]];
  const row=(to)=>bidReport(t,data,{from:d0,to,device:'pc'}).rows[0];
  assert.equal(row(end).r0,4); assert.equal(row(end).r1,undefined);
  assert.equal(row(end+1000).r1,1);
});

test('묶음 요청 실패 후 단일 응답의 누락·순서 변경을 실제 순위 번호로 대조한다', async () => {
  let enabled=false, calls=0;
  await fixture(async({boot})=>{
    const tr=boot(), req=call(tr);
    const {id}=await must(req,'/save',{...cfg,items:[{kw:key},'다른키워드']});
    tr._T.get(id).pos={at:d0,data:{[key]:{pc:[600,123,900]}}}; // 예전 코드가 순서만 믿고 저장한 캐시
    assert.equal((await load(req,id)).rows[0].pos,null);
    assert.equal((await must(req,'/bulk',{id,rows:[{key,dev:'pc'}],bid:{mode:'rank',rank:2,focus:false}})).bids,0);
    enabled=true;
    await must(req,'/posbids',{id});
    assert.ok(calls>=3);
    const arr=(await load(req,id)).rows.find(r=>r.key===key).pos;
    assert.deepEqual(arr.slice(0,4),[900,null,600,null]);
    const b=await must(req,'/bulk',{id,rows:[{key,dev:'pc'}],bid:{mode:'rank',rank:2,focus:false}});
    assert.equal(b.bids,0);
  },{hasAd:()=>enabled,adRequest:async(_m,_p,{body})=>{
    calls++; if(new Set(body.items.map(i=>i.key)).size>1)throw Error('묶음 오류');
    return {estimate:[{position:3,bid:600},{position:1,bid:900},{bid:320}]};
  }});
});

test('잘못 입력한 입찰가를 0원이나 양수로 바꾸지 않고 명시적 0은 유지한다', async () => {
  await fixture(async({boot})=>{
    const req=call(boot()), {id}=await must(req,'/save',cfg);
    for(const bid of ['미입력','-500','12,00',' ']){
      assert.equal((await req('/bid',{id,key,dev:'pc',bid})).status,400);
      assert.equal((await req('/bulk',{id,rows:[{key,dev:'pc'}],bid:{mode:'fixed',value:bid}})).status,400);
    }
    await cash(req,id,'0'); await cash(req,id,'₩ 1,230');
    assert.deepEqual((await load(req,id)).bids.map(b=>b.bid),[0,1230]);
  });
});

test('설정 저장 실패를 성공으로 알리지 않으며 저장된 설정을 덮어쓰지 않는다', async () => {
  await fixture(async({root,boot})=>{
    const tr=boot(), req=call(tr), {id}=await must(req,'/save',cfg);
    const file=path.join(root,'track',id,'tracker.json'), old=fs.readFileSync(file,'utf8'), rename=fs.renameSync;
    let failed;
    fs.renameSync=(a,b)=>{ if(b===file) throw Error('isolated write failure'); return rename(a,b); };
    try { failed=await req('/save',{...cfg,id,name:'다른 이름',urls:[url+'/changed']}); }
    finally { fs.renameSync=rename; }
    assert.ok(failed.status>=400); assert.match(failed.data.error,/저장/);
    assert.equal(fs.readFileSync(file,'utf8'),old);
    assert.equal((await load(req,id)).name,cfg.name);
    assert.equal((await load(call(boot()),id)).name,cfg.name);
  });
});

test('순위 파일에 쓰지 못한 관측은 새 순위·횟수·그래프로 올리지 않는다', async () => {
  let r=4;
  await fixture(async({root,boot,advance})=>{
    const tr=boot(), req=call(tr), {id}=await must(req,'/save',{...cfg,start:true});
    await tr._tick(); const file=logAt(root,id), before=fs.readFileSync(file,'utf8'), append=fs.appendFileSync;
    advance(60001); r=2;
    fs.appendFileSync=(f,...args)=>{ if(f===file)throw Error('isolated journal failure'); return append(f,...args); };
    try{ await tr._tick(); }finally{ fs.appendFileSync=append; }
    const t=await load(req,id), row=t.rows[0];
    assert.deepEqual([row.r,row.n,row.sp.length,t.checks],[4,1,1,1]);
    assert.match(row.failure?.reason||'',/기록 저장 실패/);
    assert.equal(fs.readFileSync(file,'utf8'),before);
  },{rankOnce:async()=>found(r)});
});

test('이력의 잘못된 줄은 원본은 보존하되 읽기·내보내기에서 정상 관측만 처리한다', async () => {
  await fixture(async({root,boot})=>{
    const req=call(boot()), {id}=await must(req,'/save',cfg);
    const good=[d0,key,'pc',4,6], file=logAt(root,id);
    const old=['{','null','{}',JSON.stringify([d0,key,'pc']),JSON.stringify([d0,key,'pc',null,0]),JSON.stringify(good),''].join('\n');
    fs.writeFileSync(file,old);
    assert.deepEqual((await points(req,id)).pts,[[d0,4]]);
    const text=await must(req,`/xlsx?id=${id}&format=txt`);assert.match(text,/4위\t4\t6/);
    assert.equal(fs.readFileSync(file,'utf8'),old);
  });
});


test('입찰 파일 교체에 실패한 단일·일괄 기록은 메모리에 남거나 다시 시도할 때 중복되지 않는다', async () => {
  await fixture(async({root,boot,advance})=>{
    const tr=boot(), req=call(tr), {id}=await must(req,'/save',cfg);
    await cash(req,id,900);
    const file=path.join(root,'track',id,'bids.json'), prev=fs.readFileSync(file,'utf8'), rename=fs.renameSync;
    advance();
    fs.renameSync=(a,b)=>{ if(b===file) throw Error('isolated bid write failure'); return rename(a,b); };
    try {
      assert.equal((await req('/bid',{id,key,dev:'pc',bid:'960'})).status,500);
      assert.equal((await req('/bulk',{id,rows:[{key,dev:'pc'}],target:{pc:1},bid:{mode:'fixed',value:'1100'}})).status,500);
    } finally { fs.renameSync=rename; }
    assert.equal(fs.readFileSync(file,'utf8'),prev);
    assert.equal((await load(req,id)).rows[0].target,3);
    await cash(req,id,960);
    assert.deepEqual((await load(call(boot()),id)).bids.map(b=>b.bid),[900,960]);
  });
});

test('집중 조회 중에는 서버 재시작 판단용 상태가 진행 중이고 결과가 끝나면 해제된다', async () => {
  let hold=false, release, enter;
  const began=new Promise(r=>{enter=r;}), finish=new Promise(r=>{release=r;});
  await fixture(async({boot,advance})=>{
    const tr=boot(), req=call(tr), {id}=await must(req,'/save',{...cfg,start:true});
    await tr._tick(); assert.equal(tr.isWorking(),false);
    advance(); hold=true;
    await must(req,'/bid',{id,key,dev:'pc',bid:1100,focus:true});
    const work=tr._tick();
    try {
      await began;
      assert.equal(tr._T.get(id).inRound,false);
      assert.equal(tr.isWorking(),true);
    } finally { release(); await work; }
    assert.equal(tr.isWorking(),false);
  },{rankOnce:async()=>{if(hold){enter();await finish;}return found(4);}});
});
