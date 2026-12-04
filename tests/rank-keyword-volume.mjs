// node --test tests/rank-keyword-volume.mjs (isolated directory, no network)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createTracker } from '../powerlink-track.mjs';

const call = tr => async (route, body) => {
  let result;
  await tr.handle({ method: body ? 'POST' : 'GET' }, {}, new URL('/api/pl/track'+route, 'http://localhost'), async () => body, (_, code, data) => {
    assert.equal(code, 200, JSON.stringify(data)); result = structuredClone(data);
  });
  return result;
};
const view = async (ask,id) => (await ask('?view=poll&id='+id)).selected;
test('large trackers, a long append to an old tracker, bulk updates and reload are not capped', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-no-keyword-cap-'));
  const visited = [], tracker = createTracker({root, rankOnce: async (kw, urls, dev) => {
    visited.push([kw,dev]); return {rank:2,total:6,coverage:'found'};
  }});
  const ask = call(tracker);
  let id;
  try {
    const initial = Array.from({length:137},(_,i)=>({kw:'직접입력'+i, bid0:200+i, targetPc:3, targetMo:4}));
    const conf = {name:'상한 해제 검증', urls:['https://example.test'], cap:10, devices:['pc','mo'], interval:5, notify:false, items:initial};
    ({id} = await ask('/save', conf));
    const a = await view(ask,id);
    assert.equal(a.items.length,137); assert.equal('cap' in a,false);
    await ask('/start',{id}); await tracker._tick(); await ask('/stop',{id});
    assert.equal(visited.length,274);
    assert.deepEqual(visited.at(-1),['직접입력136','mo']);
    await ask('/bid',{id,key:'직접입력136',dev:'pc',bid:520,focus:false});
    const dir = path.join(root,'track',id), file = path.join(dir,'tracker.json');
    const ranks = path.join(dir,fs.readdirSync(dir).find(f=>f.endsWith('.jsonl'))), points = fs.readFileSync(ranks);
    const bids = path.join(dir,'bids.json'), bidLog = fs.readFileSync(bids);
    const old = JSON.parse(fs.readFileSync(file)); old.cap = 10; // existing tracker was saved when the old limit still applied
    fs.writeFileSync(file, JSON.stringify(old));
    const use = call(createTracker({root}));
    const other = Array.from({length:505},(_,i)=>'추가검증키워드반복문구장문으로입력해도한번에저장이가능합니다'+i+'아주긴자료중끝까지추적확인');
    const text = [...other, '직접 입력136', other[0]].join('\n');
    assert.ok(text.length>20000);
    assert.deepEqual(await use('/add-keywords',{id,keywords:text}),{added:505,skipped:2,total:642,on:false});
    const b = await view(use,id);
    assert.deepEqual(b.items.slice(0,initial.length),a.items);
    assert.equal(b.rows.find(r=>r.key==='직접입력136'&&r.dev==='mo').r,2);
    assert.equal(b.items.at(-1).kw,other.at(-1));
    const selections = b.rows.filter(r=>r.dev==='pc').map(r=>({key:r.key,dev:r.dev}));
    assert.equal((await use('/bulk',{id,rows:selections,on:false})).on,642);
    await use('/save',{...conf,id,baseKeys:b.items.map(it=>it.key),items:b.items.map(it=>it.kw)});
    const c = await view(call(createTracker({root})),id);
    assert.equal(c.items.length,642); assert.equal(c.rows.filter(r=>r.dev==='pc'&&r.on).length,0);
    assert.equal(c.rows.filter(r=>r.dev==='mo'&&r.on).length,642);
    assert.equal(c.items[136].bid0,336); assert.equal(c.items[136].target.mo,4);
    assert.deepEqual(fs.readFileSync(ranks),points);
    assert.deepEqual(fs.readFileSync(bids),bidLog);
  } finally {
    if(id) await ask('/delete',{id});
    fs.rmSync(root,{recursive:true,force:true});
  }
});
