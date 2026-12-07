// Run just this suite: node --test tests/search-protection.mjs
// Temporary data, manually driven tracker ticks, no listening sockets or real fetch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createSearchGuard, retryDeadline, searchHeld } from '../powerlink-search-guard.mjs';
import { createPowerlink, trackedMatch } from '../powerlink-core.mjs';
import { createTracker } from '../powerlink-track.mjs';

const SECOND = 1000, MINUTE = 60 * SECOND;
const START = Date.UTC(2026, 11, 7, 9);
const TRACK = '/api/pl/track', GUARD = '/api/pl/search-guard';
const OWN = 'rank.example.test/offer?id=ours';
const CHALLENGE = '<html>검색 서비스 이용이 일시적으로 제한되었습니다. 자동입력 방지</html>';
const held = error => searchHeld(error) && error.status === 409;
const ads = (...rows) => rows.map(([rank, display]) => `<li data-nlog-params='${JSON.stringify({
  ad_id: 'nad-a001-01-fixture', cr_rank_legacy: rank, display_url: display,
})}'></li>`).join('');
const ranked = (kw, dev, rank) => {
  const html = ads(...Array.from({ length: rank }, (_, i) => [i + 1, i + 1 === rank ? OWN : `other${i}.invalid`]));
  return { kw, dev, body: dev === 'mo' ? `<div id="ct" data-adcount="${rank}"><!--! ad-list -->${html}<!--! //ad-list --></div>` : html };
};

