// node --test tests/rank-batch.mjs (no network)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createTracker } from '../powerlink-track.mjs';

test('batch actions are explicit, preserve files, survive restart, and validate before deleting', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-batch-'));
  let entered, release;
  const opts = { root, rankOnce: async () => {
    if (entered) { const ready = entered; entered = null; await new Promise(r => { release = r; ready(); }); }
    return { rank: 2, total: 6, coverage: 'found' };
  } };
  const tracker = createTracker(opts);
  const call = async (p, b, status = 200) => {
    let result;
    await tracker.handle({ method: b ? 'POST' : 'GET' }, {}, new URL('/api/pl/track' + p, 'http://localhost'), async () => b, (_, c, j) => {
      assert.equal(c, status, JSON.stringify(j)); result = j;
    });
    return result;
  };
  const create = name => call('/save', { name, urls: ['https://example.test'], interval: 5, devices:['pc'], items:[{kw:name, targetPc:2, bid0:345}], sched: { mode: 'for', minutes: 60 }, notify: false });
  const batch = (action, ids, status) => call('/batch', { action, ids }, status);
  const dir = id => path.join(root, 'track', id);
  const files = id => new Map(fs.readdirSync(dir(id)).filter(f => f !== 'tracker.json').map(f => [f,fs.readFileSync(path.join(dir(id),f))]));
  try {
    const [{ id: a }, { id: b }, { id: c }] = await Promise.all(['첫째', '둘째', '셋째'].map(create));
    await call('/start', { id: a });
    await tracker._tick();
    const key = tracker._T.get(a).items[0].key;
    await call('/bid', { id:a, key, dev:'pc', bid:400, note:'기록 보존' });
    const before = files(a);
    assert.equal(before.size,2);
    assert.deepEqual(await batch('start',[a,b,b]),{changed:[b],unchanged:[a],failed:[]});
    assert.equal(tracker._T.get(c).on,false);
    const t = tracker._T.get(b), endAt=t.endAt;
    assert.equal(endAt,t.startedAt+60*60000);
    assert.deepEqual((await batch('start',[b])).unchanged,[b]); assert.equal(t.endAt,endAt);
    assert.deepEqual(await batch('stop',[a,b,c]),{changed:[a,b],unchanged:[c],failed:[]});
    assert.equal(tracker._T.get(a).last[key+'|pc'].r,2);
    assert.equal(tracker._T.get(a).items[0].bid0,345);
    const restarted = createTracker(opts);
    assert.equal(restarted._T.get(a).on,false); assert.equal(restarted._T.get(b).on,false);
    assert.deepEqual(files(a),before);
    await batch('delete',[b,'tr00000000missing'],409);
    await batch('delete',[b,'../track'],400);
    await batch('delete',[],400);
    await batch('now',[b],400);
    assert.equal(fs.existsSync(dir(b)),true);
    await batch('start',[a,b]);
    const ready = new Promise(r => { entered = r; });
    const running = tracker._tick(); await ready;
    assert.deepEqual(await batch('delete',[a,b]),{changed:[a,b],unchanged:[],failed:[]});
    release(); await running;
    assert.equal(fs.existsSync(dir(a)),false); assert.equal(fs.existsSync(dir(b)),false); assert.equal(fs.existsSync(dir(c)),true);
    const poll = await call('?view=poll&id='+a);
    assert.equal(poll.selectedId,c); assert.equal(poll.trackers.length,1);
    assert.equal(createTracker(opts)._T.size,1);
  } finally { fs.rmSync(root, {recursive:true,force:true}); }
});
