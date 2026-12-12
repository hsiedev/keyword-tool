// 2026-12-11 재설계 Phase 0 회귀 테스트 (T0-1 ~ T0-5)
// T0-1 키워드 키(K0/K1/K1U/K2) · T0-2 머리글·요약 줄 제거 · T0-3 순위별 입찰가 응답 연결(B01)
// T0-4 URL 경로 경계(R01) · T0-5 AI 탭 두 창 저장 병합(A01) · 어순만 다른 키워드는 '유사(확인 필요)'
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import KwKey from '../public/kw-key.js';
import NaverExport from '../public/naver-export.js';
import SessionMerge from '../public/session-merge.js';
import BidRules from '../public/bid-rules.js';
import Creative from '../public/pl-creative-rules.js';
import { mapPositionBids } from '../bid-review.mjs';
import { matchScore, findMine } from '../powerlink-core.mjs';
import { createSourceCatalog } from '../source-catalog.mjs';
import { DEFAULT_SETTINGS } from '../settings-defaults.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');
let passed = 0;
const failed = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed.push(name); console.log('  ✗ ' + name + '\n    → ' + (e.message || e).split('\n').slice(0, 6).join('\n    → ')); }
}

// ---------------------------------------------------------------- T0-1 키워드 키
await test('T0-1 K1: 띄어쓰기·대소문자·NFD 한글·보이지 않는 문자를 같은 키로', () => {
  const nfd = '운전자보험'.normalize('NFD');
  assert.notEqual(nfd, '운전자보험');
  assert.equal(KwKey.k1(nfd), '운전자보험');
  assert.equal(KwKey.k1(' 운전자 보험 '), '운전자보험');
  assert.equal(KwKey.k1('KB 손해보험'), 'kb손해보험');
  assert.equal(KwKey.k1('운전자\u200b보험\ufeff'), '운전자보험');
  assert.equal(KwKey.k1u('kb 손해보험'), 'KB손해보험');
  assert.equal(KwKey.k0('  운전자 보험 '), '운전자 보험');
  assert.equal(KwKey.compact(' KB 손해보험 '), 'KB손해보험');
  assert.equal(KwKey.same('KB손해보험', 'kb 손해보험'), true);
  assert.equal(KwKey.same('', ' '), false);
  assert.equal(KwKey.k1(null), '');
});
await test('T0-1 K2: 무시 기호·동의어는 설정을 따르고 K1과 분리', () => {
  const k2 = KwKey.makeK2({ ignoreChars: '-_.', ignoreCase: true, synonyms: '실비 = 실손\n자동차 = 차' });
  assert.equal(k2('KB-실비 보험'), 'kb실비보험');
  assert.equal(k2('차보험'), '자동차보험');
  assert.notEqual(KwKey.k1('KB-실비보험'), KwKey.k1('KB실비보험')); // K1은 기호 차이를 다른 키로 둬요
  const caseKeep = KwKey.makeK2({ ignoreCase: false });
  assert.notEqual(caseKeep('KB'), caseKeep('kb'));
  assert.equal(KwKey.makeK2({})('운전자 보험!'), '운전자보험'); // 기본 무시 기호
});
await test('T0-1 기존 저장 키와 호환: 소재 규칙(대문자)·입찰 규칙(소문자)', () => {
  assert.equal(Creative.key(' kb 손해보험 '), 'KB손해보험');
  assert.equal(Creative.key({}), ''); // 문자·숫자가 아니면 빈 키 (예전과 같음)
  assert.equal(BidRules.keywordKey('KB 손해보험'.normalize('NFD')), 'kb손해보험');
});

