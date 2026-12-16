// node --test tests/rank-device-scope.mjs (isolated data, injected ranks)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createTracker } from '../powerlink-track.mjs';

const makeCall = tracker => async (sub, body, status = 200) => {
  let value;
  await tracker.handle({ method: body ? 'POST' : 'GET' }, {}, new URL('/api/pl/track' + sub, 'http://localhost'), async () => body, (_, code, data) => {
    assert.equal(code, status, JSON.stringify(data)); value = structuredClone(data);
  });
  return value;
};
const base = { name:'기기 분리', urls:['https://rank.example.test'], devices:['pc','mo'], notify:false };
const row = (key,dev) => ({ key, dev });
const states = t => t.rows.map(({key,dev,on}) => [key,dev,on]);

test('legacy switch, in-flight cancellation, resume, focus, reload and history are device-scoped', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-device-scope-'));
  const calls = [];
  let gate, release;
  const options = { root, rankOnce: async (kw, urls, dev, stop) => {
    calls.push([kw,dev]);
    if (gate) { const ready = gate; gate = null; await new Promise(resolve => { release=resolve; ready(stop); }); if (stop()) throw new Error('STOP'); }
    return {rank: dev === 'pc' ? 2 : 4, total: 8, coverage:'found'};
  } };
  const clock = Date.now; let now = clock(), live, id, pending;
  Date.now = () => now;
  try {
    const config = { ...base, items:[{kw:'키워드',targetPc:3,targetMo:5,bid0:310},{kw:'종전꺼짐',on:false}] };
    ({id} = await makeCall(createTracker(options))('/save', config));
    const dir = path.join(root,'track',id), disk = path.join(dir,'tracker.json');
    const old = JSON.parse(fs.readFileSync(disk)); delete old.deviceFocus;
    old.focus = { 키워드:{until:now+120000,next:0,dev:'mo'} };
    fs.writeFileSync(disk,JSON.stringify(old));
    live = createTracker(options); const call = makeCall(live), poll = async () => (await call('?view=poll&id='+id)).selected;
    const change = (on, dev, key='키워드') => call('/bulk',{id,rows:[row(key,dev)],on});
    const round = async () => { await call('/now',{id}); await live._tick(); return calls.splice(0); };
    assert.deepEqual(states(await poll()), [['키워드','pc',true],['키워드','mo',true],['종전꺼짐','pc',false],['종전꺼짐','mo',false]]);
    await call('/start',{id});
    assert.deepEqual((await poll()).rows.map(r=>r.focus),[false,true,false,false]);
    await live._tick();
    assert.deepEqual(calls.splice(0), [['키워드','mo'],['키워드','pc'],['키워드','mo']]);
    const pts = path.join(dir,fs.readdirSync(dir).find(f=>f.endsWith('.jsonl'))), points0=fs.readFileSync(pts,'utf8');
    await call('/bid',{id,key:'키워드',dev:'pc',bid:360,focus:false});
    const bids = path.join(dir,'bids.json'), bids0 = fs.readFileSync(bids);
    const moState = structuredClone(live._T.get(id).last['키워드|mo']);
    const nextAt = (await poll()).nextAt;
    await change(false,'pc');
    assert.equal((await poll()).nextAt,nextAt);
    assert.equal((await call('?lite=1')).onKw,1);
    assert.deepEqual(live._T.get(id).last['키워드|mo'],moState);
    assert.equal((await poll()).rows[0].r,2);
    assert.equal((await poll()).rows[1].focus,true);
    assert.equal(fs.readFileSync(pts,'utf8'),points0);
    assert.deepEqual(fs.readFileSync(bids),bids0);
    now+=1000;
    assert.deepEqual(await round(),[['키워드','mo']]);
    assert.equal((await call('/bid',{id,key:'키워드',dev:'pc',bid:390})).focus,false);
    assert.equal((await poll()).rows[0].focus,false);
    await change(true,'pc'); await live._tick();
    assert.deepEqual(calls.splice(0), [['키워드','pc']], 'resuming PC does not reschedule MO');
    await call('/bid',{id,key:'키워드',dev:'pc',bid:450});
    assert.deepEqual((await poll()).rows.slice(0,2).map(r=>r.focus),[true,true]);
    await change(false,'mo');
    assert.deepEqual((await poll()).rows.slice(0,2).map(r=>r.focus),[true,false]);
    now+=301000;
    await change(true,'mo');
    // While PC is in flight, off/on invalidates the old response but does not abort the mobile round.
    const started = new Promise(resolve => { gate=resolve; });
    const before = fs.readFileSync(pts,'utf8');
    pending = live._tick(); const stop = await started;
    assert.deepEqual(calls, [['키워드','pc']]);
    assert.equal(stop(),false);
    await change(false,'pc'); await change(true,'pc');
    assert.equal(stop(),true);
    release(); await pending;
    assert.deepEqual(calls.splice(0), [['키워드','pc'],['키워드','pc'],['키워드','mo']], 'the cancelled focus did not cancel the normal PC/MO round');
    assert.deepEqual(fs.readFileSync(pts,'utf8').slice(before.length).trim().split('\n').map(s=>JSON.parse(s)[2]),['pc','mo']);
    await change(false,'pc');
    await change(true,'mo','종전꺼짐');
    await call('/save',{...config,id,items:['키워드','종전꺼짐']});
    assert.deepEqual((await poll()).rows.map(r=>r.on),[false,true,false,true]);
    assert.deepEqual((await poll()).rows.slice(0,2).map(r=>[r.target,r.bid0]),[[3,310],[5,310]]);
    const restarted = createTracker(options), again = makeCall(restarted);
    assert.deepEqual((await again('?view=poll&id='+id)).selected.rows.map(r=>r.on),[false,true,false,true]);
    await again('/stop',{id}); await again('/start',{id}); await restarted._tick();
    assert.deepEqual(calls.splice(0),[['키워드','mo'],['종전꺼짐','mo']]);
    await again('/stop',{id});
    assert.ok(fs.readFileSync(pts,'utf8').startsWith(points0));
    assert.deepEqual(JSON.parse(fs.readFileSync(bids))[0],JSON.parse(bids0)[0]);
  } finally {
    release?.(); await pending;
    if (live && id) await makeCall(live)('/stop',{id});
    Date.now=clock; fs.rmSync(root,{recursive:true,force:true});
  }
});

