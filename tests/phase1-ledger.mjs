// 재설계 Phase 1: 계정 스냅샷 · 운영 원장 (T1-1 ~ T1-3 + 보조 검증)
// 실제 네이버 계정·data 폴더를 쓰지 않아요. 가짜 API와 임시 폴더만 써요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createLedger, snapshotFromFile, accountKey, SNAPSHOT_KEEP } from '../ledger.mjs';
import { adAllowed } from '../ad-guard.mjs';

const require = createRequire(import.meta.url);
const LedgerUi = require('../public/ledger.js');
const ACC = '7315747';
const dirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-ledger-')); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } });

function fixture({ kwCount = 3 } = {}) {
  return {
    campaigns: [
      { nccCampaignId: 'cmp-a', name: '파워링크A', campaignTp: 'WEB_SITE' },
      { nccCampaignId: 'cmp-s', name: '쇼핑', campaignTp: 'SHOPPING' },
    ],
    groups: {
      'cmp-a': [
        { nccAdgroupId: 'grp-mo', nccCampaignId: 'cmp-a', name: 'MO 그룹', bidAmt: 500, userLock: false, status: 'ELIGIBLE', targets: [{ targetTp: 'PC_MOBILE_TARGET', target: { pc: false, mobile: true } }] },
        { nccAdgroupId: 'grp-pc', nccCampaignId: 'cmp-a', name: 'PC 그룹', bidAmt: 700, userLock: true, targets: [{ targetTp: 'PC_MOBILE_TARGET', target: { pc: true, mobile: false } }] },
      ],
    },
    keywords: {
      'grp-mo': Array.from({ length: kwCount }, (_, i) => ({ nccKeywordId: `nkw-mo${i + 1}`, nccAdgroupId: 'grp-mo', keyword: `모바일키워드${i + 1}`, useGroupBidAmt: i % 2 === 0, bidAmt: 900, userLock: i === 1, status: 'ELIGIBLE', inspectStatus: 'APPROVED', links: { pc: { final: 'https://example.com/a' }, mobile: { final: 'https://m.example.com/a' } } })),
      'grp-pc': [{ nccKeywordId: 'nkw-pc1', nccAdgroupId: 'grp-pc', keyword: '피씨키워드', useGroupBidAmt: false, bidAmt: 1200 }],
    },
  };
}
// 네이버 목록 API 흉내: recordSize 만큼, baseSearchId 다음부터 (selector NEXT)
function fakeApi(fx, { onCall } = {}) {
  const calls = [];
  const api = { calls, failOn: '', bad: '' };
  const page = (list, idField, q = {}) => {
    let start = 0;
    if (q.baseSearchId) { assert.equal(q.selector, 'NEXT'); start = list.findIndex((r) => r[idField] === q.baseSearchId) + 1; assert.ok(start > 0, 'cursor must be a returned id'); }
    return list.slice(start, start + (q.recordSize || 1000)).map((r) => ({ ...r }));
  };
  api.request = async (method, uri, opts = {}) => {
    const call = { method, uri, query: opts.query ? { ...opts.query } : undefined, retryRateLimit: opts.retryRateLimit };
    calls.push(call);
    onCall?.(call);
    if (!adAllowed(method, uri)) throw new Error('guard: ' + method + ' ' + uri);
    if (uri === '/ncc/campaigns') return page(fx.campaigns, 'nccCampaignId', opts.query);
    if (uri === '/ncc/adgroups') return page(fx.groups[opts.query.nccCampaignId] || [], 'nccAdgroupId', opts.query);
    if (uri === '/ncc/keywords') {
      const gid = opts.query.nccAdgroupId;
      if (api.failOn === gid) throw Object.assign(new Error('server error'), { status: 500 });
      const rows = page(fx.keywords[gid] || [], 'nccKeywordId', opts.query);
      if (api.bad === gid && rows.length) delete rows[0].nccKeywordId;
      return rows;
    }
    throw new Error('unexpected ' + uri);
  };
  return api;
}
async function fetchOnce(L) { L.startFetch(); await L.job.promise; return L.job; }
const snapFiles = (dir, key = accountKey(ACC)) => { try { return fs.readdirSync(path.join(dir, 'snapshots', key)); } catch { return []; } };
const allText = (dir) => { const out = []; const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else out.push(f + '\n' + fs.readFileSync(p, 'utf8')); } }; walk(dir); return out.join('\n'); };