function call(handler, prefix = '') {
  return async (suffix, body, status = 200) => {
    let result;
    await handler({ method: body === undefined ? 'GET' : 'POST' }, {}, new URL(prefix + suffix, 'http://fixture.invalid'),
      async () => body, (_, code, data) => { result = { code, data: structuredClone(data) }; });
    assert.equal(result?.code, status, `${prefix + suffix}: ${JSON.stringify(result?.data)}`);
    return result.data;
  };
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-protection-'));
  const originalNow = Date.now, originalFetch = globalThis.fetch;
  const scripted = [], requests = [], unexpected = [], adCalls = [], trackers = [];
  let time = START;
  const now = () => time;
  Date.now = now;
  globalThis.fetch = async raw => {
    const url = new URL(raw), { hostname, pathname } = url;
    const kw = url.searchParams.get('query'), dev = hostname.startsWith('m.') ? 'mo' : 'pc';
    requests.push([kw, dev]);
    const next = scripted.shift();
    if (url.protocol !== 'https:' || pathname !== '/search.naver' ||
        hostname !== (dev === 'mo' ? 'm.ad.search.naver.com' : 'ad.search.naver.com') ||
        next?.kw !== kw || (next?.dev || 'pc') !== dev) {
      unexpected.push(url.href);
      throw Object.assign(new Error(`Unexpected fixture fetch: ${url.href}`), { retry: false });
    }
    // Each fixture response takes enough virtual time for the next row to clear the gap.
    time += SECOND;
    if (next.error) throw next.error;
    return new Response(next.body ?? '', { status: next.status ?? 200,
      headers: next.retryAfter === undefined ? {} : { 'Retry-After': next.retryAfter } });
  };
  const noAdsAccount = {
    hasAd: () => false,
    adRequest: async (...args) => { adCalls.push(args); throw new Error('Fixture has no Ads account'); },
  };
  const trackerRoot = path.join(root, 'powerlink');
  t.after(async () => {
    try {
      for (const tracker of trackers) for (const id of [...tracker._T.keys()]) await call(tracker.handle, TRACK)('/delete', { id });
      assert.deepEqual(unexpected, [], 'fixture must never request an unscripted URL');
      assert.deepEqual(adCalls, [], 'automatic rank checks must not use an Ads account in this fixture');
      assert.equal(scripted.length, 0, 'all scripted fixture responses should be used');
    } finally {
      globalThis.fetch = originalFetch;
      Date.now = originalNow;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  return {
    now, at: value => { time = value; }, requests, trackerRoot,
    queue: (...scenes) => scripted.push(...scenes),
    guard: () => createSearchGuard({ stateFile: path.join(root, 'guard.json'), readGap: () => 500,
      now, wait: async ms => { time += ms; } }),
    core: () => createPowerlink({ dataDir: root, getRules: () => ({ gapMs: 500 }), ...noAdsAccount }),
    tracker(options) {
      // No background polling: _tick is driven by each test, and deletes flush pending saves safely.
      const realSetInterval = globalThis.setInterval;
      globalThis.setInterval = () => ({ unref() {} });
      try {
        const tracker = createTracker({ root: trackerRoot, ...noAdsAccount, ...options });
        trackers.push(tracker);
        return tracker;
      } finally { globalThis.setInterval = realSetInterval; }
    },
  };
}

const save = (api, override = {}) => api('/save', {
  name: 'Fixture track', urls: [`https://${OWN}`], devices: ['pc'], items: ['first'], notify: false, ...override,
});
const poll = async (api, id) => (await api(`?view=poll&id=${id}`)).selected;
const points = async (api, id, key, dev) => (await api(`/points?${new URLSearchParams({ id, key, dev, range: '3h' })}`)).pts;
const row = (detail, key, dev) => detail.rows.find(item => item.key === key && item.dev === dev);
const observation = ({ r, at, n, sp }) => ({ r, at, n, sp });

test('Retry-After accepts seconds and HTTP dates; a shorter response cannot replace a saved deadline', t => {
  const f = fixture(t);
  let guard = f.guard();
  const dateDeadline = START + 20 * MINUTE, date = new Date(dateDeadline).toUTCString();
  assert.equal(retryDeadline(' 900 ', START), START + 15 * MINUTE);
  assert.equal(retryDeadline(date, START), dateDeadline);
  assert.equal(retryDeadline(date, dateDeadline), 0, 'past or current HTTP dates do not extend a hold');
  assert.equal(retryDeadline('not a date', START), 0);
  assert.throws(() => guard.onResponse(429, '', '900'), held);
  assert.equal(guard.snapshot().pauseUntil, START + 15 * MINUTE);
  f.at(START + SECOND);
  // Simulate another restriction already in flight when the first one arrived.
  assert.throws(() => guard.onResponse(503, '', date), held);
  assert.equal(guard.snapshot().pauseUntil, dateDeadline);
  f.at(START + 2 * SECOND);
  assert.throws(() => guard.onResponse(429, '', '2'), held);
  assert.equal(guard.snapshot().pauseUntil, dateDeadline, 'a shorter response must not shorten the current deadline');
  f.at(START + 3 * SECOND);
  guard = f.guard();
  assert.equal(guard.snapshot().pauseUntil, dateDeadline, 'guard must reload the full deadline from disk');
  assert.throws(() => guard.onResponse(429, '', '1'), held);
  assert.equal(f.guard().snapshot().pauseUntil, dateDeadline, 'the shorter response must not shorten the persisted deadline');
  f.at(dateDeadline - 1);
  assert.equal(guard.snapshot().canResume, false);
  f.at(dateDeadline);
  assert.equal(guard.snapshot().canResume, true);
});

test('a successful search between two 429s does not prevent a manual hold', async t => {
  const f = fixture(t), core = f.core(), rank = () => core.rankOnce('first', [`https://${OWN}`]);
  f.queue({ kw: 'first', status: 429, retryAfter: '90' });
  await assert.rejects(rank, held);
  const first = core.limiter();
  assert.equal(first.mode, 'wait');
  assert.equal(first.pauseUntil, f.now() + 90 * SECOND, 'Retry-After is read from the fetch response');
  await assert.rejects(rank, held);
  assert.equal(f.requests.length, 1, 'a queued retry must not hit the network while waiting');
  f.at(first.pauseUntil);
  f.queue(ranked('first', 'pc', 2), { kw: 'first', status: 429 });
  assert.equal((await rank()).rank, 2);
  await assert.rejects(rank, held);
  const repeat = core.limiter();
  assert.equal(repeat.mode, 'review');
  assert.equal(repeat.failures, 2);
  assert.equal(repeat.reason, 'rate');
  f.at(repeat.pauseUntil + SECOND);
  await assert.rejects(rank, held);
  assert.equal(core.limiter().canResume, true);
  assert.equal(f.requests.length, 3, 'expiration alone cannot resume a repeated limit');
});

test('explicit access challenge holds immediately, and only a successful explicitly resumed probe releases it', async t => {
  const f = fixture(t), core = f.core(), api = call(core.handle);
  const rank = () => core.rankOnce('first', [`https://${OWN}`]);
  f.queue({ kw: 'first', body: CHALLENGE }); // HTTP 200 is not necessarily a successful search.
  await assert.rejects(rank, held);
  const challenge = await api(GUARD);
  assert.equal(challenge.mode, 'review');
  assert.equal(challenge.reason, 'access');
  assert.equal(challenge.canResume, false);
  assert.equal(challenge.failures, 1);
  f.at(challenge.pauseUntil - 1);
  await api(GUARD, { confirmed: true }, 409);
  await assert.rejects(rank, held);
  f.at(challenge.pauseUntil);
  await api(GUARD, { confirmed: false }, 400);
  assert.equal((await api(GUARD)).mode, 'review');
  await assert.rejects(rank, held);
  assert.equal(f.requests.length, 1, 'neither a premature confirmation nor a rejected one should send a request');

  assert.equal((await api(GUARD, { confirmed: true })).mode, 'probe');
  // An HTTP status can also be an explicit denial, even without recognizable body text.
  f.queue({ kw: 'first', status: 403, body: 'Forbidden' });
  await assert.rejects(rank, held);
  const failed = await api(GUARD);
  assert.equal(failed.mode, 'review', 'a failed probe must return to manual hold');
  f.at(failed.pauseUntil);
  await assert.rejects(rank, held);
  assert.equal(f.requests.length, 2);
  assert.equal((await api(GUARD, { confirmed: true })).mode, 'probe');
  f.queue({ kw: 'first', error: Object.assign(new TypeError('Fixture network failure'), { retry: false }) });
  await assert.rejects(rank, held);
  assert.equal((await api(GUARD)).mode, 'review', 'an ordinary failed probe must also return to manual hold');
  await assert.rejects(rank, held);
  assert.equal(f.requests.length, 3);
  assert.equal((await api(GUARD, { confirmed: true })).mode, 'probe');
  f.queue(ranked('first', 'pc', 1));
  assert.equal((await rank()).rank, 1);
  assert.equal((await api(GUARD)).mode, 'ready');
});

test('an explicit challenge in a 429 response needs manual review and still honors Retry-After', async t => {
  const f = fixture(t), core = f.core();
  f.queue({ kw: 'first', status: 429, body: CHALLENGE, retryAfter: '95' });
  await assert.rejects(() => core.rankOnce('first', [`https://${OWN}`]), held);
  const protectedState = core.limiter();
  assert.equal(protectedState.pauseUntil, f.now() + 95 * SECOND);
  assert.equal(protectedState.mode, 'review', 'explicit response body must take precedence over temporary 429 telemetry');
  assert.equal(protectedState.reason, 'access');
});

test('mid-round protection leaves old ranks and records intact and resumes only unfinished device rows', async t => {
  const f = fixture(t), core = f.core();
  // core.limiter is the same guard.snapshot function used by the application's tracker.
  const tracker = f.tracker({ rankOnce: core.rankOnce, limiter: core.limiter });
  const api = call(tracker.handle, TRACK);
  const { id } = await save(api, { start: true, devices: ['pc', 'mo'], items: ['first', 'second'] });
  await api('/bulk', { id, rows: [{ key: 'SECOND', dev: 'mo' }], on: false });
  f.queue(ranked('first', 'pc', 4), ranked('first', 'mo', 2), ranked('second', 'pc', 6));
  await tracker._tick();
  const seed = await poll(api, id);
  assert.equal(seed.checks, 3);
  assert.equal(seed.rounds, 1);
  const keys = [['FIRST', 'pc'], ['FIRST', 'mo'], ['SECOND', 'pc']];
  const oldPoints = await Promise.all(keys.map(([key, dev]) => points(api, id, key, dev)));
  assert.deepEqual(oldPoints.map(history => history.map(([, rank]) => rank)), [[4], [2], [6]]);

  f.at(seed.nextAt);
  f.queue(ranked('first', 'pc', 1), { kw: 'first', dev: 'mo', status: 429, retryAfter: '95' });
  await tracker._tick();
  const paused = await poll(api, id), limit = core.limiter();
  assert.equal(limit.mode, 'wait');
  assert.equal(paused.on, true, 'search protection is not a user stop');
  assert.equal(paused.inRound, false);
  assert.equal(paused.rounds, 1, 'partial round cannot count as completed');
  assert.equal(paused.checks, 4, 'held row cannot be counted as a check or missing rank');
  const completed = row(paused, 'FIRST', 'pc');
  assert.equal(completed.r, 1);
  assert.equal(completed.prev, 4);
  for (const [key, dev] of keys.slice(1)) {
    assert.deepEqual(observation(row(paused, key, dev)), observation(row(seed, key, dev)));
    assert.equal(row(paused, key, dev).failure, null, 'search hold is not a failed rank observation');
  }
  const completedHistory = [...oldPoints[0], [completed.at, 1]];
  assert.deepEqual(await Promise.all(keys.map(([key, dev]) => points(api, id, key, dev))), [completedHistory, ...oldPoints.slice(1)]);
  assert.deepEqual(f.requests.slice(3), [['first', 'pc'], ['first', 'mo']]);

  f.at(limit.pauseUntil - 1);
  await tracker._tick();
  assert.equal(f.requests.length, 5, 'waiting ticks must not issue more checks');
  f.at(limit.pauseUntil);
  f.queue(ranked('first', 'mo', 3), ranked('second', 'pc', 5));
  await tracker._tick();
  const resumed = await poll(api, id);
  assert.equal(resumed.rounds, 2);
  assert.equal(resumed.checks, 6);
  assert.deepEqual(observation(row(resumed, 'FIRST', 'pc')), observation(completed));
  for (const [i, rank] of [[1, 3], [2, 5]]) {
    const [key, dev] = keys[i], fresh = row(resumed, key, dev);
    assert.equal(fresh.r, rank);
    assert.equal(fresh.prev, oldPoints[i][0][1]);
    assert.deepEqual(await points(api, id, key, dev), [...oldPoints[i], [fresh.at, rank]]);
  }
  assert.deepEqual(await points(api, id, 'FIRST', 'pc'), completedHistory);
  await tracker._tick();
  assert.deepEqual(f.requests.slice(3), [['first', 'pc'], ['first', 'mo'], ['first', 'mo'], ['second', 'pc']]);
});

test('read-only workload includes active and selected additions, respects device switches and deduplicates IDs', async t => {
  const f = fixture(t), guard = f.guard();
  let rankAttempts = 0;
  const tracker = f.tracker({ limiter: guard.snapshot, rankOnce: async () => { rankAttempts++; throw new Error('Load preview must not check rank'); } });
  const api = call(tracker.handle, TRACK);
  const create = override => { f.at(f.now() + 1); return save(api, override); };
  const { id: active } = await create({ start: true, interval: 3, devices: ['pc', 'mo'], items: ['one', 'two', { kw: 'off', on: false }] });
  await api('/bulk', { id: active, rows: [{ key: 'ONE', dev: 'mo' }], on: false });
  await create({ start: true, interval: 5, devices: ['mo'], items: ['not-selected'] });
  const { id: added } = await create({ interval: 1, devices: ['pc', 'mo'], items: ['four', { kw: 'five', on: false }] });
  await api('/bulk', { id: added, rows: [{ key: 'FOUR', dev: 'pc' }], on: false });
  await api('/bulk', { id: added, rows: [{ key: 'FIVE', dev: 'pc' }], on: true });
  await create({ interval: 1, items: ['inactive-not-selected'] });
  const memory = () => structuredClone([...tracker._T]);
  const disk = () => [...tracker._T.keys()].map(id => fs.readFileSync(path.join(f.trackerRoot, 'track', id, 'tracker.json'), 'utf8'));
  const before = { memory: memory(), disk: disk() };
  f.at(START + SECOND);
  const ids = [active, added, added, active];
  const expected = {
    active: { trackers: 2, pc: 2, mo: 2, perMinute: 1.2, minInterval: 3 },
    added: { trackers: 1, pc: 1, mo: 1, perMinute: 2, minInterval: 1 },
    combined: { trackers: 3, pc: 3, mo: 3, perMinute: 3.2, minInterval: 1 },
    gapMs: guard.snapshot().gapMs, protected: false,
  };
  assert.deepEqual(await api('/load', { ids }), expected);
  assert.throws(() => guard.onResponse(403, '', null), held);
  assert.deepEqual(await api('/load', { ids }), { ...expected, protected: true });
  assert.equal(tracker.running(), 2, 'preview must not start the added tracker');
  assert.deepEqual(memory(), before.memory);
  assert.deepEqual(disk(), before.disk);
  assert.equal(rankAttempts, 0);
  assert.deepEqual(f.requests, []);
});

test('strict rank matching and stale observation flags do not overwrite the last verified rank', async t => {
  const f = fixture(t), core = f.core();
  const exact = { rank: 2, display: OWN, score: 3 };
  assert.deepEqual(trackedMatch([{ rank: 1, display: 'm.example.test/offer?id=ours' }, { rank: 2, display: OWN }], [`https://${OWN}`]), { me: exact, unsure: '' });
  assert.equal(trackedMatch([{ rank: 1, display: OWN }, { rank: 2, display: OWN }], [`https://${OWN}`]).me, null);
  const tracker = f.tracker({ rankOnce: core.rankOnce, limiter: core.limiter }), api = call(tracker.handle, TRACK);
  const { id } = await save(api, { start: true });
  f.queue(ranked('first', 'pc', 2));
  await tracker._tick();
  let detail = await poll(api, id);
  const old = observation(row(detail, 'FIRST', 'pc'));
  const stale = [
    ['ambiguous', { body: ads([1, 'rank.example.test/offer?id=not-ours']) }],
    ['partial', { body: ads([2, 'unrelated.invalid']) }],
    ['blank', { body: '<html>No readable ads</html>' }],
    ['failure', { status: 404 }],
  ];
  for (const [flag, scene] of stale) {
    f.at(detail.nextAt);
    f.queue({ kw: 'first', ...scene });
    await tracker._tick();
    detail = await poll(api, id);
    const staleRow = row(detail, 'FIRST', 'pc');
    assert.ok(staleRow[flag], `expected ${flag} flag`);
    assert.deepEqual(observation(staleRow), old, `${flag} must not overwrite verified observation`);
    assert.deepEqual(await points(api, id, 'FIRST', 'pc'), [[old.at, 2]]);
  }
  f.at(detail.nextAt);
  f.queue(ranked('first', 'pc', 1));
  await tracker._tick();
  const fresh = row(await poll(api, id), 'FIRST', 'pc');
  assert.equal(fresh.r, 1);
  assert.equal(fresh.prev, 2);
  for (const [flag] of stale) assert.ok(!fresh[flag], `fresh rank must clear ${flag}`);
  assert.deepEqual(await points(api, id, 'FIRST', 'pc'), [[old.at, 2], [fresh.at, 1]]);
});
