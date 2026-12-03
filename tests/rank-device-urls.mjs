// Isolated fixtures; no external searches or user data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cleanTracker, createTracker } from '../powerlink-track.mjs';
import { findMine } from '../powerlink-core.mjs';

const legacy = ['https://legacy.example.net/event'];
const pc = ['https://desktop.example.net/promo'];
const mo = ['https://mobile.example.org/promo'];
const nextMo = ['https://offers.example.com/event'];
const base = { name:'기기별 테스트', urls:legacy, items:[{kw:'순위확인', bid0:500, targetPc:2, targetMo:4}], devices:['pc','mo'], notify:false };

test('requires an effective URL only for selected devices', () => {
  assert.deepEqual(cleanTracker(base).deviceUrls, { pc:[], mo:[] });
  assert.throws(() => cleanTracker({ ...base, urls:'', deviceUrls:{ pc } }), /모바일 전용 URL이나 공통 URL/);
  assert.throws(() => cleanTracker({ ...base, urls:'', deviceUrls:{ mo } }), /PC 전용 URL이나 공통 URL/);
  assert.doesNotThrow(() => cleanTracker({ ...base, devices:['mo'], urls:'', deviceUrls:{ mo:mo[0] } }));
  const v = cleanTracker({ ...base, urls:'', deviceUrls:{ pc:'  '+pc[0]+'\n', mo } });
  assert.deepEqual(v.deviceUrls, { pc, mo });
  assert.deepEqual(cleanTracker(base, v).deviceUrls, { pc, mo });
  assert.deepEqual(cleanTracker({ ...base, deviceUrls:{ pc:'', mo:'' } }, v).deviceUrls, { pc:[], mo:[] });
});

test('regular and focus searches use device URLs without losing records', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-device-'));
  const calls = [];
  const ads = [legacy[0], pc[0], mo[0], nextMo[0]].map((display, i) => ({ rank:i+1, display }));
  let delay, release;
  const opts = { root, rankOnce: async (kw, urls, dev) => {
    calls.push([dev, ...urls]);
    if (delay && dev === 'mo') { const ready = delay; delay = null; await new Promise(resolve => { release=resolve; ready(); }); }
    const m = findMine(ads, urls);
    return { rank:m?.rank ?? null, total:ads.length, coverage:'found' };
  } };
  const track = createTracker(opts);
  const call = async (route, body, tracker = track) => {
    let result;
    await tracker.handle({ method:body?'POST':'GET' }, {}, new URL('/api/pl/track'+route, 'http://localhost'), async () => body, (_, code, data) => {
      assert.equal(code, 200, JSON.stringify(data)); result=structuredClone(data);
    });
    return result;
  };
  try {
    const { id } = await call('/save', base);
    const dir = path.join(root, 'track', id), file = path.join(dir, 'tracker.json');
    const oldDisk = JSON.parse(fs.readFileSync(file)); delete oldDisk.deviceUrls;
    fs.writeFileSync(file, JSON.stringify(oldDisk));
    const live = createTracker(opts);
    const api = (route,body) => call(route,body,live);
    const poll = async () => (await api('?view=poll&id='+id)).selected;
    assert.deepEqual((await poll()).deviceUrls, {pc:[],mo:[]});
    await api('/start', { id }); await live._tick();
    assert.deepEqual(calls.splice(0), [['pc',...legacy], ['mo',...legacy]]);
    const cfg = { ...base, id, urls:'', deviceUrls:{ pc, mo } };
    await api('/save', cfg); await live._tick();
    assert.deepEqual(calls.splice(0), [['pc',...pc], ['mo',...mo]]);
    assert.deepEqual((await poll()).rows.map(r => r.r), [2,3]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)).deviceUrls, { pc, mo });
    assert.deepEqual((await api('?lite=1&urls=1')).urlSets.map(s => s.urls), [pc,mo]);
    await api('/bid', { id, key:'순위확인', dev:'mo', bid:700, focus:true });
    const ready = new Promise(resolve => { delay=resolve; });
    const pending = live._tick(); await ready;
    try {
      assert.deepEqual(calls.splice(0), [['mo',...mo]]);
      const fp = path.join(dir,fs.readdirSync(dir).find(n=>n.startsWith('p-'))), before = fs.readFileSync(fp,'utf8');
      await api('/save', { ...cfg, urls:legacy, deviceUrls:{ pc, mo:nextMo } });
      assert.deepEqual((await poll()).rows.map(r=>r.r),[2,null]);
      release(); await pending;
      assert.deepEqual(calls.splice(0), [['pc',...pc], ['mo',...nextMo]]);
      const rows = (await poll()).rows;
      assert.deepEqual(rows.map(r=>r.r),[2,4]);
      assert.deepEqual(rows.map(r=>r.bid0),[500,500]);
      assert.equal((await poll()).bids[0].bid,700);
      const after = fs.readFileSync(fp,'utf8');
      assert.ok(after.startsWith(before));
      assert.deepEqual(after.slice(before.length).trim().split('\n').map(l=>JSON.parse(l).slice(2,4)),[['pc',2],['mo',4]]);
      await api('/stop',{id});
      const restarted = createTracker(opts);
      assert.deepEqual((await call('?view=poll&id='+id, undefined, restarted)).selected.deviceUrls,{pc,mo:nextMo});
    } finally { release?.(); await pending; }
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