test('API 스냅샷: 파워링크 캠페인만, 조회(GET)만, 필드 정리, 계정 ID는 파일에 남기지 않음', async () => {
  const dir = tmp(), api = fakeApi(fixture());
  const L = createLedger({ dir, adRequest: api.request, accountId: () => ACC, pause: 0 });
  const job = await fetchOnce(L);
  assert.equal(job.error, ''); assert.equal(job.phase, '완료');
  const st = L.state();
  assert.equal(st.ledger.counts.groups, 2);
  assert.equal(st.ledger.counts.keywords, 4);
  assert.equal(st.ledger.snapshot.otherCampaignCount, 1, '쇼핑 캠페인은 건너뜀');
  assert.ok(!api.calls.some((c) => c.uri === '/ncc/adgroups' && c.query.nccCampaignId === 'cmp-s'));
  const k = Object.fromEntries(st.ledger.keywords.map((x) => [x.id, x]));
  assert.equal(k['nkw-mo1'].on, true); assert.equal(k['nkw-mo1'].bidMode, 'group'); assert.equal(k['nkw-mo1'].bid, null);
  assert.equal(k['nkw-mo1'].pcUrl, 'https://example.com/a'); assert.equal(k['nkw-mo1'].mobileUrl, 'https://m.example.com/a');
  assert.equal(k['nkw-mo2'].on, false, 'userLock true → OFF'); assert.equal(k['nkw-mo2'].bid, 900);
  assert.equal(k['nkw-pc1'].on, null, 'userLock 없음 → 모름(추측 안 함)');
  const g = Object.fromEntries(st.ledger.groups.map((x) => [x.id, x]));
  assert.deepEqual(g['grp-mo'].devices, { pc: false, mobile: true }); assert.equal(LedgerUi.groupScope(g['grp-mo']), 'mo');
  assert.equal(g['grp-pc'].on, false); assert.equal(LedgerUi.groupScope(g['grp-pc']), 'pc');
  assert.ok(api.calls.length > 0 && api.calls.every((c) => c.method === 'GET' && adAllowed(c.method, c.uri)), '허용된 조회만');
  assert.ok(api.calls.every((c) => c.retryRateLimit === true));
  assert.equal(snapFiles(dir).length, 1);
  assert.ok(!allText(dir).includes(ACC), '계정 ID 원문이 파일에 없음');
});

test('T1-1 광고그룹 하나의 키워드 조회가 실패하면 스냅샷을 저장하지 않고 이전 것을 유지한다', async () => {
  const dir = tmp(), fx = fixture(), api = fakeApi(fx);
  const L = createLedger({ dir, adRequest: api.request, accountId: () => ACC, pause: 0 });
  await fetchOnce(L);
  const before = L.state().ledger;
  fx.keywords['grp-mo'].push({ nccKeywordId: 'nkw-new', nccAdgroupId: 'grp-mo', keyword: '새로생긴키워드', userLock: false });
  fx.keywords['grp-mo'].splice(0, 1); // 실패하지 않았다면 nkw-mo1은 삭제됨으로 바뀌었을 것
  api.failOn = 'grp-pc';
  const job = await fetchOnce(L);
  assert.equal(job.running, false); assert.equal(job.phase, '실패');
  assert.match(job.error, /이전 스냅샷을 그대로/);
  const after = L.state().ledger;
  assert.equal(after.snapshot.id, before.snapshot.id);
  assert.equal(after.version, before.version);
  assert.ok(!after.keywords.some((x) => x.id === 'nkw-new'));
  assert.equal(after.keywords.find((x) => x.id === 'nkw-mo1').goneAt, null);
  assert.equal(snapFiles(dir).length, 1);
  // 응답 형식이 이상한 경우(ID 없음)도 일부만 쓰지 않고 전체를 버림
  api.failOn = ''; api.bad = 'grp-mo';
  const bad = await fetchOnce(L);
  assert.match(bad.error, /키워드 ID|이전 스냅샷/);
  assert.equal(L.state().ledger.snapshot.id, before.snapshot.id);
  assert.equal(snapFiles(dir).length, 1);
});

test('T1-2 조회 중 계정이 바뀌면 받던 스냅샷을 버리고 어느 계정에도 저장하지 않는다', async () => {
  const dir = tmp();
  let acc = ACC;
  const api = fakeApi(fixture(), { onCall: (c) => { if (c.uri === '/ncc/keywords') acc = '9999999'; } });
  const L = createLedger({ dir, adRequest: api.request, accountId: () => acc, pause: 0 });
  const job = await fetchOnce(L);
  assert.match(job.error, /계정이 바뀌었어요/);
  assert.match(job.error, /이전 스냅샷을 그대로/);
  assert.equal(fs.existsSync(path.join(dir, 'snapshots')), false);
  assert.equal(L.state().ledger.snapshot, null, '바뀐 계정의 원장도 비어 있음');
  acc = ACC;
  assert.equal(L.state().ledger.snapshot, null, '원래 계정의 원장도 비어 있음');
});

