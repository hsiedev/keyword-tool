// 자동 테스트: node tests/run.mjs  (또는 test.bat 더블클릭)
// - 실제 폴더의 config.json · cache.json · data\ 는 절대 건드리지 않아요.
//   코드만 임시 폴더로 복사해서 그 안에서 서버를 띄우고, 바깥 인터넷 요청은 전부 가짜 응답으로 바꿔요.
// - 하위 프로세스를 띄우지 않고 한 프로세스 안에서 돌아요.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-test-'));
let pass = 0, fail = 0;
const results = [];
async function test(name, fn) {
  try { await fn(); pass++; results.push('  ✓ ' + name); }
  catch (e) { fail++; results.push('  ✗ ' + name + '\n      → ' + (e && e.message || e)); }
}
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || ''} 기대 ${JSON.stringify(b)} / 실제 ${JSON.stringify(a)}`); };
const ok = (v, msg) => { if (!v) throw new Error(msg || '조건이 거짓'); };

// ---------------------------------------------------------------- 코드만 임시 폴더로 복사
for (const f of fs.readdirSync(ROOT)) if (/\.mjs$/.test(f)) fs.copyFileSync(path.join(ROOT, f), path.join(TMP, f));
fs.cpSync(path.join(ROOT, 'public'), path.join(TMP, 'public'), { recursive: true });

// ---------------------------------------------------------------- 1. 설정 기본값
const { normalizeSettings, DEFAULT_SETTINGS } = await import(pathToFileURL(path.join(TMP, 'settings-defaults.mjs')).href);
await test('설정: 빈 값이면 기본값으로 채움', () => {
  const s = normalizeSettings({});
  eq(s.rules.verify.consistN, DEFAULT_SETTINGS.rules.verify.consistN);
  eq(s.ui.zoom, DEFAULT_SETTINGS.ui.zoom);
});
await test('설정: 잘못된 형식 값은 무시', () => {
  const s = normalizeSettings({ ui: { zoom: 'big', hideButtons: ['ai', 'bogus'] } });
  eq(s.ui.zoom, DEFAULT_SETTINGS.ui.zoom);
  eq(s.ui.hideButtons, ['ai']);
});

// ---------------------------------------------------------------- 2. GitHub 백업: 비밀 파일은 절대 올리지 않음
const { createGitSync } = await import(pathToFileURL(path.join(TMP, 'github-sync.mjs')).href);
await test('GitHub 백업: 키·토큰·캐시·개인 데이터 제외, 코드·화면·테스트 포함', () => {
  const P = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-sync-'));
  const w = (rel, s = 'x') => { fs.mkdirSync(path.dirname(path.join(P, rel)), { recursive: true }); fs.writeFileSync(path.join(P, rel), s); };
  ['config.json', 'cache.json', 'data/github.json', 'data/github-state.json', 'data/next-commit.txt', 'data/existing-keywords.json', 'data/bulk-history/a.json', 'backup/old/index.html', 'x.tmp',
    'server.mjs', 'README.md', 'start.bat', '.gitignore', 'public/index.html', 'public/logo.png', 'data/settings.json', 'tests/run.mjs'].forEach((f) => w(f));
  const files = createGitSync(P).listFiles(false);
  for (const bad of ['config.json', 'cache.json', 'data/github.json', 'data/github-state.json', 'data/next-commit.txt', 'data/existing-keywords.json', 'data/bulk-history/a.json', 'backup/old/index.html', 'x.tmp', 'data/settings.json']) ok(!files.includes(bad), bad + ' 이(가) 올라가면 안 돼요');
  for (const good of ['server.mjs', 'README.md', 'start.bat', '.gitignore', 'public/index.html', 'public/logo.png', 'tests/run.mjs']) ok(files.includes(good), good + ' 이(가) 빠졌어요');
  const withData = createGitSync(P).listFiles(true);
  ok(withData.includes('data/existing-keywords.json') && withData.includes('data/bulk-history/a.json'), '옵션을 켜면 개인 데이터도 포함');
  ok(!withData.includes('data/github.json'), '옵션을 켜도 토큰은 제외');
  fs.rmSync(P, { recursive: true, force: true });
});

// ---------------------------------------------------------------- 3. 섹션 분석 파서
const { parseSections } = await import(pathToFileURL(path.join(TMP, 'sections.mjs')).href);
await test('섹션 분석: 빈 HTML에도 오류 없이 빈 결과', () => {
  const r = parseSections('<html><body></body></html>', 'pc');
  ok(Array.isArray(r.order), 'order 배열');
});

await test('섹션 분석: 제목 안 주제 칩은 빼고 섹션 이름만 ("숏텐츠 | 증권" → 숏텐츠)', () => {
  const html = '<div data-meta-ssuid="shortents"><h2><span>숏텐츠</span><a>증권</a></h2></div><div data-meta-ssuid="foo"><h2><b>새 섹션</b><i>탭</i></h2></div>';
  eq(parseSections(html, 'pc').order.map((o) => o.name), ['숏텐츠', '새 섹션']);
});
await test('섹션 분석: 웹문서 계열이라도 맨 앞 제목이 있으면 그 이름 (브랜드 콘텐츠)', () => {
  const html = '<div data-meta-ssuid="review"><h2>비즈니스·경제 관련 브랜드 콘텐츠</h2><a href="https://a.com/x">a</a></div><div data-meta-ssuid="web"><a href="https://b.com/y">b</a></div><div data-meta-ssuid="web"></div>';
  eq(parseSections(html, 'pc').order.map((o) => o.name + o.count), ['비즈니스·경제 관련 브랜드 콘텐츠1', '웹사이트2']);
});
// ---------------------------------------------------------------- 3-1. 카피 규격 검사 · 경쟁 광고 읽기 · AI 요청문
const CORE = await import(pathToFileURL(path.join(TMP, 'copy-core.mjs')).href);
const CS = CORE.CopySpec;
const msgs = (r) => r.issues.map((i) => i.level + ':' + i.msg);
await test('카피 검사: 글자 수 초과·부족은 오류 (띄어쓰기 포함으로 셈)', () => {
  const r = CS.check('pl_ad', { title: '가나다라마바사아자차카타파하 가나', desc: '짧은 설명' }, {});
  ok(msgs(r).some((m) => m.startsWith('err:제목 17자')), msgs(r).join(' / '));
  ok(msgs(r).some((m) => m.startsWith('err:설명 5자 (최소 20자)')), msgs(r).join(' / '));
});
await test('카피 검사: 브랜드검색 타이틀 최상급은 오류, 설명은 근거 필요 경고', () => {
  const r = CS.check('bs_pc_basic', { title: '업계 최고 운전자보험', desc1: '가입자 1위 다이렉트', desc2: '지금 확인하세요' }, {});
  ok(msgs(r).some((m) => m.startsWith('err:타이틀에 최상급 불가: 최고')), msgs(r).join(' / '));
  ok(msgs(r).some((m) => m.startsWith('warn:최상급은 근거·출처 필요: 1위')), msgs(r).join(' / '));
});
await test('카피 검사: 14자를 다 쓰면 띄어쓰기 1회 필수 (모바일 메인타이틀)', () => {
  const r = CS.check('bs_mo_basic', { sub: '서브', main: '가나다라마바사아자차카타파하', desc1: '설명', desc2: '설명' }, {});
  ok(msgs(r).some((m) => m.includes('띄어쓰기 1회 필수')), msgs(r).join(' / '));
});
await test('카피 검사: 브랜드 정보에 없는 숫자 · 주의어 · 다른 광고주 · 장식 특수문자 · 업체 이름', () => {
  const r = CS.check('pl_ad', { title: '운전자보험 비교★', desc: '월 9,000원부터 상품권 5만원, 무료 가입 다른보험보다 좋아요' }, { brandNames: ['테스트화재'], facts: '월 9,000원 이상 가입 시 상품권 3만원', caution: ['무료'], rivals: ['다른보험'] });
  const m = msgs(r).join(' / ');
  ok(m.includes('브랜드 정보에 없는 숫자: 5만원') && !m.includes('9,000원'), m);
  ok(m.includes('주의어: 무료') && m.includes('다른 광고주 언급: 다른보험') && m.includes('장식용 특수문자') && m.includes('업체·사이트 이름이 없어요'), m);
});
await test('카피 검사: 슬로건에 할인·이벤트는 오류, 주의어 목록은 비어서 시작', () => {
  const r = CS.check('bs_slogan', { pc: '11월 할인 이벤트', mo: '홈페이지' }, {});
  ok(msgs(r).some((m) => m.startsWith('err:슬로건에 이벤트·할인')), msgs(r).join(' / '));
  eq(DEFAULT_SETTINGS.rules.copy.caution, '');
});
const PL_HTML = `<div class="nad_area" id="power_link_body"><ul class="lst_type">
<li class="lst js-hover-item type_img ext_desc" num=""><div class="inner"><div class="url_area"><span class="site">테스트화재</span><a class="lnk_url">direct.test.com</a></div><a class="lnk_head"><span class="lnk_tit">테스트화재 다이렉트 <strong class='hl'>운전자보험</strong></span> <span class="lnk_tit">월 9,000원부터</span></a><div class="desc_area"><a class="link_desc">형사합의금 &amp; 변호사비 <strong class='hl'>보장</strong></a></div><a class="link_ext_desc ext_sale"><span class="prefix_ext">할인</span><span class="title_ext">자동차 고객 5% 할인</span></a><ul class="lst_link"><li class="item"><a class="link">보험료계산</a></li><li class="item"><a class="link">가입하기</a></li></ul></div></li>
<li class="lst js-hover-item type_subtitle" num=""><div class="inner"><span class="site">다른보험</span><a class="lnk_url">other.com</a><a class="lnk_head"><span class="lnk_tit">다른보험 공식</span></a><div class="desc_area"><a class="link_desc">설명 문구</a></div></div></li>
</ul></div><section class="next"></section>`;
await test('경쟁 광고 읽기: 사이트 이름 · 제목 여러 개 · 설명 · 홍보문구(말머리) · 서브링크', () => {
  const ads = CORE.parsePowerlinks(PL_HTML);
  eq(ads.length, 2);
  eq(ads[0].site, '테스트화재'); eq(ads[0].url, 'direct.test.com');
  eq(ads[0].titles, ['테스트화재 다이렉트 운전자보험', '월 9,000원부터']);
  eq(ads[0].desc, '형사합의금 & 변호사비 보장');
  eq(ads[0].promo, { prefix: '할인', text: '자동차 고객 5% 할인' });
  eq(ads[0].sublinks, ['보험료계산', '가입하기']);
  eq(ads[1].promo, null);
  eq(CORE.parsePowerlinks('<html>광고 없음</html>'), []);
});
await test('AI 요청문: 규격·규칙·경쟁 광고·제외 카피가 들어가고, 다시 쓰기는 id 유지', () => {
  const q = CORE.copyGenerateRequest({ format: 'bs_mo_basic', angles: ['질문형', '가격·혜택'], perAngle: 2, competitors: CORE.parsePowerlinks(PL_HTML), rejected: ['뺀 카피'], caution: ['무료'], brand: { name: '테스트화재', facts: '상품권 3만원' } });
  eq(q.total, 4); eq(q.countKey, 'desc2');
  for (const s of ['메인타이틀', '1~14자', '테스트화재 다이렉트 운전자보험', '뺀 카피', '사용자 주의어): 무료', '상품권 3만원', '질문형']) ok(q.prompt.includes(s), '빠짐: ' + s);
  const r = CORE.copyGenerateRequest({ format: 'pl_ad', rewrite: { instruction: '더 짧게', items: [{ id: 'x1', angle: '질문형', fields: { title: 'a', desc: 'b' } }] } });
  ok(r.prompt.includes('id=x1') && r.prompt.includes('더 짧게') && r.schema.items.required.includes('id'), r.prompt.slice(-300));
  eq(CORE.cleanCopyItems([{ angle: '질문형', title: ' 제목  하나 ', desc: '설명', extra: 1 }, { angle: 'x' }], 'pl_ad'), [{ id: undefined, angle: '질문형', why: '', f: { title: '제목 하나', desc: '설명' } }]);
});// ---------------------------------------------------------------- 3-2. 구글 모드 (무료 방식): 키워드 플래너 CSV · 트렌드 · 유튜브
const GC = await import(pathToFileURL(path.join(TMP, 'google-core.mjs')).href);
const KP_KO = '키워드 통계 2026-11-13 at 12_00_00\n2025년 11월 1일 - 2026년 10월 31일\n키워드\t통화\t월간 평균 검색량\t3개월 동안의 변화\t전년 대비 변화\t경쟁\t경쟁 색인\t페이지 상단 입찰가(낮은 범위)\t페이지 상단 입찰가(높은 범위)\t검색: 2025년 11월\t검색: 2025년 12월\n운전자보험\tKRW\t1만~10만\t0%\t0%\t높음\t100\t1,234\t5,678\t1만~10만\t1만~10만\n운전자보험 비교\tKRW\t1천~1만\t0%\t+900%\t중간\t56\t800\t2,500\t1천~1만\t1천~1만\n';
const KP_EN = 'Keyword Stats 2026-11-13 at 12_00_00\nNov 1, 2025 - Oct 31, 2026\nKeyword\tCurrency\tAvg. monthly searches\tThree month change\tYoY change\tCompetition\tCompetition (indexed value)\tTop of page bid (low range)\tTop of page bid (high range)\tSearches: Nov 2025\tSearches: Dec 2025\ncar insurance\tUSD\t100K – 1M\t0%\t0%\tHigh\t100\t12.5\t45.1\t110000\t90500\n';
await test('키워드 플래너 CSV: 한국어 화면 파일 (범위 검색량 · 입찰가 · 월별 · 경쟁)', () => {
  const p = GC.parsePlannerCsv(KP_KO);
  eq(p.rows.length, 2); eq(p.ranged, 2); eq(p.months, ['2025-11', '2025-12']);
  const r = p.rows[0];
  eq([r.keyword, r.avg, r.comp, r.compIdx, r.bidLow, r.bidHigh, r.currency], ['운전자보험', { lo: 10000, hi: 100000 }, '높음', 100, 1234, 5678, 'KRW']);
  eq(r.months[0], { ym: '2025-11', v: { lo: 10000, hi: 100000 } });
});
await test('키워드 플래너 CSV: 영어 화면 파일 (100K – 1M, 정확한 월별 값)', () => {
  const r = GC.parsePlannerCsv(KP_EN).rows[0];
  eq([r.avg, r.comp, r.bidLow, r.months[1]], [{ lo: 100000, hi: 1000000 }, '높음', 12.5, { ym: '2025-12', v: { lo: 90500, hi: 90500 } }]);
  let bad = ''; try { GC.parsePlannerCsv('그냥,파일\n1,2'); } catch (e) { bad = e.message; }
  ok(/키워드 플래너 파일이 아닌/.test(bad), bad);
});
await test('구글 트렌드: 응답 · 내보내기 CSV(추이 · 관련 검색어 · 지역) 읽기', () => {
  eq(GC.parseTrendsTimeline({ default: { timelineData: [{ time: '1762646400', formattedAxisTime: '2025. 11. 9.', value: [51] }] } }), [{ t: 1762646400000, label: '2025. 11. 9.', v: 51, partial: false }]);
  eq(GC.parseTrendsRelated({ default: { rankedList: [{ rankedKeyword: [{ query: '보람상조', formattedValue: '100' }] }, { rankedKeyword: [{ query: '상조 폐업', formattedValue: '급등' }] }] } }), { top: [{ query: '보람상조', value: '100' }], rising: [{ query: '상조 폐업', value: '급등' }] });
  const a = GC.parseTrendsCsv('카테고리: 모든 카테고리\n\n주,상조회사: (대한민국)\n2025-11-09,51\n2025-11-16,<1\n');
  eq([a.keyword, a.timeline.map((x) => x.v)], ['상조회사', [51, 1]]);
  const b = GC.parseTrendsCsv('카테고리: 모든 카테고리\n\n인기\n보람상조,100\n상조회사 순위,45\n\n급상승\n상조회사 폐업,급등\n');
  eq([b.related.top.length, b.related.rising[0].query], [2, '상조회사 폐업']);
  eq(GC.parseTrendsCsv('지역,상조회사: (2025. 11. 13. - 2026. 11. 13.)\n서울특별시,100\n제주특별자치도,0\n').regions, [{ name: '서울특별시', v: 100 }]);
});
await test('구글 트렌드 받기: 쿠키 → 429면 다시 시도 → 추이·지역 성공, 관련 검색어만 막히면 그 부분만 오류', async () => {
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-g-'));
  const seen = [];
  let exploreCalls = 0;
  const fake = async (u, o = {}) => {
    seen.push([String(u), o.headers?.Cookie || '']);
    if (String(u).includes('/trends/?')) return new Response('', { headers: { 'set-cookie': 'NID=abc; path=/' } });
    if (u.includes('/explore')) { if (++exploreCalls === 1) return new Response('busy', { status: 429 }); return new Response(")]}'\n" + JSON.stringify({ widgets: [{ id: 'TIMESERIES', token: 't1', request: {} }, { id: 'RELATED_QUERIES', token: 't2', request: {} }, { id: 'GEO_MAP', token: 't3', request: {} }] })); }
    if (u.includes('/multiline')) return new Response(")]}',\n" + JSON.stringify({ default: { timelineData: [{ time: '1', value: [10] }, { time: '2', value: [100] }] } }));
    if (u.includes('/relatedsearches')) return new Response('busy', { status: 429 });
    if (u.includes('/comparedgeo')) return new Response(")]}',\n" + JSON.stringify({ default: { geoMapData: [{ geoName: '서울특별시', value: [100], hasData: [true] }] } }));
    throw new Error('예상 못 한 주소 ' + u);
  };
  const G = GC.createGoogle({ dataDir: D, cached: (k, t, fn) => fn(), getConfig: () => ({}), fetchFn: fake, wait: async () => {} });
  const r = await G.trends('상조회사');
  eq([r.timeline.map((x) => x.v), r.regions[0].name], [[10, 100], '서울특별시']);
  ok(r.errors.length === 1 && /관련 검색어/.test(r.errors[0]) && /429/.test(r.errors[0]), JSON.stringify(r.errors));
  ok(exploreCalls === 2 && seen.some(([u, c]) => u.includes('/explore') && c.includes('NID=abc')), '쿠키를 붙여 다시 시도');
  // CSV를 넣으면 막힌 관련 검색어를 채움
  G.importTrendsCsv('상조회사', '인기\n보람상조,100\n');
  const r2 = await G.trends('상조회사');
  eq([r2.related.top[0].query, r2.relatedFrom], ['보람상조', 'csv']);
  fs.rmSync(D, { recursive: true, force: true });
});
await test('유튜브: 키가 없으면 미표시, 있으면 상위 영상 조회수', async () => {
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-g-'));
  const none = GC.createGoogle({ dataDir: D, cached: (k, t, fn) => fn(), getConfig: () => ({}) });
  eq(await none.youtube('상조'), { missing: true });
  const fake = async (u) => u.includes('/search?')
    ? new Response(JSON.stringify({ pageInfo: { totalResults: 12345 }, items: [{ id: { videoId: 'v1' }, snippet: { title: '상조 비교', channelTitle: '채널', publishedAt: '2026-10-01T00:00:00Z' } }] }))
    : new Response(JSON.stringify({ items: [{ id: 'v1', statistics: { viewCount: '9876' }, contentDetails: { duration: 'PT5M' } }] }));
  const G = GC.createGoogle({ dataDir: D, cached: (k, t, fn) => fn(), getConfig: () => ({ youtubeKey: 'k' }), fetchFn: fake });
  const r = await G.youtube('상조');
  eq([r.total, r.videos[0].views, r.videos[0].title], [12345, 9876, '상조 비교']);
  fs.rmSync(D, { recursive: true, force: true });
});// ---------------------------------------------------------------- 4. 서버 (가짜 인터넷 응답)
const realFetch = globalThis.fetch;
// 가짜 Gemini: 요청문에 '[다시 쓰기]'가 있으면 id를 돌려주고, '판정 기준'이면 판정을 돌려줌
const GEMINI_SSE = (o) => {
  const body = JSON.parse(o.body || '{}');
  const prompt = body.contents?.[0]?.parts?.[0]?.text || '';
  globalThis.__lastPrompt = prompt;
  let items;
  if (prompt.includes('[판정 기준]')) items = [{ id: 'k1', pass: true, reason: '규격과 근거 모두 맞음', risks: [] }];
  else if (prompt.includes('[다시 쓰기]')) items = [{ id: 'k1', angle: '질문형', title: '테스트 짧게', desc: '다시 쓴 설명 문구는 스무 자를 넘겨야 해요', why: '짧게' }];
  else items = [{ angle: '질문형', title: '테스트화재 운전자보험?', desc: '형사합의금 걱정이라면 보장 내용을 1분 만에 확인해 보세요', why: '궁금증' }, { angle: '질문형', title: '', desc: '' }];
  return 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(items) }] }, finishReason: 'STOP' }] }) + '\n\n';
};
const PORT = 18000 + Math.floor(Math.random() * 2000);
globalThis.fetch = async (u, o = {}) => {
  const s = String(u);
  if (s.startsWith('http://127.0.0.1:' + PORT)) return realFetch(u, o);
  if (s.includes('ac.search.naver.com')) return new Response(JSON.stringify({ items: [[['운전자보험비교', '0'], ['운전자 보험', '0'], ['운전자보험이란', '0']]] }));
  if (s.includes('suggestqueries.google.com')) return new Response(JSON.stringify(['q', ['운전자보험 가격', '운전자보험비교']]));
  if (s.includes('search.naver.com/search.naver') && s.includes('pltest')) return new Response(PL_HTML);
  if (s.includes(':batchEmbedContents')) {
    // 가짜 임베딩: '자동차'가 들어가면 같은 방향, 아니면 다른 방향
    const req = JSON.parse(o.body).requests;
    globalThis.__embSent = (globalThis.__embSent || 0) + req.length;
    return new Response(JSON.stringify({ embeddings: req.map((q) => ({ values: q.content.parts[0].text.includes('자동차') ? [1, 0.05, 0] : [0, 1, 0] })) }));
  }
  if (s.includes('generativelanguage.googleapis.com')) {
    const target = new URL(s);
    if(target.pathname==='/v1beta/models') {
      globalThis.catalogCalls=(globalThis.catalogCalls||0)+1;
      return Response.json({models:['gemini-3.8-flash','gemini-test-alt','gemini-blocked'].map(x=>({name:'models/'+x,supportedGenerationMethods:['generateContent']}))});
    }
    const prompt = JSON.parse(o.body||'{}').contents?.[0]?.parts?.[0]?.text || '';
    if(prompt.includes('allowedCodes')) {
      (globalThis.diagCalls||=[]).push({url:s,prompt});
      if(s.includes('gemini-blocked'))return new Response('{}',{status:404});
      return new Response('data: '+JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify([{code:'cpc',value:999},{code:'fabricated'},{code:'cpc'}])}]}}]})+'\n\n');
    }
    return new Response(GEMINI_SSE(o));
  }
  if (s.includes('api.searchad.naver.com')) globalThis.__adCalls = [...(globalThis.__adCalls || []), (o.method || 'GET') + ' ' + new URL(s).pathname];
  if (s.includes('api.searchad.naver.com/ncc/campaigns')) return new Response(JSON.stringify([{ nccCampaignId: 'cmp-1', name: '운전자보험_PL', campaignTp: 'WEB_SITE', status: 'ELIGIBLE', userLock: false }]));
  if (s.includes('api.searchad.naver.com/ncc/adgroups')) return new Response(JSON.stringify([{ nccAdgroupId: 'grp-1', name: '비교', status: 'ELIGIBLE' }]));
  if (s.includes('api.searchad.naver.com/ncc/keywords')) return new Response(JSON.stringify([{ nccKeywordId: 'nkw-1', keyword: '운전자보험비교', status: 'ELIGIBLE', useGroupBidAmt: true }, { nccKeywordId: 'nkw-2', keyword: '운전자보험추천', userLock: true, useGroupBidAmt: false, bidAmt: 3000 }]));
  if (s.includes('api.searchad.naver.com/stats')) {
    // 하루(since=until)면 '그날', 기간이면 '평소' 값
    const tr = JSON.parse(new URL(s).searchParams.get('timeRange') || '{}');
    if (tr.since && tr.since === tr.until) return new Response(JSON.stringify({ data: [{ id: 'nkw-1', impCnt: 400, clkCnt: 20, salesAmt: 60000, avgRnk: 1.5, ccnt: 1 }, { id: 'nkw-2', impCnt: 50, clkCnt: 2, salesAmt: 6000, avgRnk: 3, ccnt: 0 }] }));
    return new Response(JSON.stringify({ data: [{ id: 'nkw-1', impCnt: 1000, clkCnt: 40, salesAmt: 120000, ctr: 4, cpc: 3000, avgRnk: 2.1, ccnt: 3, convAmt: 0 }] }));
  }
  if (s.includes('api.searchad.naver.com/keywordstool')) {
    // 가짜 키워드 도구: 긴 힌트는 자기 자신만, '운전자보험'은 관련도 순 연관 키워드
    const h = decodeURIComponent(new URL(s).searchParams.get('hintKeywords') || '').split(',');
    const row = (k, pc, mo) => ({ relKeyword: k, monthlyPcQcCnt: pc, monthlyMobileQcCnt: mo, compIdx: '높음' });
    const list = [];
    for (const x of h) {
      if (x === '운전자보험') list.push(row('운전자보험', 9210, 28900), row('운전자보험비교', 500, 2220), row('원데이자동차보험', 1820, 23700), row('운전자보험가입시기', '< 10', 30));
      else if (x === '확인된영') list.push(row(x, '0', 0));
      else if (x === '모바일미확인') list.push(row(x, 40, null));
      else if (x === '소량검증') list.push(row(x, 120, '< 10'));
      else if (x === '검색량미반환') continue;
      else if (x === '검색량조회실패') return Response.json({ message:'격리 오류' }, { status:503 });
      else list.push(row(x, '< 10', '< 10'));
    }
    return new Response(JSON.stringify({ keywordList: list }));
  }
  if (s.endsWith('/v1/datalab/search')) {
    const b = JSON.parse(o.body);
    const month = b.timeUnit === 'month';
    const results = b.keywordGroups.map(g => {
      const d = new Date((month ? b.startDate.slice(0, 7) + '-01' : b.startDate) + 'T00:00:00Z');
      const data = [];
      let i = 0;
      while (d.toISOString().slice(0, 10) <= b.endDate) {
        if (i !== 2 && (month || g.groupName !== '일별누락' || i % 7 !== 3)) data.push({ period:d.toISOString().slice(0, 10), ratio:i === 1 ? 0 : 10 + i % 20 });
        if (month) d.setUTCMonth(d.getUTCMonth() + 1); else d.setUTCDate(d.getUTCDate() + 1);
        i++;
      }
      return { title:g.groupName, keywords:g.keywords, data };
    }).reverse(); // 요청 순서가 달라도 키워드별로 붙여야 해요.
    return Response.json({ results });
  }
  if (s.includes('/v1/search/')) return Response.json({ total:20, items:[] });
  if (s.includes('search.naver.com/search.naver')) return new Response('<html>"apiURL":"https://s.search.naver.com/p/qra/1/search.naver?query=x\\u0026a=1"</html>');
  if (s.includes('s.search.naver.com/p/qra')) return new Response(JSON.stringify({ result: { contents: [{ query: '운전자보험 필요성', badge: { text: '많이 찾는' } }] } }));
  throw new Error('테스트 중 바깥 인터넷 요청 차단: ' + s);
};
process.env.PORT = String(PORT);
const log = console.log; console.log = () => {}; // 서버 시작 문구 숨김
await import(pathToFileURL(path.join(TMP, 'server.mjs')).href);
await new Promise((r) => setTimeout(r, 300));
console.log = log;
const B = 'http://127.0.0.1:' + PORT;
const get = (p) => realFetch(B + p);
const post = (p, body, h = {}) => realFetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const raw = (p, headers) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port: PORT, path: p, headers }, (rs) => { rs.resume(); res(rs.statusCode); }); rq.on('error', () => res(0)); rq.end(); });

await test('검색량: 미설정은 비교에서 실제 0과 구분', async () => {
  const j = await (await post('/api/compare', { keywords:['확인된영'] })).json();
  eq(j.volumes[0], { keyword:'확인된영', pc:null, mo:null, total:null, unconfigured:true });
  eq(j.series, []);
});
await test('검색량: 단일 조회·AI 붙이기에서 실제 0과 부분값·소량·미반환 구분', async () => {
  const r = await post('/api/config', { adApiKey:'fake-ad', adSecret:'fake-secret', adCustomerId:'test-id', clientId:'fake-client', clientSecret:'fake-open', openProvider:'legacy' });
  ok((await r.json()).hasOpen, '격리 트렌드 키 설정');
  const keys = ['확인된영','모바일미확인','소량검증','검색량미반환'];
  const j = (await (await post('/api/volumes', { keywords:keys })).json()).volumes;
  eq(keys.map(k => [j[k].pc, j[k].mo, j[k].total, !!j[k].moLow, !!j[k].notFound]), [[0,0,0,false,false],[40,null,null,false,false],[120,null,null,true,false],[null,null,null,false,true]]);
  const hit = await (await get('/api/analyze?keyword='+encodeURIComponent(keys[0]))).json();
  const gap = await (await get('/api/analyze?keyword='+encodeURIComponent(keys[1]))).json();
  const missing = await (await get('/api/analyze?keyword='+encodeURIComponent(keys[3]))).json();
  eq([hit.volume.total, hit.insight.grade.grade, hit.insight.saturation, gap.volume.total, gap.insight.grade, missing.volume.notFound, missing.insight], [0,'D',null,null,null,true,null]);
  ok(hit.trend.daily.some(d=>d.ratio===0) && hit.trend.daily.some(d=>d.ratio===null), '트렌드 실제 0과 누락 별도');
  eq(hit.trend.projected, null, '0 또는 누락은 검색량 환산에 사용 안 함');
});
await test('검색량: 오류와 미반환은 서로 다른 상태', async () => {
  const { volumes } = await (await post('/api/volumes', { keywords:['검색량조회실패'] })).json();
  ok(volumes.검색량조회실패.error && !volumes.검색량조회실패.notFound);
  const cmp = await (await post('/api/compare', { keywords:['검색량조회실패'] })).json();
  eq([cmp.volumes[0].total, cmp.volumes[0].error], [null,true]);
});
await test('비교: 월 실제 0·누락을 분리하고 환산 가능한 키워드만 추정', async () => {
  const j = await (await post('/api/compare', { keywords:['운전자보험','확인된영','검색량미반환'] })).json();
  eq(j.volumes.map(v => v.total), [38110,0,null]);
  eq(j.errors, {});
  eq(j.series.map(s => [s.data[1].ratio,s.data[2].ratio]), [[0,null],[0,null],[0,null]]);
  ok(j.scaled && j.series[0].scale > 0);
  eq([j.series[0].data[1].est,j.series[0].data[2].est], [0,null]);
  ok(j.series.slice(1).every(s => s.data.every(d => d.est === null)));
});
await test('검색량 UI: 합계·0 필터·자동 탈락·기존 저장 자료와 내보내기', () => {
  const u={window:{},document:{}};
  for(const f of ['vol.js','review.js','ai-data.js']) {
    if(f==='ai-data.js') u.Vol=u.window.Vol;
    vm.runInNewContext(fs.readFileSync(path.join(TMP,'public',f),'utf8'),u);
  }
  const { Vol, volGate, AiData }=u.window;
  const zero={pc:0,mo:0}, partial={pc:40,mo:null,total:40}, absent={pc:0,mo:0,notFound:true}, low={pc:0,mo:null,moLow:true};
  eq([Vol.out(zero),Vol.out(partial),Vol.out(absent),Vol.out(low),Vol.out({pc:0,pcLow:true,mo:10}),Vol.out({pc:5,pcLow:true,mo:10})], [0,'','','<10','','10~19']);
  eq([zero,partial,absent,low].map(r=>Vol.matches(r,null,0)), [true,false,false,false]);
  eq(Vol.summarize([zero,partial,absent,low]),{label:'0~9',knownCount:2,unknownCount:2});
  eq([zero,partial,absent,low].map(r=>volGate(Vol.bounds(r),5,'낮음',{pass:true,reason:'관련 있음'},Vol.status(r)).pass), [false,true,true,true]);
  eq([zero,partial,absent,low].map(r=>AiData.belowCut(r,5)),[true,false,false,false]);
  ok(AiData.belowCut(low,10));
});

await test('서버: 화면(index.html) 열림', async () => eq((await get('/')).status, 200));
await test('서버: 버전 확인 (/api/version)', async () => { const v = await (await get('/api/version')).json(); ok(v.boot && v.now && v.stale === false, JSON.stringify(v)); });
await test('보안: 다른 사이트에서 온 설정 변경 차단', async () => eq((await post('/api/config', { cliPaths: { agy: 'C:/evil.exe' } }, { Origin: 'https://evil.example' })).status, 403));
await test('보안: 다른 사이트 폼(text/plain) 요청 차단', async () => eq((await realFetch(B + '/api/settings', { method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: 'https://evil.example' }, body: '{}' })).status, 403));
await test('보안: cross-site 표시된 요청 차단', async () => eq((await post('/api/github', {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403));
await test('보안: 다른 도메인 이름(Host)으로 들어온 요청 차단', async () => eq(await raw('/api/config', { Host: 'evil.example:' + PORT }), 403));
await test('보안: 분석기 화면(localhost)에서 온 요청은 허용', async () => eq((await post('/api/settings', { settings: {} }, { Origin: 'http://localhost:' + PORT })).status, 200));
await test('보안: 폴더 밖 파일 읽기 차단 (../config.json)', async () => { const st = await raw('/..%2fconfig.json'); ok(st === 404 || st === 400, '상태 ' + st); });
await test('서버: 25MB 넘는 요청은 413', async () => eq((await post('/api/settings', '{"a":"' + 'x'.repeat(26 * 1024 * 1024) + '"}')).status, 413));
await test('서버: JSON이 아닌 요청은 400', async () => eq((await post('/api/settings', '{bad')).status, 400));
await test('서버: start.bat 루프 없이 다시 시작 요청하면 안내만', async () => { const j = await (await post('/api/restart', {})).json(); eq(j.ok, false); });
await test('자주 쓰는 URL 등록: 같은 이름은 덮어쓰지 않고 주소 원문을 보존', async () => {
  const upper='https://example.invalid/Event?k=AB,1', lower='https://example.invalid/event?k=ab,1';
  const add = (name,urls) => post('/api/url-book',{op:'register',name,urls});
  const first = await (await add('내 PC 광고',[upper])).json();
  ok(first.added); eq(first.items[0].urls,[upper]);
  eq((await add('  내  PC 광고  ',[lower])).status,409);
  const distinct = await (await add('다른 URL',[lower])).json();
  ok(distinct.added); eq(distinct.items.map(x=>x.urls),[[upper],[lower]]);
  const duplicate = await (await add('같은 주소',[upper])).json();
  eq(duplicate.dup,'내 PC 광고');
  eq((await add('',[upper])).status,400);
  eq((await add('지원하지 않는 주소',['ftp://example.invalid/path'])).status,400);
  const concurrent=await Promise.all([add('동시 등록',['https://test-one.invalid/']),add('동시 등록',['https://test-two.invalid/'])]);
  eq(concurrent.map(r=>r.status).sort(),[200,409]);
  const book=await (await get('/api/url-book')).json();
  eq(book.items.length,3); eq(book.items.find(x=>x.id===first.added).urls,[upper]);
});
await test('자동완성: 네이버 관련·자동완성·구글을 합치고 띄어쓰기만 다른 것·원래 키워드는 하나로', async () => {
  const j = await (await get('/api/suggest?keyword=' + encodeURIComponent('운전자보험'))).json();
  eq(j.related.map((x) => x.keyword), ['운전자보험 필요성']);
  const all = j.all.map((x) => x.keyword);
  eq(all, ['운전자보험 필요성', '운전자보험비교', '운전자보험이란', '운전자보험 가격']);
  eq(j.all.find((x) => x.keyword === '운전자보험비교').src, ['네이버 자동완성', '구글 자동완성']);
});
await test('중복 검사: 붙여넣기 목록 추가는 기존 목록을 보존하고 동시 추가도 유지', async () => {
  const keep = {id:'orig',name:'기존',keywords:['보험'],addedAt:1};
  eq((await post('/api/sources/append', keep)).status, 200);
  const item = {id:'paste-test',name:'텍스트 목록',keywords:[' 카드발급 ', '카드발급', '', '카드 신청']};
  const pair = await Promise.all([post('/api/sources/append', item), post('/api/sources/append', {...item,id:'paste-second'})]);
  eq(pair.map(r=>r.status),[200,200]);
  const saved = (await (await get('/api/sources')).json()).sources;
  eq(saved[0],keep); eq(saved.length,3);
  eq(saved.find(x=>x.id===item.id).keywords,['카드발급','카드 신청']);
  eq((await post('/api/sources/append', item)).status,409);
  eq((await post('/api/sources/append', {...item,id:'bad-test',keywords:[' ',null]})).status,400);
  eq((await (await get('/api/sources')).json()).sources,saved);
});

await test('기존 목록: 오래된 창은 다른 ID를 덮어쓰지 않고 같은 ID의 변경을 감지한다', async () => {
  const before=(await (await get('/api/sources')).json()).sources;
  const original=before.find(s=>s.id==='orig');
  const append=await Promise.all([
    post('/api/sources/append',{id:'concurrent-add',name:'다른 창',keywords:['추가키워드']}),
    post('/api/sources/rename',{id:original.id,name:'기존 수정',expectedName:original.name}),
  ]);
  eq(append.map(r=>r.status),[200,200]);
  eq((await post('/api/sources',{sources:before})).status,405);
  eq((await post('/api/sources/delete',{id:original.id,expectedName:original.name})).status,409);
  eq((await post('/api/sources/rename',{id:'no-item',name:'수정',expectedName:'없음'})).status,404);
  eq((await post('/api/sources/delete',{id:original.id,expectedName:'기존 수정'})).status,200);
  const after=(await (await get('/api/sources')).json()).sources;
  eq(after.filter(s=>s.id!=='concurrent-add'),before.filter(s=>s.id!==original.id));
  eq(after.find(s=>s.id==='concurrent-add').keywords,['추가키워드']);
});

await test('설정 저장·읽기 (임시 폴더 안에서만)', async () => {
  const s = (await (await get('/api/settings')).json()).settings;
  s.ui.zoom = 110;
  eq((await post('/api/settings', { settings: s })).status, 200);
  eq((await (await get('/api/settings')).json()).settings.ui.zoom, 110);
  ok(fs.existsSync(path.join(TMP, 'data', 'settings.json')), '임시 폴더에 저장');
});

await test('경쟁 광고: /api/copy/competitors 가 검색 결과의 파워링크를 돌려줌', async () => {
  const j = await (await get('/api/copy/competitors?keyword=pltest')).json();
  eq(j.ads.map((a) => a.site), ['테스트화재', '다른보험']);
});
await test('카피 탭 저장소: 저장·목록·불러오기·이름만 바꾸기·삭제 (임시 폴더 안에서만)', async () => {
  const H = { Origin: 'http://localhost:' + PORT };
  eq((await post('/api/copy-projects', { doc: { id: 'ct1', name: '테스트', form: { format: 'pl_ad' }, items: [{ id: 'i1', status: 'pick' }, { id: 'i2', status: 'cand' }] } }, H)).status, 200);
  const list = (await (await get('/api/copy-projects')).json()).list;
  eq([list[0].id, list[0].count, list[0].picked, list[0].format], ['ct1', 2, 1, 'pl_ad']);
  eq((await (await get('/api/copy-projects?id=ct1')).json()).doc.items.length, 2);
  const m = (await (await post('/api/copy-projects', { doc: { id: 'ct1', name: '새 이름', pinned: true }, metaOnly: true }, H)).json()).meta;
  eq([m.name, m.pinned, m.count], ['새 이름', true, 2]);
  eq((await get('/api/copy-projects?id=..%2Fconfig')).status, 400);
  eq((await post('/api/copy-projects', { delete: 'ct1' }, H)).status, 200);
  eq((await get('/api/copy-projects?id=ct1')).status, 404);
  ok(fs.existsSync(path.join(TMP, 'data', 'copy-projects')), '임시 폴더에 저장');
});
await test('광고 목업 저장소: 저장 · 다른 사이트에서 온 저장은 차단', async () => {
  const j = await (await post('/api/ad-mock', { doc: { id: 'mt1', name: 'PL', type: 'pl', groups: [{ id: 'g1' }, { id: 'g2' }] } }, { Origin: 'http://localhost:' + PORT })).json();
  eq([j.meta.type, j.meta.groups], ['pl', 2]);
  eq((await post('/api/ad-mock', { doc: { id: 'mt1' } }, { Origin: 'https://evil.example' })).status, 403);
});
await test('목업 이미지 저장소: 참조형 미리보기 저장·중복 제거·복원, 예전 Data URL과 공존', async () => {
  const preview = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1u4AAAAASUVORK5CYII=';
  const route = '/api/ad-mock/image';
  const local = { Origin: 'http://localhost:' + PORT };
  const r = await post(route, {preview}, local); eq(r.status, 200);
  const { src } = await r.json(); ok(/^\/api\/ad-mock\/image\?id=[a-f0-9]{64}\.png$/.test(src));
  eq((await (await post(route, {preview}, local)).json()).src, src);
  const image = await get(src); eq(image.headers.get('content-type'), 'image/png');
  eq(Buffer.from(await image.arrayBuffer()).toString('base64'), preview.split(',')[1]);
  eq((await post(route, {preview}, {Origin:'https://evil.example'})).status, 403);
  eq((await post(route, {preview:'data:image/svg+xml;base64,PHN2Zz4='}, local)).status, 400);
  eq((await post(route, {preview:'data:image/png;base64,PHN2Zz4='}, local)).status, 400);
  eq((await get(route+'?id=../index.json')).status, 400);
  const doc = { id:'image-test', name:'이미지', type:'bs', groups:[{v:{mainImg:{src, bytes:36_000_000},logo:{src:preview}}}] };
  eq((await post('/api/ad-mock', {doc}, local)).status, 200);
  const loaded = (await (await get('/api/ad-mock?id='+doc.id)).json()).doc;
  eq(loaded.groups[0].v.mainImg.src, src); eq(loaded.groups[0].v.logo.src, preview);
});
await test('목업 이미지: 미리보기 저장과 복원, 중복 제거, 예전 Data URL과 공존', async () => {
  const preview = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1u4AAAAASUVORK5CYII=';
  const route = '/api/ad-mock/image';
  const local = { Origin: 'http://localhost:' + PORT };
  const r = await post(route, {preview}, local); eq(r.status, 200);
  const { src } = await r.json(); ok(/^\/api\/ad-mock\/image\?id=[a-f0-9]{64}\.png$/.test(src));
  eq((await (await post(route, {preview}, local)).json()).src, src);
  const image = await get(src); eq(image.headers.get('content-type'), 'image/png');
  eq(Buffer.from(await image.arrayBuffer()).toString('base64'), preview.split(',')[1]);
  eq((await post(route, {preview}, {Origin:'https://evil.example'})).status, 403);
  eq((await post(route, {preview:'data:image/svg+xml;base64,PHN2Zz4='}, local)).status, 400);
  eq((await post(route, {preview:'data:image/png;base64,PHN2Zz4='}, local)).status, 400);
  eq((await get(route+'?id=../index.json')).status, 400);
  const doc = { id:'image-test', name:'이미지', type:'bs', groups:[{v:{mainImg:{src, bytes:36_000_000},logo:{src:preview}}}] };
  eq((await post('/api/ad-mock', {doc}, local)).status, 200);
  const loaded = (await (await get('/api/ad-mock?id='+doc.id)).json()).doc;
  eq(loaded.groups[0].v.mainImg.src, src); eq(loaded.groups[0].v.logo.src, preview);
});
// 광고 목업은 실제 브라우저와 같은 렌더러/검수 함수를 실행하되 마운트는 하지 않아요.
const mkWin = { CopySpec: CS };
vm.runInNewContext(fs.readFileSync(path.join(TMP, 'public', 'pl-mock-registration.js'), 'utf8'), { window: mkWin, URL });
const RG = mkWin.PLMockRegistration;
const mkJs = fs.readFileSync(path.join(TMP, 'public', 'admock.js'), 'utf8');
const mkInit = mkJs.lastIndexOf('  mount();');
if (mkInit < 0) throw new Error('광고 목업 테스트 진입점 없음');
vm.runInNewContext(mkJs.slice(0, mkInit) + '  Object.assign(window.__MOCK, { myAd, plLimit, defaults, setBSTemplate, bsValues, checkExt, formHTML, extAppearance, previewClass });\n})();', {
  window: mkWin, document: { createElement: () => ({}), head: { appendChild() {} } }, MutationObserver: class {},
  esc: s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])),
});
const MK = mkWin.__MOCK;
const im = (w, h, tag = 'test') => ({ src: 'data:image/png;base64,' + tag, w, h, mime: 'image/png', bytes: 100 });
const mkAd = { type: 'single', site: '테스트', dispUrl: 'example.com', titles: ['테스트 보험'], descs: ['첫 번째 공식 광고 문구 비교 검증입니다'], tags: [] };
await test('목업 파워링크: 기기별 확장 노출, 이미지 유형 교체, 기본 소재만, 반응형 제외', () => {
  const ext = [
    { kind:'addtitle', text:'추가 제목' }, { kind:'adddesc', text:'추가 설명' }, { kind:'phone' }, { kind:'reserve' }, { kind:'calc' }, { kind:'talk' },
    { kind:'imgsub', links:[{ name:'이미지링크', img:im(214,214) }] }, { kind:'plimg', img:im(640,640) },
    { kind:'sublink', links:[{name:'첫 목록'}] }, { kind:'sublink', links:[{name:'둘째 목록'}] },
  ].map(x => ({ ...x, on:true }));
  const g = { ext };
  const mo = MK.myAd(g, mkAd, { dev:'mo', combo:0 });
  eq(mo.actions.map(x=>x.kind), ['phone','reserve','calc','talk']);
  ok(mo.isubs && !mo.image && mo.sublinks[0] === '첫 목록');
  const moHtml = MK.plItem(mo, '보험', 'mo');
  ok(moHtml.indexOf('class="subs') < moHtml.indexOf('class="isubs') && moHtml.includes('이미지링크'));
  const pc = MK.myAd(g, mkAd, { dev:'pc', combo:0 });
  eq(pc.actions.map(x=>x.kind), ['talk']);
  const next = MK.myAd(g, mkAd, { dev:'mo', combo:1 });
  ok(next.image && !next.isubs && next.sublinks[0] === '둘째 목록');
  eq(next.actions.map(x=>x.kind), ['reserve','talk']);
  const imageHtml = MK.plItem(next, '보험', 'mo');
  ok(imageHtml.indexOf('class="tit"') < imageHtml.indexOf('class="pl-desc-row"') && imageHtml.indexOf('class="pl-desc-row"') < imageHtml.indexOf('th plimg'));
  ok(!MK.myAd(g, mkAd, { dev:'mo', baseOnly:true }).actions.length);
  const resp = MK.myAd(g, { ...mkAd, type:'resp', titles:['제목1','제목2','제목3'], descs:['설명1','설명2'] });
  ok(!resp.titles.includes('추가 제목') && !resp.desc.includes('추가 설명'));
  eq([MK.plLimit('pc'), MK.plLimit('mo')], [10,5]);
});
await test('목업 파워링크: 홍보종류 6개 모양·이전 선택지·확장 소재 즉시 미리보기', () => {
  const rows = [['선택 안 함','default','blue'],['할인','sale','red'],['사은품','gift','red'],['추가선물증정','gift-more','red'],['이벤트','event','red'],['신상품','new','blue']];
  eq(CS.PL_PROMO_TYPES, rows.map(r=>r[0]));
  for (const [prefix, kind, tone] of rows) {
    const promo = { prefix, text:'기존 내용 <검사>' };
    for (const dev of ['pc','mo']) {
      const html = MK.plItem({promo}, '', dev);
      ok(html.includes(`class="promo ${tone}" data-promo="${kind}"`) && html.includes('<svg class="promo-ic"'));
      ok(html.includes('기존 내용 &lt;검사&gt;') && html.includes('<b class="pf">') === (kind!=='default'));
    }
    ok(MK.extAppearance({kind:'promo',...promo}).includes(`data-promo="${kind}"`));
  }
  const old = {prefix:'추가할인',text:'예전 카피'};
  ok(MK.plItem({promo:old},'', 'pc').includes('<b class="pf">할인</b>')); eq(old.prefix,'추가할인');
  const unknown = MK.plItem({promo:{prefix:'<이전 태그>',text:'문구'}},'', 'pc');
  ok(unknown.includes('data-promo="unverified"') && unknown.includes('&lt;이전 태그&gt;') && !unknown.includes('promo-ic'));
  for (const k of ['phone','calc','reserve']) ok(MK.extAppearance({kind:k}).includes(`data-action="${k}"><svg`) && MK.extAppearance({kind:k}).includes('모바일 전용'));
  ok(MK.extAppearance({kind:'talk'}).includes('promo talk') && !MK.extAppearance({kind:'web'}));
  const g = { ext:[{kind:'promo',on:true,prefix:'이벤트',text:'광고 카피'},{kind:'talk',on:true}] };
  ok(MK.plItem(MK.myAd(g,mkAd,{combo:0}),'','pc').includes('data-promo="event"'));
  const alt = MK.plItem(MK.myAd(g,mkAd,{combo:1}),'','pc');
  ok(alt.includes('promo talk') && !alt.includes('data-promo=') && !alt.includes('data-action="talk"'));
  g.ext.push({kind:'promo',on:true,prefix:'신상품',text:'두 번째 문구'});
  eq([0,1,2,3].map(combo=>MK.myAd(g,mkAd,{combo}).promo?.prefix||''), ['이벤트','신상품','','이벤트']);
});
await test('파워링크 등록: 그룹 표시 URL·PC/모바일 연결 URL 분리와 과거 데이터 보존', () => {
  const legacy={...mkAd,id:'old',tags:['기존태그'],favicon:im(80,80),extra:{v:1}};
  const before=JSON.stringify(legacy);
  eq(RG.landing({ads:[legacy]},legacy,'pc'),'');
  eq(RG.profile({ads:[legacy]},legacy).pc,'example.com');
  const plChannel={site:'테스트',pc:'https://example.com',mo:'https://m.example.com'};
  const g={ads:[legacy],plChannel,ext:[]};
  const fresh={...legacy,landing:{mo:'https://m.example.com/a?p=x%20y'}};
  eq(RG.landing(g,fresh,'pc'),plChannel.pc);
  eq(RG.landing(g,fresh,'mo'),'https://m.example.com/a?p=x%20y');
  eq(RG.landing(g,{...fresh,landing:{pc:''}},'pc'),'');
  ok(RG.parsedUrl('https://m.example.com/a?p=one%20two'));
  ok(!RG.parsedUrl('https://m.example.com/a?p=one two') && !RG.parsedUrl('javascript:alert(1)'));
  eq(RG.stitchUrl('https://','http://example.com?a=1%202'),'http://example.com?a=1%202');
  eq(MK.myAd(g,fresh,{dev:'mo'}).url,plChannel.mo);
  ok(!MK.checkAd(fresh,g).some(i=>i.level==='err'));
  eq(JSON.stringify(legacy),before);
});
await test('파워링크 등록: 신규 소재/핀/키워드삽입 수량, 확장 링크와 일정 조건', () => {
  const valid={plChannel:{site:'테스트',pc:'https://example.com'},ext:[],ads:[]};
  const resp={...mkAd,type:'resp',titles:['테스트 보험','모바일 가입','보장 비교'],descs:[mkAd.descs[0],mkAd.descs[0]],pins:{titles:[3,1],descs:[2,1]}};
  eq(MK.myAd(valid,resp,{combo:2}).titles,['모바일 가입','보장 비교','테스트 보험']);
  const t='{키워드:보험} 테스트';
  eq(RG.assetText(t,'치아보험',RG.title),'치아보험 테스트');
  eq(RG.assetText(t,'가나다라마바사아자차카타파하가나다라',RG.title),'보험 테스트');
  ok(RG.assetIssues('{키워드:}', 'title', '제목', RG.title, {}, true).some(x=>x.level==='err'));
  ok(RG.assetIssues(t+t,'title','제목',RG.title,{},true).some(x=>x.msg.includes('1회')));
  ok(RG.cap({ads:[1,2,3].map(i=>({id:i,type:'resp'}))},'resp').includes('3개'));
  eq(Object.keys(RG.EXT).length,14);
  eq(RG.EXT.adddesc.max,45);
  const x={id:'xs',kind:'sublink',links:[1,2,3].map(i=>({name:'링크'+i,url:'https://example.com/'+i})),on:true};
  eq(MK.checkExt(x,valid),[]);
  x.links[0].url='';
  eq(MK.checkExt(x,valid),[], 'URL 없어도 제한 없음');
  x.links[0].name='가나다라마바사';
  ok(MK.checkExt(x,valid).some(i=>i.msg.includes('최대 6자')), '글자 수 제한만 유지');
  const s={...RG.emptySchedule(),mode:'custom',period:'custom',days:{1:{on:true,start:'10:00',end:'09:00'}},start:'2026-12-09',end:'2026-12-08'};
  eq(RG.scheduleIssues(s).length,2);
  eq(MK.checkExt({id:'c1',kind:'phone'},valid),[], '연동 제한 없음');
  eq(MK.checkAd({...mkAd,site:'',dispUrl:'',titles:['최고 1위 제목★'],descs:['짧음']},valid),[], '글자 수 외 제한 없음');
  ok(MK.checkAd({...mkAd,titles:['가나다라마바사아자차카타파하가나']},valid).some(i=>i.msg.includes('최대 15자')));
});
await test('파워링크 등록: JSON 저장 왕복에서 새 값과 이전 이미지·태그를 함께 보존', async () => {
  const doc={id:'test-mock-pl-register',type:'pl',name:'검증',groups:[{ id:'g',plChannel:{site:'테스트',pc:'https://example.com',mo:'https://m.example.com'}, ads:[{...mkAd,id:'a',tags:['보존'],favicon:im(80,80),landing:{mo:'https://m.example.com/e?x=1%202'},pins:{titles:[2]},review:{note:'로컬',requested:true},localDraft:true}],ext:[{id:'s',kind:'sublink',links:[{name:'링크',url:'https://example.com/p'}],schedule:{...RG.emptySchedule(),period:'custom',start:'2026-12-09',end:'2026-12-10'}}]}]};
  eq((await post('/api/ad-mock',{doc},{Origin:'http://localhost:'+PORT})).status,200);
  const reloaded=(await (await get('/api/ad-mock?id='+doc.id)).json()).doc;
  eq(reloaded.groups,doc.groups);
});
await test('목업 브랜드검색: 옛 캠페인 템플릿 왕복 시 이미지·문구·알 수 없는 필드 보존', () => {
  const old = { brandName:'기존상호', mainType:'리스팅', ltitle:'기존 리스팅', mainImg:im(208,208), thumbs3:[{img:im(240,240), text:'폰'}], legal:'기존 고지', extra:{ x:1 } };
  const g = { tpl:'mo_light', v:old };
  MK.setBSTemplate(g, 'mo_wide');
  g.v.wideImg = im(1464,548,'wide'); g.v.heroButtons[0].text = '와이드';
  MK.setBSTemplate(g, 'mo_light');
  eq(g.v.ltitle, old.ltitle); eq(g.v.mainImg, old.mainImg); eq(g.v.thumbs3[0].img, old.thumbs3[0].img);
  eq(g.v.extra, old.extra); eq(g.v.legal, old.legal); eq(g.v.brandName, old.brandName);
  ok(!g.tplDrafts.mo_light && g.tplDrafts.mo_wide.wideImg.src.endsWith('wide'));
  MK.setBSTemplate(g, 'mo_wide'); eq(g.v.heroButtons[0].text, '와이드');
  ok(!g.tplDrafts.mo_wide && g.tplDrafts.mo_light.thumbs3[0].img);
  eq(MK.bsValues('pc_premium',{brandColor:'#204060'}).colorMode, '사용');
});
await test('목업 브랜드검색: 7개 유형과 서브 콘텐츠 선택, 이미지/탭 전환, 제작형 자체 문구', () => {
  const bs = Object.entries(MK.TPL).filter(([key]) => key !== 'np_mobile');
  eq(bs.length, 7);
  for (const [tpl, t] of bs) {
    const v = MK.defaults(t.fields);
    for (const subtype of t.fields.find(f=>f.key === 'subType').options) {
      v.subType = subtype;
      ok(MK.bsBlock(tpl,v).includes('bs-home') && MK.bsBlock(tpl,v).includes('class="adm"'), tpl + ' ' + subtype);
      ok(Array.isArray(MK.checkBS({tpl,v})), tpl + ' ' + subtype);
    }
  }
  const v = MK.defaults(MK.TPL.pc_premium.fields);
  v.subType = '탭'; v.pcTabs[1].layout = '5구 섬네일'; v.pcTabs[1].sub5[0].text = '두번째 탭';
  ok(MK.bsBlock('pc_premium',v,{tab:1}).includes('두번째 탭'));
  ok(!MK.bsBlock('pc_premium',v,{tab:0}).includes('두번째 탭'));
  v.slides.push({title1:'두 번째 이미지',img:im(1340,600,'slide2')});
  ok(MK.bsBlock('pc_premium',v,{slide:1}).includes('두 번째 이미지'));
  v.heroMode = '제작형';
  ok(!MK.bsBlock('pc_premium',v,{slide:1}).includes('두 번째 이미지'));
  ok(!MK.checkBS({tpl:'pc_premium',v}).some(x=>x.msg.includes('지금 1줄')));
  const m = MK.defaults(MK.TPL.mo_story.fields);
  m.subType = '3구 섬네일';
  m.thumbs3.forEach((x,i)=>{x.img=im(240,240,'a'+i); x.imgAlt=im(240,240,'b'+i);});
  ok(MK.bsBlock('mo_story',m,{thumb:1}).includes('base64,b0'));
  m.thumbs3[0].imgAlt = null;
  eq(MK.checkBS({tpl:'mo_story',v:m}),[], '전환 이미지 일부만 넣어도 제한 없음');
});
await test('목업 브랜드검색: 글자 수만 제한(이미지 크기·색·URL 제한 없음), PC 탭 12자·폼 분기', () => {
  const w = MK.defaults(MK.TPL.mo_wide.fields);
  w.wideImg = im(1464,549); w.heroButtons[0].text = '가나다라마바사아';
  const issues = MK.checkBS({tpl:'mo_wide',v:w});
  ok(!issues.some(x=>x.msg.includes('px')) && issues.some(x=>x.msg.includes('최대 7자')));
  ok(!issues.some(x=>x.msg.includes('로고나 브랜드명')));
  const p = MK.defaults(MK.TPL.pc_premium.fields);
  p.subType = '탭'; p.pcTabs[0].name = '가나다라마바사아자차카타파';
  ok(MK.checkBS({tpl:'pc_premium',v:p}).some(x=>x.msg.includes('탭 이름') && x.msg.includes('최대 12자')));
  const h = MK.formHTML(MK.TPL.pc_premium.fields,p,'',p);
  ok(h.includes('pcTabs.0.sub2.0.img') && !h.includes('pcTabs.0.sub5.0.img'));
});
await test('목업 브랜드검색: 말머리 선택에 따라 기기별 아이콘 5종 및 색·끔 표시', () => {
  const rows = [['새소식','notice','blue'],['기획전','exhibit','blue'],['이벤트','event','blue'],['할인','sale','red'],['핫딜','hot','red']];
  eq(CS.NEWS_PREFIX, rows.map(r=>r[0]));
  for (const tpl of Object.keys(MK.TPL).filter(key => key !== 'np_mobile')) {
    const icons = new Set();
    for (const [newsPrefix,key,tone] of rows) {
      const html = MK.bsBlock(tpl,{newsPrefix,newsText:'원래 브랜드소식'});
      ok(html.includes(`class="bs-news ${tone}" data-news="${key}"`) && html.includes('원래 브랜드소식'));
      const badge = html.match(/<svg class="bs-news-ic".*?<\/svg>/)?.[0]; ok(badge); icons.add(badge);
    }
    eq(icons.size,5);
    ok(!MK.bsBlock(tpl,{newsPrefix:'사용 안 함',newsText:'보관된 내용'}).includes('data-news='));
  }
  const mini=MK.miniPreview('bs_news',{prefix:'핫딜',pc:'PC 문구',mo:'모바일 문구'});
  eq((mini.match(/data-news="hot"/g)||[]).length,2);
});
await test('신제품 목업: 모바일 3가지 소재 유형, URL 입력/검사 제거, 글자 수 확인, 전환 장면', () => {
  const tpl='np_mobile', spec=MK.TPL[tpl];
  eq(spec.dev,'mo');
  ok(!spec.fields.some(f=>f.t==='url'), '신제품 목업 폼에 URL 필드 없음');
  const v={...MK.defaults(spec.fields),title:'새 제품',release:'2026-12-01',mainImg:im(228,228,'np1'),mainImg2:im(228,228,'np2'),mainImg3:im(228,228,'np3'),poster:im(480,270,'poster')};
  ok(MK.bsBlock(tpl,v).includes('2026.12 출시') && MK.bsBlock(tpl,v).includes('base64,np1'));
  eq(MK.checkBS({tpl,v}),[]);
  v.npMode='이미지 3개 (전환효과)';
  ok(MK.bsBlock(tpl,v,{slide:2}).includes('base64,np3') && !MK.bsBlock(tpl,v,{slide:2}).includes('base64,np1'));
  v.npMode='동영상형 (정지 화면)'; v.mainImgUrl='javascript:alert(1)';
  ok(MK.bsBlock(tpl,v,{thumb:1}).includes('base64,poster') && MK.bsBlock(tpl,v).includes('np-play'));
  eq(MK.checkBS({tpl,v}),[], 'URL 제한 없음');
  v.title='가나다라마바사아자차카타파';
  ok(MK.checkBS({tpl,v}).some(x=>x.msg.includes('최대 12자')), '글자 수 제한만 유지');
});
await test('목업 브랜드검색: 모바일 베이직만 415px 폭을 쓰고 한 줄 제목의 원문과 14자 규격을 유지', () => {
  const main = '테스트사 다이렉트 치아보험';
  const g = { tpl: 'mo_light', v: { mainType: '베이직', main } };
  eq(main.length, 14);
  eq(MK.previewClass('mo', g), 'nvm mo bs-basic-frame');
  ok(MK.MOCK_CSS.includes('.nvm.mo.bs-basic-frame{width:415px}'));
  eq(MK.previewClass('mo', { tpl: 'mo_light', v: { mainType: '리스팅' } }), 'nvm mo');
  eq(MK.previewClass('mo', { tpl: 'mo_story' }), 'nvm mo');
  eq(MK.previewClass('mo'), 'nvm mo');
  eq(MK.previewClass('pc', g), 'nvm');
  ok(MK.bsBlock(g.tpl, g.v).includes('<div class="mo-t">' + main + '</div>'));
  const badTitle = v => MK.checkBS({ ...g, v }).some(i => i.level === 'err' && i.msg.includes('메인타이틀'));
  ok(!badTitle(g.v) && badTitle({ ...g.v, main: main + '가' }));
});
await test('목업 브랜드검색: 홈링크 형태 5종이 다르게 보이고 숨긴 입력과 기존 자동 표시를 보존', () => {
  const v = {brandName:'이전브랜드',slogan:'사용자 슬로건',logo:im(150,100,'logo')};
  const cases = [['브랜드명 + 홈페이지',false,'이전브랜드','홈페이지'],['브랜드명 + 슬로건',false,'이전브랜드','사용자 슬로건'],['로고 + 홈페이지',true,'','홈페이지'],['로고 + 슬로건',true,'','사용자 슬로건'],['로고 + 브랜드명',true,'이전브랜드','']];
  const head = (args) => MK.bsBlock('pc_light',args).match(/<div class="bs-home">(.*?)<\/div>/)?.[1];
  for (const [homeType,img,name,sl] of cases) {
    const html = head({...v,homeType}); ok(html && html.includes('base64,logo') === img);
    eq(html.match(/class="bn">([^<]+)</)?.[1]||'',name);
    eq(html.match(/class="sl">([^<]+)</)?.[1]||'',sl);
  }
  ok(head(v).includes('base64,logo') && !head(v).includes('이전브랜드') && head({...v,logo:null}).includes('이전브랜드'));
  const g={tpl:'pc_light',v:{...v,homeType:'로고 + 브랜드명'}};
  MK.setBSTemplate(g,'mo_light'); eq(g.v.homeType,'로고 + 브랜드명'); eq(g.v.slogan,v.slogan);
  const form=MK.formHTML(MK.TPL.mo_light.fields,g.v,'',g.v);
  ok(form.includes('data-p="brandName"') && !form.includes('data-p="slogan"'));
});
await test('목업 저장소: 비활성 템플릿의 이미지와 문구도 JSON 저장·복원', async () => {
  const g = { id:'g1', tpl:'mo_light', v:{ mainImg:im(208,208,'old'), main:'기존 제목', brandName:'상호' } };
  MK.setBSTemplate(g,'mo_wide'); g.v.wideImg=im(1464,548,'wide');
  const doc = { id:'test-mock-bs', type:'bs', name:'테스트', groups:[g] };
  eq((await post('/api/ad-mock',{doc},{Origin:'http://localhost:'+PORT})).status,200);
  const reloaded = (await (await get('/api/ad-mock?id=test-mock-bs')).json()).doc.groups[0];
  eq(reloaded.v.wideImg, g.v.wideImg);
  MK.setBSTemplate(reloaded,'mo_light'); eq(reloaded.v.main,'기존 제목'); ok(reloaded.v.mainImg.src.endsWith('old'));
});

const sse = async (p, body) => { const t = await (await post(p, body, { Origin: 'http://localhost:' + PORT })).text(); return t.split('\n\n').filter(Boolean).map((x) => JSON.parse(x.slice(5))); };
await test('카피 생성 스트림: 가짜 Gemini 응답 → 형식 필드만 정리, 빈 항목은 뺌, 진행률 표시', async () => {
  eq((await post('/api/config', { geminiKey: 'test-key' }, { Origin: 'http://localhost:' + PORT })).status, 200);
  const ev = await sse('/api/copy/generate-stream', { format: 'pl_ad', angles: ['질문형'], perAngle: 2, brand: { name: '테스트화재' } });
  const done = ev.at(-1);
  eq(done.type, 'done', JSON.stringify(done).slice(0, 200));
  eq(done.items.map((x) => x.f.title), ['테스트화재 운전자보험?']);
  ok(ev.some((e) => e.type === 'progress' && e.count >= 1), '진행률 이벤트');
});
await test('카피 다시 쓰기 · AI 재검증 스트림', async () => {
  const r = (await sse('/api/copy/generate-stream', { format: 'pl_ad', rewrite: { instruction: '더 짧게', items: [{ id: 'k1', angle: '질문형', fields: { title: '긴 제목', desc: '설명' } }] } })).at(-1);
  eq([r.items[0].id, r.items[0].f.title], ['k1', '테스트 짧게']);
  const v = (await sse('/api/copy/verify-stream', { format: 'pl_ad', items: [{ id: 'k1', fields: { title: 'a', desc: 'b' } }] })).at(-1);
  eq(v.results, [{ id: 'k1', pass: true, reason: '규격과 근거 모두 맞음', risks: [] }]);
});
await test('구글 모드 서버: 플래너 CSV 가져오기 · 키워드 찾기(포함된 키워드) · 자동완성(구글+유튜브) · 유튜브 미표시', async () => {
  const H = { Origin: 'http://localhost:' + PORT };
  const j = await (await post('/api/google/planner', { text: KP_KO, name: 'kp.csv' }, H)).json();
  eq([j.count, j.added, j.ranged, j.total], [2, 2, 2, 2]);
  const l = await (await get('/api/google/planner?keyword=' + encodeURIComponent('운전자보험'))).json();
  eq([l.hit.avg, l.related.map((r) => r.keyword), l.files[0].name], [{ lo: 10000, hi: 100000 }, ['운전자보험 비교'], 'kp.csv']);
  ok(fs.existsSync(path.join(TMP, 'data', 'google', 'planner.json')), '임시 폴더에 저장');
  const s = await (await get('/api/google/suggest?keyword=' + encodeURIComponent('운전자보험'))).json();
  eq(s.all, [{ keyword: '운전자보험 가격', src: ['구글', '유튜브'] }, { keyword: '운전자보험비교', src: ['구글', '유튜브'] }]);
  eq(await (await get('/api/google/youtube?keyword=x')).json(), { missing: true });
  eq((await get('/api/google/suggest')).status, 400);
  eq((await post('/api/google/planner', { clear: true }, { Origin: 'https://evil.example' })).status, 403);
});
await test('AI 생성기 + 키워드 도구: 힌트(예시·주제·핵심 단어) → 관련도 순 연관 키워드 → AI 요청문에 실제 검색량과 함께 전달', async () => {
  const H = { Origin: 'http://localhost:' + PORT };
  eq((await post('/api/config', { adApiKey: 'k', adSecret: 's', adCustomerId: '1' }, H)).status, 200);
  const j = await (await post('/api/ai/seed', { topic: '운전자보험 가입 고민', examples: [] }, H)).json();
  eq(j.hints, ['운전자보험가입고민', '운전자보험']); // 결과가 적어 핵심 단어(3글자 이상)로 한 번 더, '가입'·'고민'은 안 씀
  eq(j.list.map((x) => x.keyword), ['운전자보험가입고민', '운전자보험', '운전자보험비교', '원데이자동차보험', '운전자보험가입시기']); // 검색량 순이 아니라 키워드 도구 순서
  eq([j.list[1].total, j.match], [38110, ['운전자보험가입고민', '운전자보험']]);
  eq((await post('/api/ai/seed', { topic: '', examples: [] }, H)).status, 400);
  await sse('/api/ai/generate-stream', { topic: '운전자보험', count: 10, seeds: [{ keyword: '운전자보험', total: 38110 }, { keyword: '운전자보험비교', total: 2720 }] });
  ok(globalThis.__lastPrompt.includes('네이버 키워드 도구 연관 키워드 2개') && globalThis.__lastPrompt.includes('운전자보험비교(2720)'), '요청문에 연관 키워드·검색량');
});
await test('광고 안전장치: 읽기·예상치 호출만 허용, 켜기/끄기·입찰가·삭제 호출은 차단', async () => {
  const { adAllowed } = await import(pathToFileURL(path.join(TMP, 'ad-guard.mjs')).href);
  for (const [m, u] of [['GET', '/keywordstool'], ['GET', '/ncc/campaigns'], ['GET', '/ncc/keywords'], ['GET', '/stats'], ['POST', '/estimate/performance-bulk'], ['POST', '/estimate/average-position-bid/keyword']]) ok(adAllowed(m, u), '허용: ' + m + ' ' + u);
  for (const [m, u] of [['PUT', '/ncc/campaigns/cmp-1'], ['PUT', '/ncc/keywords'], ['DELETE', '/ncc/keywords/nkw-1'], ['POST', '/ncc/keywords'], ['POST', '/ncc/campaigns'], ['PUT', '/ncc/adgroups/grp-1'], ['GET', '/ncc/campaigns/cmp-1/../x'], ['POST', '/stats'], ['GET', '/billing/bizmoney']]) ok(!adAllowed(m, u), '차단: ' + m + ' ' + u);
});
await test('의미 중복 후보(임베딩): 글자가 달라도 뜻이 가까운 기존 키워드를 찾고, 겹치는 글자가 없는 건 안 보내고, 한 번 받은 건 저장해 다시 안 보냄', async () => {
  const H = { Origin: 'http://localhost:' + PORT };
  globalThis.__embSent = 0;
  const body = { candidates: ['자동차보험싼곳'], existing: ['자동차보험저렴한곳', '자동차보험가격', '치아보험'] };
  const j = await (await post('/api/ai/embed-near', body, H)).json();
  eq([j.pool, j.near['자동차보험싼곳'].map((x) => x[0])], [2, ['자동차보험저렴한곳', '자동차보험가격']]);
  eq(globalThis.__embSent, 3); // 치아보험은 겹치는 3글자가 없어서 안 보냄
  await post('/api/ai/embed-near', body, H);
  eq(globalThis.__embSent, 3); // 두 번째는 저장된 벡터 사용
  ok(fs.existsSync(path.join(TMP, 'data', 'emb-cache.json')), '임시 폴더에 저장');
});
await test('브리프 생성: 씨앗마다 키워드 도구 조회 후 번갈아 합침 · 요청문에 브리프·탐색 계획·실제 데이터(검색량)·발굴 순서', async () => {
  const H = { Origin: 'http://localhost:' + PORT };
  eq((await post('/api/config', { adApiKey: 'k', adSecret: 's', adCustomerId: '1', geminiKey: 'test-key', aiProvider: 'gemini' }, H)).status, 200);
  const d = await (await post('/api/ai/research', { seeds: ['운전자보험', '카카오페이카드'] }, H)).json();
  eq(d.list.slice(0, 2).map((x) => x.keyword), ['운전자보험', '카카오페이카드']); // 씨앗 하나가 목록을 다 차지하지 않음
  ok(d.list.some((x) => x.keyword === '운전자보험비교' && x.from === '운전자보험'), '씨앗 표시');
  await sse('/api/ai/generate-stream', { topic: '운전자보험 가입 직전 30대\n보험사 이름은 빼 줘', examples: ['운전자보험추천'], refMode: 'ref', plan: { intent: '가입 직전 비교', audience: '30대', angles: ['가격', '보장'], avoid: ['보험사 이름'] }, count: 10, seeds: [{ keyword: '운전자보험비교', total: 2720 }], suggest: [{ keyword: '운전자보험필요성', total: 400 }] });
  const p = globalThis.__lastPrompt;
  for (const t of ['[브리프]', '보험사 이름은 빼 줘', '[탐색 계획]', '다룰 각도: 가격 / 보장', '방향만 참고', '운전자보험비교(2720)', '운전자보험필요성(400)', '발굴 순서']) ok(p.includes(t), '요청문에 ' + t);
  ok(!p.includes('예시 키워드와 같은 결'), '예시 쏠림 규칙 없음');
  await sse('/api/ai/generate-stream', { topic: '카드 발급', pos: ['캐시백'], neg: ['해지', '고객센터'], count: 10 });
  ok(globalThis.__lastPrompt.includes('[포함할 것 · Positive]') && globalThis.__lastPrompt.includes('- 캐시백') && globalThis.__lastPrompt.includes('[제외할 것 · Negative]') && globalThis.__lastPrompt.includes('- 고객센터'), 'Positive/Negative 블록');
});
await test('새 작업 제목: 한국 시간 형식, 기존 제목 유지, 공통 입력', () => {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(TMP, 'public', 'work-title.js'), 'utf8'), ctx);
  const { field, apply, resolve, dateTitle, assign } = ctx.window.WorkTitle;
  // 입찰 조정은 파일을 그 자리에서 검증하며 이름 있는 프로젝트를 저장하지 않아요.
  for (const [file, id] of [['bulk','bTitle'],['ai','aiTitle'],['copy','cpTitle'],['admock','mkTitle']]) {
    ok(fs.readFileSync(path.join(TMP, 'public', file + '.js'), 'utf8').includes("WorkTitle.field('" + id + "')"));
    ok(field(id).includes('for="' + id + '"'));
  }
  const doc = {};
  eq(apply(doc, '  11월 PC 이벤트  '), '11월 PC 이벤트');
  eq(doc, { custom: true, name: '11월 PC 이벤트' });
  eq(apply(doc, '   '), ''); eq(doc.custom, false);
  eq(apply(doc, '가'.repeat(61)).length, 60);
  const at = Date.parse('2026-12-02T02:49:54Z');
  eq(dateTitle(at),'1202 11:49'); eq(dateTitle(at+446*60000),'1202 19:15');
  eq(dateTitle('2026-12-31T15:05:00Z'),'0101 00:05');
  eq(resolve('   ', at),'1202 11:49'); eq(resolve(' 내 제목 ',at),'내 제목');
  const draft={draft:true, name:'새 작업'};eq(assign(draft,at),'1202 11:49');
  draft.draft=false;eq(assign(draft,at+3600000),'1202 11:49');
  const old={name:'예전 키워드 이름',custom:false};eq(assign(old,at),old.name);eq(apply(old,' '),'');eq(old.name,'예전 키워드 이름');
  apply(draft,'다른 제목');eq(draft.name,'다른 제목');apply(draft,' ');eq(draft.name,'1202 11:49');
});

await test('분석기는 404, 순위 추적과 공용 광고 목업·URL만 유지', async () => {
  for (const route of ['/api/pl/jobs','/api/pl/report','/api/pl/xlsx','/pl.js']) eq((await get(route)).status,404);
  for (const route of ['/api/pl/start','/api/pl/rerun','/api/pl/compare']) eq((await post(route,{})).status,404);
  const html = await (await get('/')).text();
  ok(!/src="pl\.js"/.test(html) && html.includes('rank-track-view.js'), '삭제한 에셋을 불러오지 않음');
  const prefs = await (await get('/api/settings')).json();
  ok(!('powerlink' in (prefs.settings?.rules || prefs.rules)), '이전 규칙은 현재 설정에 없음');
  for (const route of ['/api/pl/track','/api/pl/search-guard','/pl-track.js','/pl-mock-registration.js','/api/ad-mock','/api/copy-projects','/api/url-book','/api/bulk-history']) eq((await get(route)).status,200);
  ok(fs.readdirSync(path.join(TMP,'data','powerlink')).every(f=>f==='track'||f==='search-guard.json'), '순위 기록 외 분석 작업 폴더 없음');
});
await test('입찰 RAW: 파워링크의 캠페인·그룹·키워드 읽기만 허용', async () => {
  const s = await get('/api/bid-raw/campaigns');
  eq(s.status, 200); eq(s.headers.get('cache-control'), 'no-store');
  const {account,campaigns}=await s.json();
  ok(typeof account==='string' && account.length>=16);
  eq(campaigns.map(x=>x.id),['cmp-1']);
  const prefix='/api/bid-raw/';
  const groups=await (await get(prefix+'groups?'+new URLSearchParams({campaign:'cmp-1',account}))).json();
  eq(groups.groups.map(g=>g.id),['grp-1']);
  const query=new URLSearchParams({group:'grp-1',account});
  const {rows}=await (await get(prefix+'keywords?'+query)).json();
  eq(rows.map(r=>[r.gid,r.id,r.kw,r.bidMode,r.bid]),[['grp-1','nkw-1','운전자보험비교','group',null],['grp-1','nkw-2','운전자보험추천','keyword',3000]]);
  ok((globalThis.__adCalls||[]).includes('GET /ncc/keywords'));
  const count=globalThis.__adCalls.length;
  eq((await post(prefix+'keywords?'+query,{bid:300})).status,405);
  ok((await get(prefix+'keywords?group=grp-1&account=wrong')).status>=400);
  eq(globalThis.__adCalls.length,count);
});

await test('입찰 트래킹: 다음 달 동일 일수 제안, ID 연결과 누락 구분', async () => {
  const T=(await import(pathToFileURL(path.join(TMP,'public','bid-track-rules.js')).href)).default;
  const id=i=>'nkw-a001-01-'+String(i).padStart(15,'0');
  const a={title:'검증',group:'검증그룹',device:'mo',from:'2025-11-01',to:'2025-11-24',nFrom:'2025-11-01',nTo:'2025-11-24',download:'2025-11-24',target:6500,rows:[{kw:'테스트',id:id(1),bid:500,approved:450,csv:450,metric:{conv:0,cost:20000}},{kw:'사라짐',id:id(2),bid:520},{kw:'모름'}]};
  const b={...a,from:'2025-12-01',to:'2025-12-24',nFrom:'2025-12-01',nTo:'2025-12-24',download:'2025-12-24',rows:[{kw:'테스트',id:id(1),bid:450,metric:{conv:5,cost:20000}},{kw:'새로있음',id:id(3),bid:650}]};
  eq(T.suggest(a),{from:b.from,to:b.to});eq(T.suggest({...a,from:'2025-01-01',to:'2025-01-31'}),null);
  const x=T.compare(T.normalize(a),T.normalize(b));eq(x.comparable,true);eq(x.rows.map(r=>r.status),['both','absent','new','unknown']);eq(x.rows[0].delta,-50);eq(x.rows[0].before.csv,450);eq(x.rows[0].before.metric.conv,0);eq(x.rows[1].after,undefined);
  const unequal=T.compare(T.normalize(a),T.normalize({...b,to:'2025-12-20'}));eq(unequal.comparable,true);eq([unequal.beforeDays,unequal.afterDays],[24,20]);
  eq(T.compare(T.normalize(a),T.normalize({...b,from:'2025-11-24'})).comparable,false);
  eq(T.normalize({...b,nFrom:'',nTo:''}).nTo,'');
  for (const other of [{...b,device:'pc'},{...b,group:'다른그룹'},{...b,rows:b.rows.slice(1)}]){let rejected=false;try{T.compare(T.normalize(a),T.normalize(other));}catch{rejected=true;}ok(rejected);}
  let duplicate=false;try{T.normalize({...a,rows:[a.rows[0],a.rows[0]]});}catch{duplicate=true;}ok(duplicate);
});

{
  const {createBidDiagnosis,readRequest,trendSummary}=await import(pathToFileURL(path.join(TMP,'bid-diagnosis.mjs')).href);
  const today='2026-11-24', prior={from:'2026-10-01',to:'2026-10-07'}, current={from:'2026-11-01',to:'2026-11-07'};
  const q={keyword:' CC 테스트 ',device:'mo',prior,current,before:{imp:1300,clicks:80,visits:60,conv:6,cost:24000,value:60000},after:{imp:1500,clicks:55,visits:30,conv:2,cost:33000,value:20000}};
  const data=[...Array.from({length:7},(_,i)=>({period:'2026-10-0'+(i+1),ratio:40})),...Array.from({length:7},(_,i)=>({period:'2026-11-0'+(i+1),ratio:20}))];
  await test('입찰 진단: 같은 조건의 두 기간만 비교하며 관측 누락은 0으로 바꾸지 않음',()=>{
    const p=readRequest(q,today);eq(p.keyword,'CC테스트');eq(p.comparable,true);eq(trendSummary(data,p).delta,-.5);eq(trendSummary(data.slice(1),p).delta,null);
    eq(readRequest({...q,prior:{...prior,to:'2026-10-31'}},today).comparable,true);
    eq(readRequest({...q,prior:{...prior,to:'2026-11-01'}},today).prior,null);
    eq(readRequest({...q,prior:{from:'2026-02-01',to:'2026-02-07'}},today).comparable,false);
  });
  await test('입찰 진단: 현재 경쟁 수준과 이력 분리·소량 검색수·허용된 AI 후보만 표시',async()=>{
    let at='2026-10-07', aiInput, dataQ, aiModel;const dir=path.join(TMP,'bid-diag-test');
    const handle=createBidDiagnosis({dataDir:dir,today:()=>at,hasAd:()=>true,hasTrend:()=>true,modelOptions:()=>[{provider:'gemini',model:'test-default',label:'테스트 기본'},{provider:'codex',model:'test-selected',label:'테스트 선택'}],lookup:async()=>({monthlyPcQcCnt:'< 10',monthlyMobileQcCnt:50,compIdx:at==='2026-10-07'?'중간':'높음',plAvgDepth:5}),series:async query=>{dataQ=query;return data;},interpret:async (x,_signal,choice)=>{aiInput=x;aiModel=choice;return {arr:[{code:'demand_down',bid:777},{code:'fabricated'},{code:'competition'},{code:'demand_down'}],model:'테스트 모델'};}});
    const call=(url,body)=>handle({method:'POST'},{once(){},off(){}},new URL(url,'http://localhost'),async()=>body,(_res,status,j)=>({status,j}));
    const seed=(await call('/api/bid-diagnosis',{...q,prior:null,current:prior})).j;eq(seed.market.previous,null);eq(seed.market.current.pc,'< 10');eq(seed.ticket,null);
    at='2026-11-07';const j=(await call('/api/bid-diagnosis',q)).j;eq(j.market.current.comp,'높음');eq(j.market.previous.comp,'중간');eq(dataQ.device,'mo');ok(j.ticket);eq(j.metrics.after.cpc,600);
    eq(j.models.map(x=>x.model),['test-default','test-selected']);eq(j.defaultModel,{provider:'gemini',model:'test-default'});eq(aiModel,undefined);
    await (async()=>{let status;try{await call('/api/bid-diagnosis/explain',{ticket:j.ticket,provider:'codex',model:'unknown'});}catch(e){status=e.status;}eq(status,400);eq(aiModel,undefined);})();
    const a=(await call('/api/bid-diagnosis/explain',{ticket:j.ticket,provider:'codex',model:'test-selected'})).j;
    eq(a.model,'테스트 선택');eq(aiModel.model,'test-selected');
    eq(a.notes.map(x=>x.code),['demand_down','competition']);ok(!JSON.stringify(a).includes('777'));ok(!JSON.stringify(aiInput).includes('CC테스트'));ok(!JSON.stringify(j).includes('CC테스트'));
    const files=await fs.promises.readdir(path.join(dir,'bid-market'));eq(files.length,1);
  });
}

await test('입찰 진단: 근거 먼저 표시, 선택 모델만 실행하고 대체 모델 호출 금지',async()=>{
  const local={Origin:'http://localhost:'+PORT};
  await post('/api/config',{geminiKey:'diag-fake-key',geminiModel:'gemini-3.8-flash',aiProvider:'gemini'},local);
  globalThis.diagCalls=[];
  const cap=await (await get('/api/bid-diagnosis')).json();
  eq(cap.defaultModel,{provider:'gemini',model:'gemini-3.8-flash'});
  eq(globalThis.catalogCalls||0,0);
  eq((await get('/api/ai/models?provider=gemini')).status,200);
  const evidence=await (await post('/api/bid-diagnosis',{
    keyword:'hideFromAI',id:'DO-NOT-SEND-ID',device:'mo',prior:{from:'2025-01-01',to:'2025-01-07'},current:{from:'2025-01-08',to:'2025-01-14'},
    before:{imp:200,clicks:40,cost:20000,excel:'DO-NOT-SEND-WORKBOOK'},after:{imp:200,clicks:40,cost:30000,bid:12345}
  },local)).json();
  eq(globalThis.diagCalls.length,0);eq(globalThis.catalogCalls,1);
  ok(evidence.ticket);ok(evidence.models.some(x=>x.provider==='gemini'&&x.model==='gemini-test-alt'));
  const send=(p,m,ticket=evidence.ticket,headers=local)=>post('/api/bid-diagnosis/explain',{ticket,provider:p,model:m},headers);
  eq((await send('gemini','gemini-test-alt',evidence.ticket,{Origin:'https://foreign.invalid'})).status,403);
  eq((await send('gemini','gemini-test-alt','invalid')).status,400);
  eq((await send('gemini',undefined)).status,400);
  eq((await send('gemini','--another-model')).status,400);
  eq((await send('gemini','gemini-invented')).status,400);
  eq((await send('codex','gemini-test-alt')).status,400);
  eq(globalThis.diagCalls.length,0);
  const result=await (await send('gemini','gemini-test-alt')).json();
  eq(result.model,'Gemini (API 키) · gemini-test-alt');eq(result.notes.map(x=>x.code),['cpc']);
  ok(globalThis.diagCalls[0].url.includes('/gemini-test-alt:'));eq(globalThis.diagCalls.length,1);
  const safePrompt=globalThis.diagCalls[0].prompt;
  for(const secret of ['hideFromAI','DO-NOT-SEND','bid','12345'])ok(!safePrompt.includes(secret),safePrompt);
  const blocked=await (await send('gemini','gemini-blocked')).json();
  eq(blocked.notes,[]);eq(globalThis.diagCalls.length,2);ok(globalThis.diagCalls[1].url.includes('/gemini-blocked:'));
  await post('/api/config',{geminiKey:'different-fake-key'},local);
  eq((await send('gemini','gemini-test-alt')).status,400);eq(globalThis.diagCalls.length,2);
});

// ---------------------------------------------------------------- 결과
console.log('\n키워드 분석기 자동 테스트\n' + results.join('\n'));
console.log(`\n통과 ${pass} · 실패 ${fail}`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