// ---------------------------------------------------------------- T0-2 머리글·요약 줄
await test('T0-2 목록 맨 앞 머리글과 요약 줄만 빼고 줄 번호를 남김', () => {
  const r = NaverExport.cleanKeywords(['키워드', '키워드 122개 결과', '운전자보험', '', '합계', '키워드', '키워드1,204개결과']);
  assert.deepEqual(r.keywords, ['운전자보험', '키워드']); // 중간의 '키워드'는 실제 키워드일 수 있어 남김
  assert.deepEqual(r.dropped.map((d) => [d.row, d.reason]), [[1, '머리글'], [2, '요약 줄'], [5, '요약 줄'], [7, '요약 줄']]);
  assert.deepEqual(NaverExport.cleanKeywords(['연관키워드', '실손보험']).keywords, ['실손보험']);
  assert.deepEqual(NaverExport.cleanKeywords(['실손보험', '보험 합계']).keywords, ['실손보험', '보험 합계']);
  assert.equal(NaverExport.isListHeader('키워드 (필수)'), true);
});
await test('T0-2 목록 저장: 머리글·요약 줄을 빼고 저장, 뺀 줄은 응답에 남김', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase0-src-'));
  try {
    const store = createSourceCatalog(path.join(dir, 'sources.json'));
    const r = store.apply('append', { id: 'p0', name: '네이버 복사', keywords: ['키워드', '키워드 3개 결과', '운전자보험', '실손보험', '운전자보험'] });
    assert.deepEqual(r.source.keywords, ['운전자보험', '실손보험']);
    assert.deepEqual(r.dropped.map((d) => d.text), ['키워드', '키워드 3개 결과']);
    assert.throws(() => store.apply('append', { id: 'p1', name: '머리글만', keywords: ['키워드', '합계'] }), { status: 400 });
    assert.equal(store.read().length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
await test('T0-2 입찰 파일 요약 줄 규칙도 같은 정의를 사용', () => {
  const src = read('public/bid-rules.js');
  assert.ok(!/const SUMMARY\s*=/.test(src), 'bid-rules.js에 요약 줄 정규식이 따로 남아 있음');
  assert.ok(src.includes('NaverExport.isSummary('));
});

// ---------------------------------------------------------------- T0-3 순위별 입찰가 (B01)
const est = (keyword, position, bid) => ({ keyword, position, bid });
await test('T0-3 응답 키워드로만 연결하고 배열 순서로 짐작하지 않음', () => {
  const keys = ['운전자보험', '실손보험'];
  // 첫 키워드 응답이 통째로 빠진 경우: 예전 방식(순번 대체)이면 실손보험 값이 운전자보험에 붙었음
  const m = mapPositionBids(keys, [est(undefined, 1, 900), est('실손보험', 2, 700), est('실손 보험', 1, 1500)]);
  assert.deepEqual(m.get('운전자보험'), []);
  assert.deepEqual(m.get('실손보험'), [{ position: 1, bid: 1500 }, { position: 2, bid: 700 }]);
});
await test('T0-3 대소문자·띄어쓰기 차이는 같은 키워드, 순위 범위·입찰가 형식 확인', () => {
  const m = mapPositionBids(['KB손해보험'], [est('kb 손해보험', 3, 500), est('KB손해보험', 6, 100), est('KB손해보험', 0, 100), est('KB손해보험', 2.5, 100), est('KB손해보험', 4, 0), est('KB손해보험', 5, '300')]);
  assert.deepEqual(m.get('KB손해보험'), [{ position: 3, bid: 500 }]);
  assert.deepEqual(mapPositionBids(['A'], [est('A', 8, 100)], { maxPosition: 10 }).get('A'), [{ position: 8, bid: 100 }]);
});
await test('T0-3 같은 순위가 서로 다른 값으로 오면 버리고, 같은 값이면 하나만', () => {
  const m = mapPositionBids(['a', 'b'], [est('a', 1, 100), est('a', 1, 120), est('b', 1, 90), est('b', 1, 90)]);
  assert.deepEqual(m.get('a'), []);
  assert.deepEqual(m.get('b'), [{ position: 1, bid: 90 }]);
});
await test('T0-3 키워드를 하나만 요청했을 때만 키워드 없는 응답 허용', () => {
  assert.deepEqual(mapPositionBids(['운전자보험'], [{ position: 2, bid: 800 }]).get('운전자보험'), [{ position: 2, bid: 800 }]);
  const two = mapPositionBids(['a', 'b'], [{ position: 1, bid: 800 }]);
  assert.deepEqual([two.get('a'), two.get('b')], [[], []]);
  assert.deepEqual([...mapPositionBids(['a', 'a'], null).keys()], ['a']);
});
await test('T0-3 서버 대량·단건 조회가 순번 대체 없이 공용 연결을 사용', () => {
  const s = read('server.mjs'), p = read('powerlink-core.mjs');
  assert.ok(!/items\[idx\]\?\.key/.test(s) && !/items\[idx\]\?\.key/.test(p), '순번으로 키워드를 고르는 코드가 남아 있음');
  assert.ok(/mapPositionBids\(chunk, j\.estimate\)/.test(s) && /mapPositionBids\(\[key\], j\.estimate\)/.test(s));
  assert.ok(/mapPositionBids\(chunk, r\.estimate, \{ maxPosition: N \}\)/.test(p) && /mapPositionBids\(\[key\], r\.estimate, \{ maxPosition: N \}\)/.test(p));
  assert.ok(/if \(res\[k\]\.pc\.length \|\| res\[k\]\.mobile\.length\) cache\['bid:' \+ k\]/.test(s), '빈 응답을 캐시하면 안 됨');
});

// ---------------------------------------------------------------- T0-4 URL 경로 경계 (R01)
await test('T0-4 경로는 / 경계에서만 앞부분 일치', () => {
  assert.equal(matchScore('example.com/product2026', 'https://example.com/product'), 2);
  assert.equal(matchScore('example.com/product', 'https://www.example.com/product/'), 3);
  assert.equal(matchScore('example.com/product/detail', 'example.com/product'), 3);
  assert.equal(matchScore('example.com/product', 'example.com/product/detail?x=1'), 3);
  assert.equal(matchScore('m.example.com', 'example.com/anything'), 3);
  assert.equal(matchScore('shop.example.com/a', 'example.com/a'), 1);
  assert.equal(matchScore('other.com', 'example.com'), 0);
  const ads = [{ rank: 1, display: 'example.com/product2026' }, { rank: 2, display: 'example.com/product/a' }];
  assert.deepEqual(findMine(ads, ['example.com/product']), { rank: 2, display: 'example.com/product/a', score: 3 });
});

// ---------------------------------------------------------------- T0-5 두 창 저장 병합 (A01)
const replacer = (k, v) => (k === '_sel' ? undefined : v);
function makeWindow(store) {
  const sync = SessionMerge.createSessionSync({ replacer, prepare: (s) => s });
  const w = { sync, sessions: sync.load(store.raw) };
  w.persist = (keep = () => false, rep) => {
    const r = sync.merge(w.sessions, store.raw, keep);
    w.sessions = r.sessions;
    const full = sync.serialize(w.sessions);
    const out = rep ? sync.serialize(w.sessions, rep) : full;
    store.raw = out.raw;
    sync.wrote(w.sessions, out.raw, out.parts, full.parts);
    return r;
  };
  return w;
}
const tab = (id, name, extra = {}) => ({ id, name, items: [], ...extra });
const ids = (raw) => JSON.parse(raw).map((t) => t.id ?? '(id 없음)').sort();
const byId = (raw, id) => JSON.parse(raw).find((t) => t.id === id);

await test('T0-5 두 창이 각각 새 탭을 저장해도 서로 지우지 않음', () => {
  const store = { raw: JSON.stringify([tab('t1', '처음')]) };
  const A = makeWindow(store), B = makeWindow(store);
  A.sessions.unshift(tab('a1', 'A 새 탭')); A.persist();
  B.sessions.unshift(tab('b1', 'B 새 탭')); B.persist();
  assert.deepEqual(ids(store.raw), ['a1', 'b1', 't1']);
  A.persist();
  assert.deepEqual(ids(store.raw), ['a1', 'b1', 't1']);
  assert.deepEqual(A.sessions.map((t) => t.id).sort(), ['a1', 'b1', 't1']);
});
await test('T0-5 다른 창이 바꾼 탭은 되돌리지 않고, 지운 탭은 다시 살리지 않음', () => {
  const store = { raw: JSON.stringify([tab('t1', '처음'), tab('t2', '둘째')]) };
  const A = makeWindow(store), B = makeWindow(store);
  B.sessions.find((t) => t.id === 't1').name = 'B가 바꿈'; B.persist();
  const r = A.persist();
  assert.equal(byId(store.raw, 't1').name, 'B가 바꿈');
  assert.equal(r.adopted.length, 1);
  A.sessions = A.sessions.filter((t) => t.id !== 't2'); A.persist();
  const r2 = B.persist();
  assert.deepEqual(ids(store.raw), ['t1']);
  assert.deepEqual(r2.removed.map((t) => t.id), ['t2']);
});
await test('T0-5 같은 탭을 양쪽에서 바꾸면 충돌로 알리고 저장하는 창 내용을 씀', () => {
  const store = { raw: JSON.stringify([tab('t1', '처음')]) };
  const A = makeWindow(store), B = makeWindow(store);
  A.sessions[0].name = 'A 수정'; A.persist();
  B.sessions[0].name = 'B 수정';
  const r = B.persist();
  assert.deepEqual(r.conflicts.map((t) => t.id), ['t1']);
  assert.equal(byId(store.raw, 't1').name, 'B 수정');
});
await test('T0-5 작업 중인 탭은 다른 창 내용으로 바꾸지 않음 (keep)', () => {
  const store = { raw: JSON.stringify([tab('t1', '처음'), tab('t2', '둘째')]) };
  const A = makeWindow(store), B = makeWindow(store);
  const cur = A.sessions[0];
  B.sessions[0].name = 'B가 바꿈'; B.sessions[1].name = 'B가 둘째도 바꿈'; B.persist();
  const r = A.persist((t) => t === cur);
  assert.ok(A.sessions.includes(cur));
  assert.deepEqual(r.conflicts.map((t) => t.id), ['t1']);
  assert.equal(byId(store.raw, 't1').name, '처음');
  assert.equal(byId(store.raw, 't2').name, 'B가 둘째도 바꿈');
});
await test('T0-5 저장 내용을 읽을 수 없으면 아무것도 지우지 않음 · ID 없는 예전 탭 보존', () => {
  const store = { raw: JSON.stringify([tab('t1', '처음'), { name: '예전 탭', items: [] }, tab(7, '숫자 ID')]) };
  const A = makeWindow(store), B = makeWindow(store);
  store.raw = null; A.persist();
  assert.deepEqual(ids(store.raw), ['(id 없음)', 't1', 7].sort());
  store.raw = '{깨진 내용'; B.persist();
  assert.equal(JSON.parse(store.raw).length, 3);
  A.persist(); B.persist();
  assert.equal(JSON.parse(store.raw).filter((t) => t.id == null).length, 1, 'ID 없는 탭이 두 번 들어가면 안 됨');
});
await test('T0-5 용량 때문에 추세를 빼고 저장해도 다음 저장에서 추세를 잃지 않음', () => {
  const store = { raw: JSON.stringify([tab('t1', '처음')]) };
  const A = makeWindow(store), B = makeWindow(store);
  A.sessions[0].items = [{ keyword: '운전자보험', searchTrend: { up: 1 } }];
  A.persist(() => false, (k, v) => (k === 'searchTrend' ? undefined : replacer(k, v)));
  assert.equal(byId(store.raw, 't1').items[0].searchTrend, undefined);
  B.sessions.push(tab('b1', 'B')); B.persist();
  const r = A.persist();
  assert.equal(r.conflicts.length, 0);
  assert.deepEqual(A.sessions[0].items[0].searchTrend, { up: 1 });
  assert.deepEqual(ids(store.raw), ['b1', 't1']);
});
await test('T0-5 AI 화면이 저장 직전 병합과 다른 창 알림을 사용', () => {
  const src = read('public/ai.js');
  assert.ok(src.includes("window.addEventListener('storage'"));
  assert.ok(/function persist\(\) \{\s*syncFromStore\(\);/.test(src));
  assert.ok(src.includes('AI.typing = true') && src.includes('AI.typing = false'));
  assert.ok(!src.includes("localStorage.setItem('aiSessions', JSON.stringify(AI.sessions"), '예전처럼 통째로 덮어쓰는 저장이 남아 있음');
});

// ---------------------------------------------------------------- 어순만 다른 키워드 = 유사(확인 필요)
function engine(dedup) {
  const src = read('public/ai.js');
  const a = src.indexOf('// ---------------------------------------------------------------- 중복 검사 엔진');
  const b = src.indexOf('// 이 탭에서 켜 둔 목록만');
  assert.ok(a > 0 && b > a, 'ai.js 중복 검사 엔진 위치를 찾지 못함');
  const ctx = vm.createContext({ window: { KwKey }, RULES: () => ({ dedup }) });
  return vm.runInContext(src.slice(a, b) + '\n;({ norm, buildIndex, checkOne })', ctx);
}
await test('어순만 다른 키워드는 자동 제외하지 않고 유사(확인 필요)', () => {
  const rules = DEFAULT_SETTINGS.rules ?? DEFAULT_SETTINGS;
  assert.ok(rules.dedup, '기본 설정에 중복 검사 규칙이 없음');
  const E = engine(rules.dedup);
  const idx = E.buildIndex(['운전자보험', 'KB손해보험']);
  assert.deepEqual([E.checkOne('보험운전자', idx).status, E.checkOne('보험운전자', idx).kind], ['유사', '어순만 다름']);
  assert.equal(E.checkOne('운전자 보험', idx).status, '중복');
  assert.equal(E.checkOne('kb손해보험', idx).status, '중복');
  assert.equal(E.checkOne('운전자보험'.normalize('NFD'), idx).status, '중복');
  const off = engine({ ...rules.dedup, order: false });
  assert.notEqual(off.checkOne('보험운전자', off.buildIndex(['운전자보험'])).kind, '어순만 다름');
});
await test('중복 검사 화면: 어순 제외 옵션 없음, 어순은 항상 확인 필요', () => {
  const src = read('public/dedup.js');
  assert.ok(!/D\.opt\.order/.test(src) && !src.includes('id="do_order"'));
  assert.ok(src.includes("else if (c.kind === '어순만 다름') { r.warn = '어순만 다름'"));
  assert.ok(src.includes('cleanList(s.keywords)'), '저장 목록 머리글·요약 줄 제거');
});

// ---------------------------------------------------------------- 화면 스크립트 순서
await test('공용 스크립트가 쓰는 화면보다 먼저 로드됨', () => {
  const html = read('public/index.html');
  const at = (f) => html.indexOf(`<script src="${f}"></script>`);
  for (const f of ['kw-key.js', 'naver-export.js', 'session-merge.js']) assert.ok(at(f) > 0, f + ' 없음');
  assert.ok(at('kw-key.js') < at('naver-export.js') && at('naver-export.js') < at('session-merge.js'));
  for (const f of ['ai.js', 'dedup.js', 'bulk.js', 'pl-creative-rules.js', 'pl-track.js', 'bid-rules.js', 'kt.js']) assert.ok(at('session-merge.js') < at(f), f + '보다 늦게 로드됨');
});

console.log(`\nPhase 0: ${passed}개 통과${failed.length ? `, ${failed.length}개 실패` : ''}`);
if (failed.length) process.exit(1);