test('T1-3 키워드가 1,000개를 넘으면 baseSearchId로 다음 페이지를 읽어 모두 담는다', async () => {
  const dir = tmp(), api = fakeApi(fixture({ kwCount: 1500 }));
  const L = createLedger({ dir, adRequest: api.request, accountId: () => ACC, pause: 0 });
  const job = await fetchOnce(L);
  assert.equal(job.error, '');
  const st = L.state();
  assert.equal(st.ledger.counts.keywords, 1501);
  assert.equal(new Set(st.ledger.keywords.map((k) => k.id)).size, 1501);
  const calls = api.calls.filter((c) => c.uri === '/ncc/keywords' && c.query.nccAdgroupId === 'grp-mo');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].query.recordSize, 1000); assert.equal(calls[0].query.baseSearchId, undefined);
  assert.equal(calls[1].query.baseSearchId, 'nkw-mo1000'); assert.equal(calls[1].query.selector, 'NEXT');
  // 정확히 1,000개면 빈 다음 페이지까지 확인
  const api2 = fakeApi(fixture({ kwCount: 1000 }));
  const L2 = createLedger({ dir: tmp(), adRequest: api2.request, accountId: () => ACC, pause: 0 });
  await fetchOnce(L2);
  assert.equal(L2.state().ledger.counts.keywords, 1001);
  assert.equal(api2.calls.filter((c) => c.uri === '/ncc/keywords' && c.query.nccAdgroupId === 'grp-mo').length, 2);
});

// ------------------------------------------------ 파일 스냅샷 · 보관 · 기기 범위 · HTTP
const fileRow = (line, gid, id, kw, extra = {}) => ({ line, gid, id, kw, campaign: '파워링크A', group: gid === 'grp-mo' ? 'MO 그룹' : '다른 그룹', bid: 800, bidMode: 'keyword', on: null, ...extra });

test('파일 스냅샷: 한 행이라도 이상하면 전체 거부, 파일에 있는 광고그룹만 갱신', async () => {
  assert.throws(() => snapshotFromFile({ fileName: 'a.csv', rows: [fileRow(2, 'grp-mo', 'nkw-1', '정상'), fileRow(3, 'bad', 'nkw-2', '이상')] }), (e) => e.status === 400 && /3행/.test(e.message));
  assert.throws(() => snapshotFromFile({ fileName: 'a.csv', rows: [fileRow(2, 'grp-mo', 'nkw-1', '하나'), fileRow(3, 'grp-mo', 'nkw-1', '둘')] }), /같은 키워드ID/);
  assert.throws(() => snapshotFromFile({ fileName: 'a.csv', rows: [] }), /행이 없어요/);
  assert.throws(() => snapshotFromFile({ fileName: 'a.csv', rows: [fileRow(2, 'grp-mo', 'nkw-1', '  ')] }), /2행/);
  const dir = tmp(), api = fakeApi(fixture());
  const L = createLedger({ dir, adRequest: api.request, accountId: () => ACC, pause: 0 });
  await fetchOnce(L);
  const r = L.importFile({ fileName: '광고다운로드.csv', rows: [fileRow(2, 'grp-mo', 'nkw-mo1', '모바일키워드1'), fileRow(3, 'grp-mo', 'nkw-mo4', '파일에서추가', { on: true, pcUrl: 'javascript:alert(1)' })] });
  assert.equal(r.ok, true); assert.equal(r.snapshot.source, 'file'); assert.equal(r.snapshot.scope, 'groups');
  const k = Object.fromEntries(L.state().ledger.keywords.map((x) => [x.id, x]));
  assert.ok(k['nkw-mo2'].goneAt && k['nkw-mo3'].goneAt, '파일에 있는 그룹에서 빠진 키워드는 삭제됨');
  assert.equal(k['nkw-pc1'].goneAt, null, '파일에 없는 그룹은 그대로');
  assert.equal(k['nkw-mo1'].on, true, '파일에 ON/OFF가 없으면 이전 값을 지우지 않음');
  assert.equal(k['nkw-mo1'].pcUrl, 'https://example.com/a');
  assert.equal(k['nkw-mo4'].on, true); assert.equal(k['nkw-mo4'].pcUrl, undefined, 'http(s)가 아닌 URL은 버림');
  const g = Object.fromEntries(L.state().ledger.groups.map((x) => [x.id, x]));
  assert.deepEqual(g['grp-mo'].devices, { pc: false, mobile: true }, '파일 가져오기가 API 타게팅 값을 지우지 않음');
  assert.equal(g['grp-pc'].goneAt, null);
  // 다시 API 전체 조회 → 파일에서 추가된 키워드가 API에 없으면 삭제됨, 다시 나타난 키워드는 삭제됨 해제
  await fetchOnce(L);
  const k2 = Object.fromEntries(L.state().ledger.keywords.map((x) => [x.id, x]));
  assert.equal(k2['nkw-mo2'].goneAt, null); assert.ok(k2['nkw-mo4'].goneAt);
});