test('selection includes exact rows only for switch, target, bid and added focus requests', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'rank-row-bulk-'));
  const calls=[];
  const live = createTracker({root, rankOnce:async (kw,u,dev) => { calls.push([kw,dev]); return {rank:2,total:5}; }});
  const call = makeCall(live);
  try {
    const {id}=await call('/save',{...base,items:Array.from({length:6},(_,i)=>({kw:'행'+i,targetPc:3,targetMo:6}))});
    const pc=Array.from({length:6},(_,i)=>row('행'+i,'pc'));
    await call('/start',{id}); await live._tick(); calls.length=0;
    await call('/bulk',{id,keys:['행0'],on:false},409); // a stale dual-device page must not update both
    await call('/bulk',{id,rows:[pc[0],row('행9','mo')],on:false},409);
    await call('/bulk',{id,rows:[pc[0],row('행1','desktop')],on:false},409);
    const result=await call('/bulk',{id,rows:[...pc,pc[0]],target:{pc:2,mo:1},bid:{mode:'fixed',value:'450'}});
    assert.equal(result.target,6); assert.equal(result.bids,6); assert.equal(result.focus,'once');
    const selected = async () => (await call('?view=poll&id='+id)).selected;
    const t=await selected();
    assert.deepEqual(t.rows.map(r=>[r.target,r.on]),Array.from({length:6},()=>[[2,true],[6,true]]).flat());
    assert.ok(t.bids.every(b=>b.dev==='pc'&&b.bid===450));
    await live._tick(); assert.deepEqual(calls.splice(0),pc.map(r=>[r.key,r.dev]));
    await live._tick(); assert.equal(calls.length,0);
    await call('/bulk',{id,rows:[pc[0],row('행1','mo')],on:false});
    assert.deepEqual((await selected()).rows.slice(0,4).map(r=>r.on),[false,true,true,false]);
    await call('/bulk',{id,rows:[row('행0','pc'),row('행0','mo')],bid:{mode:'fixed',value:550,focus:false}});
    const placed=(await selected()).bids.filter(b=>b.bid===550);
    assert.equal(placed.length,2); assert.equal(placed[0].at,placed[1].at);
    await call('/bid-del',{id,key:'행0',at:placed[0].at},400);
    await call('/bid-del',{id,key:'행0',at:placed[0].at,dev:'pc'});
    assert.equal((await selected()).bids.filter(b=>b.bid===550)[0].dev,'mo');
    const {id:single}=await call('/save',{...base,devices:['mo'],items:['하나']});
    await call('/bulk',{id:single,keys:['하나'],on:false});
    await call('/target',{id:single,key:'하나',dev:'pc',value:2},400);
    assert.deepEqual(states((await call('?view=poll&id='+single)).selected),[['하나','mo',false]]);
    await call('/stop',{id});
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
