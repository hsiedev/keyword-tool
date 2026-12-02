// node --test tests/rank-add.mjs (in-process fake ranks; no network)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createTracker } from '../powerlink-track.mjs';

const api = '/api/pl/track';
test('append only: next round, dedup, cap, stale form, restarts and existing records', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-add-'));
  let q = [], block, release;
  const tracker = createTracker({ root, rankOnce: async (kw, urls, dev) => {
    q.push([kw, urls, dev]);
    if (block) { const ready = block; block = null; await new Promise(resolve => { release = resolve; ready(); }); }
    return { rank: 2, total: 8, coverage: 'full' };
  } });
  const call = async (route, body, status = 200) => {
    let result;
    await tracker.handle({ method: body ? 'POST' : 'GET' }, {}, new URL(api + route, 'http://localhost'), async () => body, (_, code, data) => {
      assert.equal(code, status, JSON.stringify(data)); result = structuredClone(data);
    });
    return result;
  };
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  let id;
  try {
    const config = { name: '기존 추적', urls: ['https://example.test'], cap: 10, interval: 5, devices: ['pc', 'mo'], sched: { mode: 'for', minutes: 120 }, notify: false,
      items: [{ kw:'Alpha', targetPc: 3, targetMo: 2, bid0: 100 }, { kw:'정지키워드', on:false }] };
    ({ id } = await call('/save', config));
    const add = (keywords, status) => call('/add-keywords', { id, keywords }, status);
    const poll = (rev = '') => call(`?view=poll&id=${id}&rev=${rev}`);
    assert.deepEqual(await add('  정지키워드 ,ALPHA\r\nalpha '), { added:0, skipped:3, total:2, on:false });
    assert.match((await add(' ,\n\r', 400)).error, /추가할 키워드/);
    assert.match((await add('x'.repeat(61), 400)).error, /60자/);
    assert.match((await add('x'.repeat(20001), 400)).error, /20,000자/);
    assert.match((await call('/add-keywords', { id:'missing', keywords:'키워드' }, 404)).error, /없는 추적/);
    await call('/start', { id });
    await tracker._tick();
    await call('/bid', { id, key:'ALPHA', dev:'pc', bid:250, focus:false });
    const dir = path.join(root, 'track', id), files = fs.readdirSync(dir).filter(f => /^p-|^bids\.json$/.test(f));
    assert.equal(files.length, 2);
    const dataBefore = files.map(f => fs.readFileSync(path.join(dir, f)));
    now += 300000;
    q = [];
    const ready = new Promise(resolve => { block = resolve; });
    const running = tracker._tick();
    await ready;
    const before = await poll();
    const source = tracker._T.get(id), oldItem = source.items[0], count = source.rounds;
    try {
      assert.equal(before.selected.inRound, true);
      assert.match((await add(Array.from({length:9}, (_, i) => `새키워드${i}`).join('\n'), 400)).error, /최대 8개/);
      assert.equal((await poll(before.revision)).unchanged, true, 'cap rejects the entire batch');
      assert.deepEqual(await add('a l p h a\n새 키워드, 두번째\n새키워드'), {added:2, skipped:2, total:4, on:true});
      const after = await poll(before.revision);
      assert.equal(after.unchanged, false);
      for (const k of ['name','urls','interval','devices','cap','sched','notify','on','inRound','nextAt','startedAt','endAt','cur','checks','rounds','bids']) assert.deepEqual(after.selected[k], before.selected[k], k);
      assert.deepEqual(after.selected.rows.slice(0,4), before.selected.rows);
      assert.ok(after.selected.rows.slice(4).every(r => r.on && r.target === null && r.bid0 === null && r.at === null && r.n === 0));
      assert.equal(source.items[0], oldItem);
      for (const [i,f] of files.entries()) assert.ok(fs.readFileSync(path.join(dir,f)).equals(dataBefore[i]), f);
      const saved = JSON.parse(fs.readFileSync(path.join(dir, 'tracker.json'), 'utf8'));
      assert.deepEqual(saved.items.map(i => i.kw), ['Alpha','정지키워드','새키워드','두번째']);
      assert.match((await call('/save', { ...config, id, baseKeys:['ALPHA','정지키워드'] }, 400)).error, /설정을 연 뒤 키워드가 추가/);
    } finally { release(); await running; }
    assert.deepEqual(q.map(([kw,,dev]) => [kw,dev]), [['Alpha','pc'], ['Alpha','mo']], 'in-flight round does not include the append');
    assert.equal(source.rounds, count+1);
    now += 300000; q = []; await tracker._tick();
    assert.deepEqual(q.map(([kw,,dev]) => [kw,dev]), [['Alpha','pc'], ['Alpha','mo'], ['새키워드','pc'], ['새키워드','mo'], ['두번째','pc'], ['두번째','mo']]);
    await call('/stop', { id });
    assert.deepEqual(await add('중지후추가'), { added:1, skipped:0, total:5, on:false });
    const reloaded = createTracker({ root });
    const copy = reloaded._T.get(id);
    assert.equal(copy.on, false);
    assert.deepEqual(copy.items, source.items);
    assert.deepEqual(copy.bids, source.bids);
    assert.deepEqual(copy.last, source.last);
    assert.equal(copy.last['중지후추가|pc'], undefined);
  } finally {
    if (id) await call('/delete', { id });
    Date.now = originalNow;
    fs.rmSync(root, { recursive:true, force:true });
  }
});