test('다른 계정 파일로 보이면 확인 없이 가져오지 않는다', async () => {
  const dir = tmp(), api = fakeApi(fixture());
  const L = createLedger({ dir, adRequest: api.request, accountId: () => ACC, pause: 0 });
  await fetchOnce(L);
  const v0 = L.state().ledger.version;
  assert.throws(() => L.importFile({ fileName: 'other.csv', rows: [fileRow(2, 'grp-zzz', 'nkw-z1', '남의키워드')] }), (e) => e.status === 409 && e.code === 'foreign');
  assert.equal(L.state().ledger.version, v0);
  assert.equal(snapFiles(dir).length, 1);
  const ok = L.importFile({ fileName: 'other.csv', force: true, rows: [fileRow(2, 'grp-zzz', 'nkw-z1', '새그룹키워드')] });
  assert.equal(ok.ok, true);
  // API 연결이 없으면 파일 전용 원장에 쌓임
  const F = createLedger({ dir: tmp(), adRequest: null, accountId: () => '', pause: 0 });
  F.importFile({ fileName: 'a.csv', rows: [fileRow(2, 'grp-mo', 'nkw-1', '하나')] });
  assert.equal(F.state().account.key, 'file-default');
  assert.equal(F.state().account.apiConfigured, false);
  assert.throws(() => F.startFetch(), (e) => e.status === 503);
});

test('스냅샷 보관: 최근 20개, 30일 지난 것은 지우고 방금 받은 것은 남긴다', () => {
  const dir = tmp();
  let t = Date.parse('2026-10-01T00:00:00Z');
  const L = createLedger({ dir, adRequest: null, accountId: () => '', now: () => t });
  for (let i = 0; i < SNAPSHOT_KEEP + 3; i++) { L.importFile({ fileName: 'f.csv', rows: [fileRow(2, 'grp-mo', 'nkw-1', '키워드')] }); t += 3600000; }
  assert.equal(snapFiles(dir, 'file-default').length, SNAPSHOT_KEEP);
  t += 40 * 86400000;
  L.importFile({ fileName: 'f.csv', rows: [fileRow(2, 'grp-mo', 'nkw-1', '키워드')] });
  const left = snapFiles(dir, 'file-default');
  assert.equal(left.length, 1);
  assert.ok(left[0].startsWith(L.state().ledger.snapshot.id));
});

test('광고그룹 기기 범위: 버전이 다르면 거부, 직접 정한 값이 API 값보다 먼저, 새 스냅샷에도 유지', async () => {
  const dir = tmp(), api = fakeApi(fixture());
  const L = createLedger({ dir, adRequest: api.request, accountId: () => ACC, pause: 0 });
  await fetchOnce(L);
  const v0 = L.state().ledger.version;
  assert.throws(() => L.setScope({ gid: 'grp-mo', scope: 'pc', version: v0 - 1 }), (e) => e.status === 409);
  assert.throws(() => L.setScope({ gid: 'grp-mo', scope: 'tablet', version: v0 }), (e) => e.status === 400);
  assert.throws(() => L.setScope({ gid: 'grp-none', scope: 'pc', version: v0 }), (e) => e.status === 404);
  assert.equal(L.setScope({ gid: 'grp-mo', scope: 'all', version: v0 }).version, v0 + 1);
  const g = () => L.state().ledger.groups.find((x) => x.id === 'grp-mo');
  assert.equal(g().scope, 'all'); assert.equal(LedgerUi.groupScope(g()), 'all');
  await fetchOnce(L);
  assert.equal(g().scope, 'all', '새 스냅샷이 앱 정보를 지우지 않음');
  L.setScope({ gid: 'grp-mo', scope: '', version: L.state().ledger.version });
  assert.equal(g().scope, null); assert.equal(LedgerUi.groupScope(g()), 'mo', '지우면 API 타게팅 값으로');
});

