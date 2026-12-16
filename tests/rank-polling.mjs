// node tests/rank-polling.mjs (fixture data only; no app server or network).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { createTracker } from '../powerlink-track.mjs';

const endpoint = '/api/pl/track';
const poll = (id, rev) => endpoint + '?' + new URLSearchParams({ view: 'poll', ...(id ? { id } : {}), ...(rev ? { rev } : {}) });

test('bounded poll, revision, legacy API, and server rank/alert behavior', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-polling-'));
  let pauseUntil = 0, rank = 2, nextCheck, release;
  const tracker = createTracker({ root, limiter: () => ({ pauseUntil }), rankOnce: async () => {
    if (nextCheck) {
      const ready = nextCheck; nextCheck = null;
      await new Promise((resolve) => { release = resolve; ready(); });
    }
    return { rank, total: 8, coverage: 'full' };
  } });
  const call = async (uri, body, wantStatus = 200) => {
    const req = { method: body ? 'POST' : 'GET' };
    const res = { writeHead: (status) => { res.status = status; }, end: (data) => { res.data = data; } };
    await tracker.handle(req, res, new URL(uri, 'http://localhost'), async () => body, (_, status, data) => {
      res.status = status; res.data = JSON.parse(JSON.stringify(data));
    });
    assert.equal(res.status, wantStatus, JSON.stringify(res.data));
    return res.data;
  };
  const save = (name) => call(endpoint + '/save', { name, urls: ['https://example.test'], devices: ['pc'], items: [{ kw: 'alpha', target: { pc: 3 }, bid0: 100 }] });
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    assert.equal((await call(poll())).selected, null);
    const { id: a } = await save('A'); now++;
    const { id: b } = await save('B'); now++;
    const initial = await call(poll(a));
    assert.equal(initial.selectedId, a);
    assert.deepEqual(initial.trackers.map((t) => t.id), [b, a]);
    assert.deepEqual(Object.keys(initial.trackers[0]), ['id', 'name', 'on', 'waiting', 'createdAt']);
    const full = await call(endpoint);
    assert.deepEqual(full.trackers.find((t) => t.id === a), initial.selected);
    assert.ok(full.trackers.every((t) => t.rows.length === 1 && 'sp' in t.rows[0] && 'urls' in t && 'bids' in t));
    const bTrack = tracker._T.get(b), bBids = bTrack.bids;
    Object.defineProperty(bTrack, 'bids', { configurable: true, get() { throw new Error('built the unselected detail'); } });
    assert.equal((await call(poll(a))).selected.id, a);
    Object.defineProperty(bTrack, 'bids', { configurable: true, writable: true, value: bBids });
    const aTrack = tracker._T.get(a), aBids = aTrack.bids;
    Object.defineProperty(aTrack, 'bids', { configurable: true, get() { throw new Error('rebuilt unchanged detail'); } });
    pauseUntil = now + 15000;
    const unchanged = await call(poll(a, initial.revision));
    assert.equal(unchanged.unchanged, true);
    assert.equal('selected' in unchanged, false);
    assert.equal(unchanged.pauseUntil, pauseUntil);
    Object.defineProperty(aTrack, 'bids', { configurable: true, writable: true, value: aBids });
    assert.ok(JSON.stringify(unchanged).length < JSON.stringify(full).length);
    assert.equal((await call(poll(b, initial.revision))).selected.id, b, 'revision is selection-scoped');
    assert.equal((await call(poll('missing'))).selected.id, b);
    await call(endpoint + '/start', { id: b }, 409);
    pauseUntil = 0;
    await call(endpoint + '/start', { id: b });
    const summaryUpdate = await call(poll(a, initial.revision));
    assert.equal(summaryUpdate.unchanged, true);
    assert.equal(summaryUpdate.trackers.find((t) => t.id === b).on, true);
    await call(endpoint + '/stop', { id: b });

    // Writes in the same millisecond still invalidate the selected detail.
    await call(endpoint + '/target', { id: a, key: 'ALPHA', dev: 'pc', value: 4 });
    let updated = await call(poll(a, initial.revision));
    assert.equal(updated.selected.rows[0].target, 4);
    await call(endpoint + '/target', { id: a, key: 'ALPHA', dev: 'pc', value: 3 });
    updated = await call(poll(a, updated.revision));
    assert.equal(updated.selected.rows[0].target, 3);
    await call(endpoint + '/start', { id: a });
    assert.equal(tracker.running(), 1);
    const lite = await call(endpoint + '?lite=1&urls=1&view=poll');
    assert.deepEqual(lite.names, ['A']);
    assert.equal(lite.onKw, 1);
    assert.equal(lite.urlSets.length, 2);
    assert.equal('trackers' in lite, false);
    const beforeRound = await call(poll(a));
    const ready = new Promise((resolve) => { nextCheck = resolve; });
    const running = tracker._tick();
    await ready;
    const duringRound = await call(poll(a, beforeRound.revision));
    assert.equal(duringRound.selected.inRound, true);
    assert.equal(duringRound.selected.cur, 'alpha');
    release(); await running;
    const afterRound = await call(poll(a, duringRound.revision));
    assert.equal(afterRound.selected.rows[0].r, 2);
    assert.equal(afterRound.selected.inRound, false);
    assert.equal(afterRound.selected.rows[0].sp.length, 1);
    assert.equal(afterRound.selected.nextAt, now + 5 * 60000);
    await call(endpoint + '/now', { id: a });
    assert.equal((await call(poll(a, afterRound.revision))).selected.nextAt, 0, 'manual nextAt changes without a save');
    const since = now;
    now++; rank = 5; await tracker._tick();
    assert.equal((await call(endpoint + '?lite=1&since=' + since)).events.length, 0);
    now++;
    await call(endpoint + '/now', { id: a }); await tracker._tick();
    const alerts = await call(endpoint + '?lite=1&since=' + since);
    assert.deepEqual(alerts.events.map((e) => e.type), ['lost']);
    assert.equal((await call(endpoint + '?since=' + since)).events[0].id, a);

    await call(endpoint + '/bid', { id: a, key: 'ALPHA', dev: 'pc', bid: 300 });
    const focused = await call(poll(a));
    assert.equal(focused.selected.rows[0].focus, true);
    assert.equal(focused.selected.bids[0].bid, 300);
    for (const query of [`/report?id=${a}&all=0`, '/report?id=all&all=1', `/xlsx?id=${a}&range=7d`]) {
      const exportBody = await call(endpoint + query);
      assert.equal(exportBody.subarray(0, 2).toString(), 'PK');
    }
    now += 20 * 60000;
    assert.equal((await call(poll(a, focused.revision))).selected.rows[0].focus, false, 'focus expiry invalidates without another check');
    await call(endpoint + '/delete', { id: a });
    assert.equal((await call(poll(a, focused.revision))).selected.id, b);
  } finally {
    release?.();
    Date.now = originalNow;
    for (const id of tracker._T.keys()) await call(endpoint + '/delete', { id });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('browser switches selection, ignores stale replies, suspends pane work and keeps alerts', async () => {
  const requests = [], intervals = new Map(), callbacks = new Map(), storage = new Map([['pltSel', 'a']]);
  let nextId = 0, react, paneHidden = false, renders = 0, finds = 0;
  const newNode = () => ({ dataset: {}, classList: { toggle() {} }, querySelector: () => null, querySelectorAll: () => [] });
  const root = { isConnected: true, contains: () => false, parentElement: null,
    set innerHTML(value) {
      this.html = value; renders++; this.nodes = new Map();
      for (const s of ['.plt-chips', '#pltHead', '#pltBulkW', 'table.plt', 'table.plt thead', 'table.plt tbody', '.plt-tbl', '#pltNew', '#pltChart']) this.nodes.set(s, newNode());
      this.nodes.get('table.plt tbody').rows = [];
      if (value.includes('id="pltFind"')) this.nodes.set('#pltFind', newNode());
      this.chips = Array.from(value.matchAll(/data-tid="([^"]+)"/g), ([, tid]) => ({ dataset: { tid } }));
    },
    querySelector(s) { return this.nodes?.get(s); },
    querySelectorAll(s) { return s === '[data-tid]' ? this.chips || [] : []; },
  };
  const document = { hidden: true, activeElement: null,
    addEventListener: (name, fn) => callbacks.set(name, fn),
    querySelector: (s) => s === '#rankTrackView' ? { classList: { contains: () => paneHidden } } : null,
  };
  const window = {};
  const context = { window, document, URLSearchParams, AbortController, addEventListener() {},
    Date: class extends Date { static now() { return 1_800_000_000_000; } },
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    MutationObserver: class { constructor(fn) { react = fn; } observe() {} },
    clearInterval: (id) => intervals.delete(id),
    setInterval: (fn, ms) => { intervals.set(++nextId, { ms, fn }); return nextId; },
    setTimeout() {},
    // Deliberately allow late results even after AbortController cancellation.
    fetch: (url, options) => new Promise((resolve) => requests.push({ url: new URL(url, 'http://localhost'), signal: options.signal,
      send: (data) => resolve({ ok: true, json: async () => data }) })),
  };
  vm.runInNewContext(fs.readFileSync(new URL('../public/pl-track.js', import.meta.url), 'utf8'), context);
  const tick = (ms) => [...intervals.values()].find((t) => t.ms === ms)?.fn();
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const summary = (id) => ({ id, name: id.toUpperCase(), on: false, waiting: false, createdAt: 1 });
  const list = [summary('a'), summary('b')];
  const payload = (id, unchanged = false) => ({ trackers: list, selectedId: id, revision: id + '-rev', unchanged,
    ...(unchanged ? {} : { selected: { ...summary(id), rows: [], items: [], devices: ['pc'], bids: [], interval: 5 } }) });
  const request = (id) => {
    const r = requests.at(-1);
    assert.equal(r.url.searchParams.get('view'), 'poll');
    assert.equal(r.url.searchParams.get('id'), id);
    return r;
  };
  window.__PLT.mount(root, () => { finds++; });
  assert.equal(requests.length, 0);
  assert.deepEqual([...intervals.values()].map((t) => t.ms), [15000]);
  document.hidden = false; callbacks.get('visibilitychange')();
  request('a').send(payload('a')); await settle();
  tick(5000);
  const stale = request('a');
  assert.equal(stale.url.searchParams.get('rev'), 'a-rev');
  root.chips.find((c) => c.dataset.tid === 'b').onclick();
  assert.equal(stale.signal.aborted, true);
  assert.doesNotMatch(root.html, /data-cid="a"/);
  const bRequest = request('b');
  assert.equal(bRequest.url.searchParams.has('rev'), false);
  bRequest.send(payload('b')); await settle();
  assert.match(root.html, /data-cid="b"/);
  root.querySelector('#pltFind').onclick();
  assert.equal(finds, 1, 'the current tracker connects its find button to the shared finder');
  stale.send(payload('a')); await settle();
  assert.equal(storage.get('pltSel'), 'b');
  assert.match(root.html, /data-cid="b"/);
  tick(5000);
  const paneRequest = request('b');
  paneHidden = true; react();
  assert.equal(paneRequest.signal.aborted, true);
  assert.deepEqual([...intervals.values()].map((t) => t.ms), [15000]);
  const alerts = tick(15000);
  assert.equal(requests.at(-1).url.searchParams.get('lite'), '1');
  requests.at(-1).send({ events: [] }); await alerts;
  paneHidden = false; react();
  assert.equal(request('b').url.searchParams.get('rev'), 'b-rev');
  document.hidden = true; callbacks.get('visibilitychange')();
  assert.equal(request('b').signal.aborted, true);
  document.hidden = false; callbacks.get('visibilitychange')();
  const priorRenders = renders;
  request('b').send(payload('b', true)); await settle();
  assert.equal(renders, priorRenders, 'unchanged detail does not replace the rendered card');
  root.isConnected = false; react();
  assert.deepEqual([...intervals.values()].map((t) => t.ms), [15000]);
});