function call(L, method, pathname, body, headers = {}) {
  return new Promise((resolve) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; } };
    L.handle({ method, headers }, res, new URL(pathname, 'http://localhost'), (_r, status, obj) => resolve({ status, body: obj, headers: res.headers }), async () => body);
  });
}
test('HTTP: 조회·405·교차 사이트 차단·API 없음·원장 가져오기', async () => {
  const L = createLedger({ dir: tmp(), adRequest: null, accountId: () => '', pause: 0 });
  const st = await call(L, 'GET', '/api/ledger');
  assert.equal(st.status, 200); assert.equal(st.body.ledger.snapshot, null); assert.equal(st.headers['Cache-Control'], 'no-store');
  assert.equal((await call(L, 'GET', '/api/ledger/import')).status, 405);
  assert.equal((await call(L, 'POST', '/api/ledger', {})).status, 405);
  assert.equal((await call(L, 'POST', '/api/ledger/import', {}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await call(L, 'POST', '/api/ledger/fetch', {})).status, 503);
  const bad = await call(L, 'POST', '/api/ledger/import', { fileName: 'x.csv', rows: [{ line: 5, gid: 'x', id: 'y', kw: 'z' }] });
  assert.equal(bad.status, 400); assert.match(bad.body.error, /5행/);
  const ok = await call(L, 'POST', '/api/ledger/import', { fileName: 'x.csv', rows: [fileRow(2, 'grp-mo', 'nkw-1', '키워드')] });
  assert.equal(ok.status, 200);
  const state = await call(L, 'GET', '/api/ledger');
  assert.equal(state.body.ledger.counts.keywords, 1);
  assert.ok(!Object.hasOwn(state.body, 'checks'));
  assert.equal((await call(L, 'GET', '/api/ledger/checks')).status, 404);
  assert.equal((await call(L, 'POST', '/api/ledger/checks', { rows: [] })).status, 404);
});

test('화면 연결: 최종 중복과 New만 제거, 원장 지연 로드와 메뉴 유지', () => {
  const layout = fs.readFileSync(new URL('../public/layout.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(layout, /fdup|NAV_NEW|as-new/); assert.match(layout, /\['ledger', '운영 원장'\]/);
  assert.match(layout, /ledger: \(\) => window\.__LEDGER \? undefined : loadScript\('ledger\.js'\)/);
  assert.match(layout, /isOn\('ledgerView'\) \? 'ledger'/);
  for (const old of ['analyze', 'kt', 'ai', 'dup', 'bulk', 'plt', 'bid', 'terms', 'copy', 'mock']) assert.match(layout, new RegExp(`\\['${old}', '`), `기존 메뉴 ${old} 유지`);
  assert.ok(!/<script\s+src="(final-dedup|ledger)\.js"/.test(html), '처음 화면에서는 읽지 않음');
  assert.match(server, /if \(LEDGER_ROUTES\.includes\(u\.pathname\)\) return await LEDGER\.handle\(req, res, u, send, readBody\);/);
  assert.match(server, /LEDGER\.job\?\.running && u\.searchParams\.get\('force'\) !== '1'/);
  assert.match(server, /'ledger\.mjs'/);
});

test('서버를 다시 시작하기 전(예전 서버)의 404는 안내 문구로, 새 서버의 JSON 오류는 그대로', async () => {
  await assert.rejects(LedgerUi.readJson(new Response('Not found', { status: 404 })), (e) => e.message === LedgerUi.OLD_SERVER && /다시 시작/.test(e.message));
  assert.deepEqual(await LedgerUi.readJson(new Response(JSON.stringify({ error: '원장에 없는 광고그룹이에요.' }), { status: 404 })), { error: '원장에 없는 광고그룹이에요.' });
  await assert.rejects(LedgerUi.readJson(new Response('<html>', { status: 502 })), /서버 응답을 읽지 못했어요 \(502\)/);
  assert.deepEqual(await LedgerUi.readJson(new Response('{"ok":true}', { status: 200 })), { ok: true });
  const ledgerUi = fs.readFileSync(new URL('../public/ledger.js', import.meta.url), 'utf8');
  assert.ok(!/\.json\(\)/.test(ledgerUi), '운영 원장 화면은 응답을 readJson으로만 읽음');
});
