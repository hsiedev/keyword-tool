// AI 키워드 생성기: 주제별 탭(왼쪽 사이드바) + 생성 + 중복 검사 + 조건 재검증
// index.html의 전역 도우미($, $$, esc, fmt, run, openSettings, fillModelSelect, setModel, loadModels, MODEL_LIST)를 사용합니다.
(function () {
  const Brief = window.AiBrief;
  const SearchTrend = window.AiSearchTrend;
  const AI = {
    sessions: [], // 저장된 탭: { id, name, custom, pinned, createdAt, updatedAt, form, items }
    cur: null, // 지금 보고 있는 탭 (새 탭은 draft: true)
    sources: [], // 기존 키워드 목록 (모든 탭 공통)
    filter: '전체',
    vfilter: '전체',
    sort: { key: '', dir: 1 },
    pending: null,
    busy: '',
    briefMode:'direct', tailFilter:'', targetFilter:'', reviewFilter:'', volumeFilter:'', trendOnly:false,
  };
  Object.defineProperty(AI, 'items', { get: () => AI.cur.items, set: (v) => (AI.cur.items = v) });

  // ---------------------------------------------------------------- 저장 (브라우저 localStorage)
  const DEFAULT_FORM = { topic: '', examples: '', count: '50', extra: '', refMode: 'ref', pos: '', neg: '', minLen: 2, maxLen: 30, minVol: 30, autoVerify: false, method: 'ai', poolMax: '600', dataHop: true, dataGap: true };
  const newDraft = () => ({ id: 's' + Date.now() + Math.floor(Math.random() * 1000), name: '새 탭', custom: false, pinned: false, createdAt: Date.now(), updatedAt: Date.now(), form: { ...DEFAULT_FORM, briefMode:'guided', briefV1:Brief.blankAdaptive(), minVol: RULES().verify?.defaultMinVol ?? DEFAULT_FORM.minVol, method: localStorage.getItem('aiMethod') === 'data' ? 'data' : 'ai' }, items: [], rejected: [], draft: true });
  // 탭 하나를 화면에 맞게 정리해요 (처음 읽을 때 · 다른 창에서 저장한 탭이 들어올 때)
  function prepSession(s, fromOtherWindow) {
    const legacyAutoVerify = localStorage.getItem('aiAutoVerify') === '1';
    s.rejected = s.rejected || [];
    // 키워드는 띄어쓰기 없이 쓰기로 함 → 예전에 띄어 쓴 키워드도 붙이고, 붙이면서 같아진 것은 하나만 남김
    if ((s.items || []).some((it) => /\s/.test(it.keyword))) {
      const seen = new Set();
      s.items = s.items.filter((it) => { it.keyword = it.keyword.replace(/\s+/g, ''); const n = it.keyword.toLowerCase(); if (seen.has(n)) return false; seen.add(n); return true; });
    }
    s.rejected.forEach((r) => (r.keyword = String(r.keyword).replace(/\s+/g, '')));
    s.form ??= {};
    s.form.minVol ??= RULES().verify?.defaultMinVol ?? DEFAULT_FORM.minVol;
    s.form.autoVerify ??= legacyAutoVerify; // 예전의 명시적 켜짐만 기존 작업에 보존
    // 이 창을 열 때만 끊긴 작업으로 표시해요 (다른 창에서 아직 진행 중인 작업은 그대로)
    if (!fromOtherWindow) for (const turn of s.feedback || []) if (turn.result === '진행 중') turn.result = '작업이 끝나기 전에 화면을 닫았어요';
    // 주제 + 요청 사항 → 브리프 한 칸으로 합침
    if (s.form && String(s.form.extra || '').trim()) { s.form.topic = [s.form.topic, s.form.extra].map((x) => String(x || '').trim()).filter(Boolean).join('\n'); s.form.extra = ''; }
    return s;
  }
  // 두 창에서 저장해도 서로의 탭을 지우지 않게 저장 직전에 합쳐요 (session-merge.js, 감사 A01)
  const stripSel = (k, v) => (k === '_sel' ? undefined : v);
  const SYNC = window.SessionMerge.createSessionSync({ replacer: stripSel, prepare: prepSession });
  const readStore = () => { try { return localStorage.getItem('aiSessions'); } catch { return null; } };
  function load() {
    AI.sessions = SYNC.load(readStore());
    loaded = true;
    const legacyAutoVerify = localStorage.getItem('aiAutoVerify') === '1';
    AI.sources = []; // 기존 키워드는 loadSources()가 폴더 파일에서 읽음
    // 예전 버전(탭 없음) 데이터 옮기기
    try {
      const old = JSON.parse(localStorage.getItem('aiState') || 'null');
      if (old) {
        if (old.items?.length) {
          const s = newDraft();
          delete s.draft;
          s.items = old.items; s.form = { ...DEFAULT_FORM, autoVerify: legacyAutoVerify, ...(old.form || {}) };
          s.name = autoName(s);
          AI.sessions.unshift(s);
        }
        if (old.sources?.length) {
          const pending = JSON.parse(localStorage.getItem('aiSources') || '[]');
          localStorage.setItem('aiSources', JSON.stringify([...pending, ...old.sources]));
        }
        localStorage.removeItem('aiState');
        persist();
      }
    } catch {}
  }
  let warnedAt = 0, conflictAt = 0, loaded = false;
  // 다른 창에서 저장한 탭을 이 창 목록에 반영해요 (저장 직전 · 다른 창이 저장했을 때)
  // 지금 보는 탭은 작업 중이거나, 적고 있는 중(0.5초 저장 대기)이거나, 다른 창에서 지웠으면 이 창 내용을 남겨요
  function syncFromStore() {
    const keep = (t, stored) => t === AI.cur && (!!AI.busy || !!AI.typing || !stored);
    const r = SYNC.merge(AI.sessions, readStore(), keep);
    if (!r.changed && !r.conflicts.length) return;
    AI.sessions = r.sessions;
    if (r.conflicts.length && Date.now() - conflictAt > 30000) {
      conflictAt = Date.now();
      const names = r.conflicts.slice(0, 3).map((t) => `'${t.name}'`).join(', ') + (r.conflicts.length > 3 ? ` 외 ${r.conflicts.length - 3}개` : '');
      toast(`다른 창에서도 ${names} 탭을 바꾸거나 지웠어요. 이 창의 내용으로 저장해요.`, 'warn', 10000);
    }
    if (!r.changed) return;
    const swap = r.adopted.find((a) => a.from && a.from === AI.cur);
    if (!swap) { drawSide(); return; }
    // 지금 보는 탭을 다른 창이 바꿨으면 새 내용으로 다시 그리되, 필터·정렬은 그대로 둬요
    const view = { filter: AI.filter, vfilter: AI.vfilter, sort: AI.sort, tailFilter: AI.tailFilter, targetFilter: AI.targetFilter, reviewFilter: AI.reviewFilter, volumeFilter: AI.volumeFilter, fitFilter: AI.fitFilter };
    openTab(swap.to);
    Object.assign(AI, view);
    draw();
    toast('다른 창에서 이 탭을 바꿔서 새 내용으로 다시 불러왔어요.', 'info', 6000);
  }
  window.addEventListener('storage', (e) => { if (loaded && e.key === 'aiSessions') syncFromStore(); });
  function persist() {
    syncFromStore();
    const full = SYNC.serialize(AI.sessions);
    try {
      localStorage.setItem('aiSessions', full.raw);
      SYNC.wrote(AI.sessions, full.raw, full.parts);
    } catch {
      // 추세 첨부가 용량을 넘겨도 기존 세션·결과는 계속 저장해요.
      if (AI.sessions.some(t => t.items.some(it => it.searchTrend))) try {
        const small = SYNC.serialize(AI.sessions, (k,v) => k === 'searchTrend' ? undefined : stripSel(k,v));
        localStorage.setItem('aiSessions', small.raw);
        SYNC.wrote(AI.sessions, small.raw, small.parts, full.parts);
        if (Date.now() - warnedAt > 60000) { warnedAt = Date.now(); toast('저장 공간이 부족해 기존 결과만 저장했어요. 추세는 화면을 다시 열고 조회해 주세요.', 'warn', 10000); }
        return;
      } catch {}
      // 저장이 안 될 때마다 알림 (1분에 한 번)
      if (Date.now() - warnedAt > 60000) { warnedAt = Date.now(); toast('브라우저 저장 공간이 가득 차서 AI 탭을 저장하지 못했어요. 왼쪽에서 오래된 탭을 우클릭해서 삭제해 주세요. 지금 결과는 새로고침하면 사라져요', 'err', 12000); }
    }
  }
  const autoName = (s) => ((s.form.briefMode==='guided' && (s.form.briefV1?.product?.trim() || Brief.topicName(s.form.briefV1 || Brief.blank()))) || s.form.topic || '').trim().split('\n')[0].slice(0, 30) || splitList(s.form.examples)[0] || (s.form.extra || '').trim().replace(/\s+/g, ' ').slice(0, 24) || '새 탭';
  // 새 탭은 어느 칸이든 내용을 적으면 바로 기록에 올라가요
  const hasContent = (c) => c.custom || c.items.length || Brief.hasContent(c.form.briefV1) || ['topic', 'examples', 'extra'].some((k) => String(c.form[k] || '').trim());
  function save() {
    AI.typing = false; // 적던 내용이 이제 탭에 들어감 (다른 창 내용으로 바꿔도 잊지 않음)
    const c = AI.cur;
    if (!c) return;
    c.form = readForm();
    c.updatedAt = Date.now();
    if (c.draft && hasContent(c)) { window.WorkTitle.assign(c, c.updatedAt); delete c.draft; AI.sessions.unshift(c); }
    if (!c.draft) persist();
    drawSide();
  }

  // ---------------------------------------------------------------- 중복 검사 엔진 (전부 PC 안에서 처리)
  // 정규화 규칙은 설정 > 규칙·알고리즘 > 중복 검사에서 바꿀 수 있어요
  const DD = () => RULES().dedup || {};
  // 비교 키(K2)는 kw-key.js 한 곳에서 만들어요 (2026-12-11 Phase 0). 설정이 바뀌면 다시 만들어요.
  let normCache = { key: null, fn: null };
  const norm = (s) => {
    const d = DD();
    const key = JSON.stringify([d.ignoreChars, d.ignoreCase, d.synonyms]);
    if (normCache.key !== key) normCache = { key, fn: window.KwKey.makeK2(d) };
    return normCache.fn(s);
  };
  const sortKey = (n) => [...n].sort().join('');
  const tokensKey = (s) => String(s).toLowerCase().split(/\s+/).filter(Boolean).sort().join(' ');
  const bigrams = (n) => { const s = new Set(); for (let i = 0; i + 2 <= n.length; i++) s.add(n.slice(i, i + 2)); if (n.length === 1) s.add(n); return s; };
  const charLen = (k) => String(k).replace(/\s+/g, '').length;
  const volLabel = v => Vol.label(v) || Vol.status(v);
  const isBad = (it) => vsum(it).group === '부적합';
  const isHeld = it => ['hold','exclude'].includes(it.discovery);
  const isPersonaItem = it => Object.hasOwn(Brief.TAIL_LABELS,it.tail) && !!it.discovery;
  const volumeReview = (it, cutoff) => {
    const v = it.vol, z = Vol.bounds(v);
    const state = !v ? (AI.hasAd === false ? '미표시' : '미조회') : !z ? Vol.status(v)
      : cutoff > 0 && z[1] < cutoff ? '기준 미달' : cutoff > 0 && z[0] < cutoff ? '소량·판정 보류'
      : Vol.exact(v) == null ? '소량 표기 있음' : '조회됨';
    if (state === '기준 미달') return { group:'below', label:state };
    if (state === '소량·판정 보류') return { group:'uncertain', label:'기준 충족 여부 미확인' };
    if (state === '조회됨' || state === '소량 표기 있음') {
      return { group:cutoff > 0 ? 'met' : 'checked', label:cutoff > 0 ? '기준 충족' : state };
    }
    return { group:'missing', label:state };
  };
  const personaTotal = it => Vol.label(it.vol);
  const statusText = it => it.discovery==='exclude'?'제외 검토':it.discovery==='hold'?'보류':'검증 대기';
  const targetNames = it => (Array.isArray(it.personas)?it.personas:[]).map(t=>t.name).filter(Boolean);
  const exportFilters = () => [AI.filter,AI.vfilter,Brief.TAIL_LABELS[AI.tailFilter],AI.targetFilter,({candidate:'검토후보',hold:'보류'})[AI.reviewFilter],({met:'검색량충족',below:'검색량미달',uncertain:'검색량불확실',missing:'검색량미확인',checked:'검색량조회'})[AI.volumeFilter],({core:'핵심',adjacent:'주변',gap:'AI새표현'})[AI.fitFilter],AI.trendOnly?'추세추천':''].filter(x=>x&&x!=='전체').join('_').replace(/[\\/:*?"<>|]/g,'').slice(0,68);
  // 부적합 판정 키워드를 탭의 제외 목록에 저장 (다음 생성 때 Gemini에 알려주고, PC에서도 걸러냄)
  // 수동 제외: 체크한 키워드를 판정과 상관없이 제외 목록에 넣고 결과에서 뺌
  async function rejectChecked() {
    const sel = AI.items.filter((it) => it._sel);
    if (!sel.length) return alert('제외할 키워드를 먼저 체크하세요.');
    if (!await uiConfirm(`체크한 키워드 ${sel.length}개를 제외 목록에 넣고 결과에서 빼까요?\n이 탭에서는 다음 생성부터 다시 나오지 않아요.`)) return;
    const s = AI.cur;
    s.rejected = s.rejected || [];
    const have = new Set(s.rejected.map((r) => norm(r.keyword)));
    for (const it of sel) {
      if (have.has(norm(it.keyword))) continue;
      const last = (it.checks || []).slice(-1)[0];
      s.rejected.push({ keyword: it.keyword, reason: isBad(it) && last ? last.reason : '직접 제외', at: Date.now(), manual: !isBad(it) });
      have.add(norm(it.keyword));
    }
    AI.items = AI.items.filter((it) => !it._sel);
    if (AI.vfilter !== '전체' && !viewRows().length) AI.vfilter = '전체';
    save(); draw();
    vmsg(`${sel.length}개를 제외 목록에 넣었어요. 결과 표 아래 제외 목록에서 확인하거나 해제할 수 있어요.`);
  }
  function rejectItems(list) {
    const s = AI.cur;
    s.rejected = s.rejected || [];
    const have = new Set(s.rejected.map((r) => norm(r.keyword)));
    for (const it of list) {
      if (!isBad(it) || have.has(norm(it.keyword))) continue;
      const last = (it.checks || []).slice(-1)[0];
      s.rejected.push({ keyword: it.keyword, reason: last?.reason || '부적합', at: Date.now() });
      have.add(norm(it.keyword));
    }
  }
  // 제외 목록과 같거나 어순만 다른 키워드인지
  function isRejected(k, rejIdx) {
    const n = norm(k);
    if (rejIdx.exact.has(n)) return true;
    for (const i of rejIdx.sorted.get(sortKey(n)) || []) { const e = rejIdx.arr[i]; if ((e.n + e.n).includes(n)) return true; }
    return false;
  }
  function lev1(a, b) {
    if (Math.abs(a.length - b.length) > 1 || a === b) return false;
    let i = 0, j = 0, d = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++d > 1) return false;
      if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
    }
    return d + (a.length - i) + (b.length - j) <= 1;
  }
  function buildIndex(list) {
    const idx = { exact: new Map(), sorted: new Map(), bg: new Map(), arr: [] };
    for (const k of list) {
      const n = norm(k);
      if (!n || idx.exact.has(n)) continue;
      idx.exact.set(n, k);
      const i = idx.arr.length;
      const bgs = bigrams(n);
      idx.arr.push({ k, n, size: bgs.size });
      const sk = sortKey(n);
      if (!idx.sorted.has(sk)) idx.sorted.set(sk, []);
      idx.sorted.get(sk).push(i);
      for (const b of bgs) { if (!idx.bg.has(b)) idx.bg.set(b, []); idx.bg.get(b).push(i); }
    }
    return idx;
  }
  function checkOne(k, idx) {
    const n = norm(k);
    if (!n) return { status: '중복', kind: '빈 값', match: '', sim: [] };
    if (idx.exact.has(n)) return { status: '중복', kind: '동일 (띄어쓰기·대소문자 무시)', match: idx.exact.get(n), sim: [] };
    // 어순만 다른 키워드는 다른 검색어일 수 있어 자동으로 빼지 않고 '유사'(확인 필요)로 두어요 (2026-12-11 재설계 Phase 0)
    for (const i of DD().order === false ? [] : idx.sorted.get(sortKey(n)) || []) {
      const e = idx.arr[i];
      if ((e.n + e.n).includes(n) || tokensKey(e.k) === tokensKey(k)) return { status: '유사', kind: '어순만 다름', match: e.k, sim: [] };
    }
    const bgs = bigrams(n);
    const cnt = new Map();
    for (const b of bgs) {
      const l = idx.bg.get(b);
      if (!l || l.length > 8000) continue;
      for (const i of l) cnt.set(i, (cnt.get(i) || 0) + 1);
    }
    let typo = null, inside = null, extend = null;
    const scored = [];
    for (const [i, c] of cnt) {
      const e = idx.arr[i];
      scored.push([c / (bgs.size + e.size - c), e.k]);
      // 숫자가 다르면(20대 vs 50대) 오타가 아니라 다른 대상으로 봄
      const d = DD(), tMin = d.typoMinLen ?? 4, cMin = d.containMinLen ?? 2;
      if (tMin > 0 && n.length >= tMin && (d.typoDigits === false || n.replace(/\D/g, '') === e.n.replace(/\D/g, '')) && lev1(n, e.n)) typo = typo || e.k;
      else if (cMin > 0 && n.length >= cMin && e.n.includes(n)) { if (!inside || e.n.length < norm(inside).length) inside = e.k; }
      else if (cMin > 0 && e.n.length >= cMin && n.includes(e.n)) { if (!extend || e.n.length > norm(extend).length) extend = e.k; }
    }
    scored.sort((a, b) => b[0] - a[0]);
    const sim = scored.filter(([j]) => j >= (DD().simThreshold ?? 0.25)).slice(0, 5).map(([, k2]) => k2);
    if (typo) return { status: '유사', kind: '철자 1글자 차이', match: typo, sim };
    if (inside) return { status: '유사', kind: '기존 키워드에 포함됨', match: inside, sim };
    if (extend) return { status: '유사', kind: '기존 키워드를 확장', match: extend, sim };
    return { status: '신규', kind: '', match: '', sim };
  }
  // 이 탭에서 켜 둔 목록만 중복 검사에 사용 (srcNone: 아예 사용 안 함, srcOff: 꺼 둔 목록 id)
  const srcOn = (s) => !AI.cur?.srcNone && !(AI.cur?.srcOff || []).includes(String(s.id));
  const activeSources = () => AI.sources.filter(srcOn);
  const existingList = () => activeSources().flatMap((s) => s.keywords);

  // Gemini에 보낼 기존 키워드: 띄어쓰기·대소문자 기준 중복을 빼고, 너무 많으면 주제·예시와 글자가 많이 겹치는 것부터
  function pickExisting(topic, examples, max) {
    const idx = buildIndex(existingList());
    const all = idx.arr.map((e) => e.k);
    if (all.length <= max) return all;
    const q = bigrams(norm([topic, ...examples].join('')));
    return idx.arr
      .map((e) => { let c = 0; for (const b of bigrams(e.n)) if (q.has(b)) c++; return [c / Math.max(1, e.size), e.k]; })
      .sort((a, b) => b[0] - a[0])
      .slice(0, max)
      .map(([, k]) => k);
  }

  // ---------------------------------------------------------------- 기존 키워드 파일 저장 (분석기 폴더 data\existing-keywords.json)
  let srcFile = '', sourcesRead = 0, migratingSources = null;
  async function migrateSources() {
    const old = JSON.parse(localStorage.getItem('aiSources') || '[]');
    if (!old.length) return;
    const left=[];
    for (const s of old) {
      const body={ id:String(s?.id ?? ''), name:s?.name, keywords:s?.keywords, addedAt:s?.addedAt };
      try { await SourceCatalog.change('append', body, 'ai'); }
      catch (e) {
        if (e.status!==409) { left.push(s); continue; }
        let current;
        try { current=(await SourceCatalog.read()).sources.find(x=>String(x.id)===body.id); } catch {}
        if (!current || current.name!==body.name || JSON.stringify(current.keywords)!==JSON.stringify(body.keywords)) left.push(s);
      }
    }
    if (left.length) {
      localStorage.setItem('aiSources',JSON.stringify(left));
      toast('옮기지 못한 이전 키워드 목록 '+left.length+'개는 브라우저에 보관했어요.', 'warn');
    } else localStorage.removeItem('aiSources');
  }
  async function loadSources({ migrate = false } = {}) {
    const n = ++sourcesRead;
    try {
      if (migrate) {
        migratingSources ??= migrateSources();
        await migratingSources;
      }
      const j = await SourceCatalog.read();
      if (n!==sourcesRead) return;
      // 네이버 목록의 머리글·요약 줄('키워드 122개 결과')은 비교·내려받기에서 빼요. 저장된 파일은 그대로예요.
      AI.sources = j.sources.map(s => { const c = window.NaverExport.cleanKeywords(s.keywords); return {...s,id:String(s.id),keywords:c.keywords,dropped:c.dropped}; });
      srcFile = j.file || '';
      recheckAll(); drawSources(); draw();
    } catch (e) { if (n===sourcesRead) toast('기존 키워드 목록을 읽지 못했어요: '+e.message,'err'); }
  }
  window.addEventListener('sources-changed', (e) => { if (e.detail !== 'ai') loadSources(); });
  async function changeSource(operation) {
    let result;
    try { result=await operation(); }
    catch (e) { toast('기존 키워드 목록을 저장하지 못했어요: '+e.message,'err'); }
    await loadSources();
    return result;
  }
  let IDX = buildIndex([]);
  function recheckAll() {
    IDX = buildIndex(existingList());
    for (const it of AI.items) {
      const r = checkOne(it.keyword, IDX);
      Object.assign(it, r);
      if (it.sem?.dup && r.status !== '중복') { it.status = '의미 중복'; it.kind = 'AI 판단: ' + (it.sem.reason || '의미가 같음'); it.match = it.sem.dup; }
    }
  }

  // ---------------------------------------------------------------- 조건 재검증 결과 요약
  function vsum(it) {
    const cs = activeChecks(it);
    const n = cs.length, p = cs.filter((c) => c.pass).length;
    // 엇갈림을 사용자가 직접 정한 경우 그 결정이 최종
    if (it.decision) return it.decision.pass ? { n, p, label: '적합 (직접)', cls: 'ok man', group: '일관 적합', manual: true } : { n, p, label: '부적합 (직접)', cls: 'bad man', group: '부적합', manual: true };
    if (!n) return { n, p, label: '미검증', cls: 'none', group: '미검증' };
    if (cs[n - 1].mix) return { n, p, label: '판정 엇갈림', cls: 'mix', group: '엇갈림' }; // 검색량은 낮은데 경쟁 중간 → 사람이 정하기
    const cN = Math.max(1, RULES().verify?.consistN ?? 2);
    if (p === n) return n >= cN ? { n, p, label: `일관 적합`, cls: 'ok', group: '일관 적합' } : { n, p, label: '적합', cls: 'ok1', group: '적합 (1회)' };
    if (p === 0) return n >= cN ? { n, p, label: '일관 부적합', cls: 'bad', group: '부적합' } : { n, p, label: '부적합', cls: 'bad1', group: '부적합' };
    return { n, p, label: '판정 엇갈림', cls: 'mix', group: '엇갈림' };
  }
  const verdictMatches=(group,filter)=>!filter||filter==='전체'||(filter==='적합만'?['일관 적합','적합 (1회)'].includes(group):group===filter);
  const VGROUPS = ['전체', '적합만', '일관 적합', '적합 (1회)', '엇갈림', '부적합', '미검증'];
  const BRIEF_LABEL = {'적합만':'관련 있음만','적합':'관련 있음','일관 적합':'일관 관련 있음','부적합':'관련성 낮음','일관 부적합':'일관 관련성 낮음','판정 엇갈림':'관련성 엇갈림','미검증':'미검토','적합 (1회)':'관련 있음 (1회)','엇갈림':'관련성 엇갈림'};
  const briefChecks = it => (it.checks || []).filter(c => c.scope === 'brief');
  const historicalChecks = it => (it.checks || []).filter(c => c.scope !== 'brief');
  const activeChecks = it => {
    const scoped = briefChecks(it);
    return scoped.length ? scoped : it.checks || [];
  };
  const reviewProjection = it => ({ ...it, checks:activeChecks(it), get decision() { return it.decision; }, set decision(value) { it.decision = value; } });
  const briefVerdict = it => BRIEF_LABEL[vsum({checks:briefChecks(it)}).label];
  const reviewMode = () => {
    const persona = AI.items.some(isPersonaItem);
    if (!persona) return !AI.items.length && isGuided() ? 'brief' : 'direct';
    return AI.items.some(it => !isPersonaItem(it) || historicalChecks(it).length || it.decision) ? 'mixed' : 'brief';
  };

  // ---------------------------------------------------------------- 화면
  const STATUS = ['전체', '신규', '유사', '중복', '의미 중복'];
  const progHTML = (id) => `<div class="prog hidden" id="${id}">
      <div class="prog-top"><b class="p-phase"${id==='aiFbProg'?' role="status" aria-live="polite"':''}>준비 중</b><span><span class="p-pct">0%</span> · <span class="p-time muted">0초</span></span></div>
      <div class="bar"><div class="p-bar"></div></div>
      <div class="muted p-model" style="font-size:11px;margin-top:4px"></div></div>`;
  const PIN = '<svg width="12" height="12" viewBox="0 0 24 24" fill="#16a34a" style="flex:none"><path d="M16 3l5 5-3 1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4z"/></svg>';
  function mount() {
    const view = document.createElement('div');
    view.id = 'aiView';
    view.className = 'hidden';
    view.innerHTML = `
     <div class="ai-wrap">
      <aside class="side" id="aiSide"></aside>
      <main class="ai-main">
        <div class="sec"><h2>AI 키워드 생성기</h2>
${window.WorkTitle.field('aiTitle')}
          <div id="aiBriefModes" class="ai-brief-modes" role="group" aria-label="브리프 입력 방식"><button type="button" class="btn sm" id="aiModeGuided">대화형 브리프</button><button type="button" class="btn sm" id="aiModeDirect">직접 입력</button></div>
          <div id="aiBriefGuide" class="hidden"></div>
          <div class="grid g2">
            <div class="card"><h3><span id="aiBriefLabel">① 브리프</span> <span class="muted" id="aiTabName"></span></h3>
              <div id="aiFreeBrief">
              <label class="muted">무엇을, 누구에게, 왜 찾는지, 빼고 싶은 것까지 자유롭게 써 주세요. AI가 읽고 탐색 계획을 세운 뒤 네이버 실제 검색 데이터에서 찾아요.</label>
              <textarea id="aiTopic" class="inp" rows="5" placeholder="예: 카카오페이 카드 발급 이벤트 검색광고 키워드. 2030 직장인이 카드 발급 직전에 찾을 만한 표현 위주로. 혜택·발급 절차·실물카드 관련은 좋고, 다른 카드사 이름은 빼 줘."></textarea>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px">
                <label class="muted">참고 키워드 (선택, 쉼표나 줄바꿈으로 구분)</label>
                <select id="aiRefMode" class="hsel" title="참고만 하기: 방향만 참고하고 전혀 다른 단어로도 찾아요 · 이 결로 확장하기: 참고 키워드와 같은 결로 넓혀요"><option value="ref">참고만 하기</option><option value="expand">이 결로 확장하기</option></select>
              </div>
              <textarea id="aiExamples" class="inp" rows="2" placeholder="예: 카카오페이카드발급, 카카오페이신용카드 (잘 되던 키워드 등)"></textarea>
              </div>
              <details id="aiGenDetails" class="ai-gen-details"><summary>고급 생성 설정 <span class="muted">길이 · 검색량 · 금지어 · 조사</span></summary>
              <div class="grid g2 pn-grid" style="gap:10px;margin-top:10px">
                <div><label class="muted pn-l pos">포함할 것 · Positive <span class="muted">(선택)</span></label>
                  <textarea id="aiPos" class="inp" rows="3" placeholder="꼭 다뤄야 할 방향·단어·대상 (쉼표나 줄바꿈)&#10;예: 발급 혜택, 캐시백, 실물카드, 사회초년생"></textarea></div>
                <div><label class="muted pn-l neg">제외할 것 · Negative <span class="muted">(선택)</span></label>
                  <textarea id="aiNeg" class="inp" rows="3" placeholder="빼야 할 단어·방향 (쉼표나 줄바꿈)&#10;예: 해지, 분실, 삼성카드, 고객센터, 기존 회원 대상"></textarea></div>
              </div>
              <div class="muted" style="font-size:11px;margin-top:4px">Negative에 쓴 짧은 단어(띄어쓰기 없는 15자 이하)는 AI 판단과 상관없이 결과에서 바로 빼요. 문장으로 쓴 것은 AI가 판단해요.</div>
              <div class="ban-row" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:8px;font-size:12.5px">
                <span class="muted">금지 키워드 자동 제외</span>
                <label class="inl"><input type="checkbox" class="sw" id="aiBanN"> 네이버 <span class="muted" id="aiBanNc"></span></label>
                <label class="inl"><input type="checkbox" class="sw" id="aiBanG"> 구글 <span class="muted" id="aiBanGc"></span></label>
                <a href="#" class="ext" id="aiBanEdit">목록 편집 (설정)</a>
              </div>
              <div style="margin-top:12px">
                <div style="display:flex;justify-content:space-between;align-items:baseline"><label class="muted">키워드 길이 (띄어쓰기 제외)</label><b id="aiLenTxt" style="font-size:13px"></b></div>
                <div class="dual" id="aiLen">
                  <div class="track"></div><div class="fill" id="aiLenFill"></div>
                  <input type="range" id="aiLenMin" min="2" max="30" step="1" value="2" aria-label="최소 글자 수">
                  <input type="range" id="aiLenMax" min="2" max="30" step="1" value="30" aria-label="최대 글자 수">
                </div>
                <div class="gscale"><span>2자</span><span>30자</span></div>
              </div>
              <label class="muted" style="display:flex;gap:6px;align-items:center;margin-top:10px"><input type="checkbox" id="aiSendExisting"> 기존 키워드도 AI에 보내 처음부터 피하게 하기 (②에서 켜 둔 목록, 최대 2,000개)</label>
              <div class="av-row"><label class="muted" style="display:flex;gap:6px;align-items:center" title="생성이 끝나면 새로 들어온 키워드를 바로 이 탭의 주제·예시·요청 사항과 최소 월간 검색량으로 한 번 판정해요 (AI를 한 번 더 써요)"><input type="checkbox" id="aiAutoVerify"> <span id="aiAutoVerifyText">생성하면서 조건 재검증까지 하기 (진행은 막대 하나로)</span></label><label class="av-mv muted" title="월간 검색량(PC+Mobile)이 확실히 기준 미만일 때만 경쟁 정도와 함께 판정해요. 0이면 검색량 기준 없이 AI 판단만 써요. 아래 결과의 '최소 월간 검색량'과 같은 값이에요."><span id="aiMinVol2Text">최소 월간 검색량</span> <input type="number" id="aiMinVol2" min="0" step="10"></label></div>
              <label class="muted" style="display:flex;gap:6px;align-items:center;margin-top:6px" title="AI가 브리프에서 뽑은 씨앗 단어마다 네이버 키워드 도구·자동완성·관련 검색어를 조회해 실제 검색 데이터를 모으고, AI가 그 안에서 고르고 빈 각도를 채워요"><input type="checkbox" id="aiSeed"> 네이버 실제 검색 데이터로 서칭하기 (키워드 도구 · 자동완성 · 관련 검색어)</label>
              <label class="muted" style="display:flex;gap:6px;align-items:center;margin-top:6px" title="웹 검색이 되는 로그인형 AI(Claude 또는 GPT)가 브리프 주제를 먼저 조사해요: 공식 페이지·이벤트 조건, 후기·커뮤니티 표현, 경쟁 광고 문구. 그 결과로 씨앗 단어를 정해요. 1~3분 더 걸리고 구독 사용량을 더 써요"><input type="checkbox" id="aiWeb"> AI가 웹을 먼저 조사하기 (1~3분 더)<span id="aiWebWho" style="font-size:12px"></span></label>
              </details>
              <div id="aiGuideSendNote" class="muted hidden">생성을 누르면 브리프가 선택한 AI로 전송돼요. 광고 등록·입찰 변경은 하지 않아요.</div>
              <div id="aiModel" class="ai-model-row"></div>
              <div class="ai-gen-method"><label class="ai-gen-count" for="aiMethod" title="AI가 목록 작성: 지금까지 쓰던 방식이에요 (AI가 실제 데이터를 참고해 목록을 직접 써요). 실제 데이터 우선: 네이버에서 실제 키워드를 전부 모아 규칙으로 거른 뒤, AI는 브리프에 맞는지 분류만 해요">생성 방식 <select id="aiMethod" class="inp"><option value="ai">AI가 목록 작성</option><option value="data">실제 데이터 우선 (새)</option></select></label><label class="ai-gen-count hidden" for="aiPoolMax" id="aiPoolWrap">AI 분류 최대 <select id="aiPoolMax" class="inp" aria-describedby="aiCountHint">${[300, 600, 1000].map((n) => `<option value="${n}">${n.toLocaleString('ko-KR')}개</option>`).join('')}</select></label></div>
              <div id="aiDataOpts" class="ai-data-opts hidden"><label class="inl"><input type="checkbox" id="aiDataHop"> 핵심 키워드로 한 번 더 넓히기</label><label class="inl"><input type="checkbox" id="aiDataGap"> 빈 의도는 AI가 새로 짓기 <span class="muted" id="aiDataGapHint">(검색량이 최소 기준을 넘는 것만 넣어요)</span></label></div>
              <div class="ai-gen-actions">
                <label class="ai-gen-count" for="aiCount" id="aiCountWrap">생성 개수 <select id="aiCount" class="inp" aria-describedby="aiCountHint">${[30, 50, 80, 100, 150].map((n) => `<option value="${n}">${n}개</option>`).join('')}</select></label>
                <button class="btn pri" id="aiGen">키워드 생성</button>
                <button class="btn" id="aiMore">이어서 더 생성</button>
                <button class="btn hidden" id="aiStop">중지</button>
                <span class="muted" id="aiMsg" style="align-self:center"></span>
              </div>
              <p id="aiCountHint" class="muted ai-gen-count-hint">후보 목표 개수예요. 중복·제외 조건에 따라 적게 나올 수 있어요.</p>
              ${progHTML('aiProg')}
              <details class="ai-plan hidden" id="aiPlan" open><summary>AI 탐색 계획</summary><div id="aiPlanBody"></div></details>
            </div>
            <div class="card"><h3>② 기존 키워드 (중복 검사용) <span class="muted" id="exCount"></span></h3>
              <div class="drop" id="aiDrop" data-file-drop>엑셀(xlsx), CSV, 메모장(txt) 파일을 끌어다 놓거나 <label class="ext" style="cursor:pointer">파일 선택<input type="file" id="aiFile" accept=".xlsx,.xlsm,.csv,.txt,.tsv,.xls" multiple hidden></label><div class="muted" style="margin-top:4px">파일은 이 PC 안에서만 읽어요</div></div>
              <div id="aiPick"></div>
              <div style="margin-top:10px">
                <label class="muted" style="font-size:12px">직접 붙여넣기</label>
                <textarea id="aiPaste" class="inp" rows="3" placeholder="키워드를 줄바꿈이나 쉼표로 구분해서 붙여넣기" style="margin-top:4px"></textarea>
                <div style="display:flex;gap:6px;margin-top:6px">
                  <input id="aiPasteName" class="inp" placeholder="목록 이름 (비우면 '붙여넣기 + 시각')" maxlength="80" style="flex:1">
                  <button class="btn" id="aiPasteAdd">목록에 추가</button>
                </div>
              </div>
              <div id="aiSources" style="margin-top:10px"></div>
            </div>
          </div>
        </div>
        <div class="sec"><h2>결과 <span class="muted" style="font-size:13px;font-weight:500" id="aiSummary"></span></h2>
          <div class="card ai-fb hidden" id="aiFbCard">
            <div class="ai-fb-h"><b>AI에게 의견 주기</b><span class="muted">결과를 보고 원하는 방향을 말하면 반영해서 다시 찾아요. 의견은 이 탭에 쌓여서 다음 생성·조건 재검증에도 계속 반영돼요.</span></div>
            <div class="ai-fb-log hidden" id="aiFbLog"></div>
            <div class="ai-fb-quick" id="aiFbQuick"><button type="button" class="chip click" data-fbq="더 짧은 대표 키워드 위주로">더 짧은 대표 키워드 위주로</button><button type="button" class="chip click" data-fbq="더 구체적인 롱테일로">더 구체적인 롱테일로</button><button type="button" class="chip click" data-fbq="검색량이 큰 표현 위주로">검색량이 큰 표현 위주로</button><button type="button" class="chip click" data-fbq="아직 안 다룬 다른 각도로">아직 안 다룬 다른 각도로</button><button type="button" class="chip click" data-fbq="브랜드 없는 일반 키워드도">브랜드 없는 일반 키워드도</button><button type="button" class="chip click" data-fbq="비슷한 표현은 줄여 줘">비슷한 표현은 줄여 줘</button></div>
            <textarea id="aiFbText" class="inp" rows="2" placeholder="예: 혜택 얘기는 충분해요. 발급 절차·준비물 쪽을 더 찾아 주세요. '무료'가 들어간 건 빼 주세요. (Ctrl+Enter로 더 찾기)"></textarea>
            <div class="ai-fb-row">
              <label class="inl"><input type="checkbox" id="aiFbLiked" checked> 체크한 키워드를 '이런 결로 더' 예시로 같이 보내기 <span class="muted" id="aiFbLikedN"></span></label>
              <span style="flex:1"></span>
              <button class="btn" id="aiFbRedo" title="체크한 키워드와 '적합(직접)'은 남기고 나머지를 새 결과로 바꿔요">의견 반영해서 다시 만들기</button>
              <button class="btn pri" id="aiFbMore" title="지금 결과는 그대로 두고 의견에 맞는 키워드를 더 찾아요">의견 반영해서 더 찾기</button>
              <button type="button" class="btn hidden" id="aiFbStop" aria-controls="aiFbProg">중지</button>
            </div>
            ${progHTML('aiFbProg')}
          </div>
          <div class="card">
            <div class="verify-bar vb-first">
              <button class="btn pri" id="aiVerify">조건 재검증 (AI)</button>
              <button class="btn hidden" id="aiVStop">중지</button>
              <label class="mv" title="월간 검색량(PC+Mobile)이 확실히 기준 미만일 때만 경쟁 정도와 함께 판정해요. 0이면 검색량 기준 없이 AI 판단만 써요."><span id="aiMinVolText">최소 월간 검색량</span> <input type="number" id="aiMinVol" min="0" step="10"></label>
              <button class="btn" id="aiVReset">검증 기록 지우기</button>
              <span class="muted" id="aiVHelp" style="flex-basis:100%"></span>
               <span class="muted" id="aiVMsg" style="flex-basis:100%" aria-live="polite"></span>
              <div style="flex-basis:100%">${progHTML('aiVProg')}</div>
            </div>
            <div class="frow"><span class="flabel">중복 검사</span><div class="chips" id="aiFilters"></div></div>
            <div class="frow"><span class="flabel" id="aiVHeading">조건 검증</span><div class="chips" id="aiVFilters"></div></div>
            <div id="aiFitFilters" class="frow hidden"><span class="flabel">AI 분류</span><div class="chips" id="aiFitChips"></div></div>
            <div id="aiPersonaFilters" class="frow ai-persona-filters hidden" aria-label="페르소나 결과 필터">
              <label>유형 <select class="hsel" id="aiTailFilter"><option value="">전체</option><option value="short">숏테일</option><option value="long">롱테일</option></select></label>
              <label>타깃 <select class="hsel" id="aiTargetFilter"><option value="">전체</option></select></label>
              <label>발굴 상태 <select class="hsel" id="aiReviewFilter"><option value="">전체</option><option value="candidate">검토 후보</option><option value="hold">보류·제외 검토</option></select></label>
               <label>월간 검색량 상태 <select class="hsel" id="aiVolumeFilter"><option value="">전체</option><option value="met">기준 충족</option><option value="below">기준 미달</option><option value="uncertain">기준 충족 여부 미확인</option><option value="missing">검색량 미확인</option><option value="checked">조회됨 (기준 끔)</option></select></label>
              <span class="muted" id="aiPersonaCount"></span>
            </div>
            ${SearchTrend.markup}
              <div id="aiFbar" style="margin-top:8px"></div>
            <div class="toolbar" style="margin-top:10px">
              <input id="aiManual" placeholder="후보 직접 추가 (쉼표로 구분)" style="flex:1;min-width:180px">
              <button class="btn" id="aiManualAdd">추가</button>
              <span style="flex:1"></span>
              <button class="btn hidden" id="aiDel">선택 삭제</button>
              <button class="btn" id="aiClear">결과 비우기</button>
              <button class="btn pri" id="aiXlsx">엑셀 다운로드</button>
              <button class="btn" id="aiTxt" title="지금 필터에 맞는 키워드만, 한 줄에 하나씩">TXT</button>
            </div>
            <div class="tbl-wrap" style="max-height:680px"><table class="rel" id="aiTbl"></table></div>
            <div class="act-bar" id="aiActBar">
              <span class="act-cnt" id="aiActCnt">체크한 키워드 없음</span>
              <button class="btn act-ic" id="aiFp" type="button" title="집중 피킹 (↑↓ 이동 · Space 체크/해제 · Esc 끝내기)" aria-label="집중 피킹"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M3 9V5a2 2 0 0 1 2-2h4M15 3h4a2 2 0 0 1 2 2v4M21 15v4a2 2 0 0 1-2 2h-4M9 21H5a2 2 0 0 1-2-2v-4"/></svg></button>
              <span class="act-sep"></span>
              <button class="btn" id="aiMixBtn" title="AI 판정이 엇갈린 키워드를 적합/부적합/보류로 직접 정해요">엇갈림 정리</button>
              <button class="btn act-bad" id="aiSelBad" title="한 번도 적합 판정을 못 받은 키워드를 모두 체크해요">부적합 선택</button>
              <span class="act-sep"></span>
              <button class="btn act-ok" id="aiOkSel" title="체크한 키워드를 '적합 (직접)'으로 확정해요. 다음 재검증에서 빠지고, AI에게 예시로 전달돼요.">체크한 키워드 적합으로</button>
              <button class="btn" id="aiRejSel" title="체크한 키워드를 결과에서 빼고 이 탭의 제외 목록에 넣어요. 다음 생성부터 다시 나오지 않아요.">체크한 키워드 제외</button>
              <button class="btn act-del" id="aiDel2">체크한 키워드 삭제</button>
            </div>
            <details class="rej" id="aiRejBox"><summary id="aiRejSum"></summary><div id="aiRej"></div></details>
            <div class="muted" style="margin-top:8px;line-height:1.7">
              <b>중복</b>: 띄어쓰기·대소문자·기호만 다른 경우 &nbsp;|&nbsp; <b>유사</b>(확인 필요): 어순만 다르거나, 기존 키워드를 포함하거나, 포함되거나, 1글자만 다른 경우 &nbsp;|&nbsp;
              <b>의미 중복</b>: AI가 검색 의도가 같다고 판단한 경우 &nbsp;|&nbsp; <b>조건 검증</b>: 점 하나가 재검증 1회 (초록 적합, 빨강 부적합). 글자 수 범위는 PC에서 따로 확인해요. 키워드를 누르면 분석기에서 바로 분석해요.
            </div>
          </div>
        </div>
      </main>
     </div>
     <div class="ctx hidden" id="aiCtx"></div>`;
    document.body.insertBefore(view, $('#modalBg'));

    $('#aiLenMin').oninput = () => lenUI('min');
    $('#aiLenMax').oninput = () => lenUI('max');
    $('#aiLenMin').onchange = $('#aiLenMax').onchange = () => save();
    // 적는 즉시 저장 (입력을 멈추고 0.5초 뒤) + 칸을 벗어날 때 + 창을 닫거나 새로고침할 때
    let typeT = null;
    const saveSoon = () => { clearTimeout(typeT); AI.typing = true; typeT = setTimeout(save, 500); };
    const saveNow = () => { clearTimeout(typeT); save(); };
    ['aiTopic', 'aiExamples', 'aiCount', 'aiRefMode', 'aiPos', 'aiNeg', 'aiMinVol', 'aiBanN', 'aiBanG'].forEach((id) => { $('#' + id).addEventListener('input', saveSoon); $('#' + id).onchange = saveNow; });
    addEventListener('pagehide', saveNow);
    // AI에게 의견 주기
    const sendFb = (mode) => {
      if (AI.busy) return;
      const text = $('#aiFbText').value.trim();
      const liked = $('#aiFbLiked').checked ? AI.items.filter((it) => it._sel).map((it) => it.keyword).slice(0, 80) : [];
      if (!text && !liked.length) { $('#aiFbText').focus(); return msgFb('의견을 적거나, 좋은 키워드를 체크해 주세요.'); }
      generate(mode === 'more', { text: text || '체크한 키워드와 같은 결로 더 찾아 주세요', liked, mode });
    };
    $('#aiFbMore').onclick = () => sendFb('more');
    $('#aiFbRedo').onclick = () => sendFb('redo');
    $('#aiFbText').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendFb('more'); } };
    $$('#aiFbQuick [data-fbq]').forEach((b) => (b.onclick = () => { const t = $('#aiFbText'); t.value = (t.value.trim() ? t.value.trim() + ' ' : '') + b.dataset.fbq + '.'; t.focus(); }));
    $('#aiFbLog').onclick = (e) => { const x = e.target.closest('[data-fbx]'); if (!x || AI.busy) return; AI.cur.feedback?.splice(+x.dataset.fbx, 1); save(); drawFb(); };
    addEventListener('beforeunload', saveNow);
  // 생성 · 재검증 중에 탭을 닫거나 새로고침하면 이번 결과가 사라지므로 한 번 묻기
  addEventListener('beforeunload', (e) => { if (AI.busy) { e.preventDefault(); e.returnValue = ''; } });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });
    AI.guide = window.AiBriefUI.mount($('#aiBriefGuide'), {onChange:saveSoon, onReview:saveNow,
      suggestQuestions: async (topic, {signal}={}) => {
        const provider = $('#aiProvSel')?.value || AICFG.provider;
        const model = $('#aiModelSel')?.value ?? AICFG.models[provider] ?? '';
        if (provider !== 'gemini') throw new Error('질문 초안은 Gemini API에서만 받을 수 있어요. 모델을 바꾸거나 질문을 직접 적어 주세요.');
        if (!model) throw new Error('질문을 만들 Gemini 모델을 먼저 골라 주세요.');
        const j = await postJson('/api/ai/brief-questions', {topic,provider,model}, signal);
        return j.questions;
      }});
    $('#aiModeGuided').onclick = () => changeBriefMode('guided');
    $('#aiModeDirect').onclick = () => changeBriefMode('direct');
    for (const [id,key] of [['aiTailFilter','tailFilter'],['aiTargetFilter','targetFilter'],['aiReviewFilter','reviewFilter'],['aiVolumeFilter','volumeFilter']]) $('#'+id).onchange = e => { AI[key]=e.target.value; draw(); };
    $('#aiTrendRun').onclick = runSearchTrend;
    $('#aiTrendStop').onclick = () => trendJob?.controller.abort();
    $('#aiTrendAll').onclick = () => { AI.trendOnly=false; draw(); };
    $('#aiTrendRecommended').onclick = () => { AI.trendOnly=true; draw(); };
    const setTrendLimits = (event) => {
      const before=SearchTrend.limits(AI.cur.trendLimits);
      const raw={mid:$('#aiTrendMid').value || before.mid,high:$('#aiTrendHigh').value || before.high};
      if (event.target.id === 'aiTrendHigh' && +raw.high < +raw.mid) raw.mid = raw.high;
      AI.cur.trendLimits = SearchTrend.limits(raw);
      if(!AI.cur.draft) persist();
      syncTrendInputs(); draw();
    };
    $('#aiTrendMid').onchange = setTrendLimits;
    $('#aiTrendHigh').onchange = setTrendLimits;
    $('#aiGen').onclick = () => generate(false);
    $('#aiMore').onclick = () => generate(true);
    $('#aiMethod').onchange = () => { localStorage.setItem('aiMethod', $('#aiMethod').value); setMethod(); saveNow(); };
    ['aiPoolMax', 'aiDataHop', 'aiDataGap'].forEach((id) => { $('#' + id).onchange = saveNow; });
    $('#aiFile').onchange = (e) => handleFiles([...e.target.files]);
    $('#aiPasteAdd').onclick = async () => {
      const button=$('#aiPasteAdd'), paste=$('#aiPaste'), input=$('#aiPasteName');
      const raw=paste.value, rawName=input.value, ks=splitList(raw);
      if (!ks.length || button.disabled) return;
      const nm=rawName.trim().slice(0,80) || '붙여넣기 '+new Date().toLocaleTimeString('ko-KR');
      button.disabled=true;
      const saved=await addSource(nm,ks);
      button.disabled=false;
      if (!saved) return;
      if (paste.value===raw) paste.value='';
      if (input.value===rawName) input.value='';
      toast("'"+nm+"' 목록에 "+saved.source.keywords.length.toLocaleString('ko-KR')+'개를 추가했어요','ok');
    };
    $('#aiManualAdd').onclick = async () => {
      const ks = splitList($('#aiManual').value);
      const r = addItems(ks.map((k) => ({ keyword: k, intent: '', reason: '', source: '직접' })));
      $('#aiManual').value = '';
      msg(`${r.added}개 추가${r.dropped ? `, 결과 안에서 겹친 ${r.dropped}개 제외` : ''}`);
      if (AI.hasAd && r.keys.length) await attachVolumes(r.keys);
    };
    $('#aiVerify').onclick = verify;
    $('#aiVReset').onclick = async () => { if (await uiConfirm('이 탭의 재검증 기록과 직접 판정을 모두 지울까요?')) { AI.items.forEach((it) => { delete it.checks; delete it.decision; }); save(); draw(); } };
    $('#aiMixBtn').onclick = () => openMixed(false);
    $('#aiDel').onclick = async () => {
      const selItems = AI.items.filter((it) => it._sel);
      const n = selItems.length;
      if (!n) return alert('삭제할 키워드를 먼저 체크하세요.');
      const nBad = selItems.filter(isBad).length;
      if (!await uiConfirm(`체크한 키워드 ${n}개를 삭제할까요?${nBad ? `\n그중 부적합 ${nBad}개는 이 탭의 제외 목록에 저장돼서 다시 생성되지 않아요.` : ''}`)) return;
      rejectItems(selItems);
      AI.items = AI.items.filter((it) => !it._sel);
      if (AI.vfilter !== '전체' && !viewRows().length) AI.vfilter = '전체';
      save(); draw();
      vmsg(`${n}개를 삭제했어요.${nBad ? ` 부적합 ${nBad}개는 제외 목록에 저장했어요.` : ''}`);
    };
    $('#aiSelBad').onclick = selectBad;
    $('#aiOkSel').onclick = () => {
      const sel=AI.items.filter(it=>it._sel&&!isHeld(it));
      if (!sel.length) return toast('적합으로 바꿀 키워드를 먼저 체크하세요.', 'warn');
      for (const it of sel) { it.decision = { pass: true, reason: '직접 적합', at: Date.now() }; it._sel = false; }
      save(); draw();
      toast(`${sel.length}개를 '적합 (직접)'으로 바꿨어요`, 'ok');
    };
    $('#aiFp').onclick = () => { const FP = window.FocusPick; if (!FP) return; if (FP.on) FP.stop(); else FP.start($('#aiTbl')); };
    $('#aiDel2').onclick = () => $('#aiDel').click();
    $('#aiRejSel').onclick = rejectChecked;
    $('#aiMinVol').addEventListener('change', () => {save();draw();});
    // 위(생성하면서 재검증) · 아래(결과의 조건 재검증) 최소 월간 검색량 연동
    const mvA = $('#aiMinVol'), mvB = $('#aiMinVol2');
    mvB.addEventListener('input', () => { mvA.value = mvB.value; mvA.dispatchEvent(new Event('input', { bubbles: true })); });
    mvB.addEventListener('change', () => { mvA.value = mvB.value; mvA.dispatchEvent(new Event('change', { bubbles: true })); });
    mvA.addEventListener('input', () => { mvB.value = mvA.value; });
    mvA.addEventListener('change', () => { mvB.value = mvA.value; });
    const avDim = () => mvB.closest('.av-mv').classList.toggle('off', !isGuided() && !$('#aiAutoVerify').checked);
    $('#aiAutoVerify').addEventListener('change', avDim); setTimeout(avDim);
    // 기존 키워드를 Gemini에 보내기: 기본 켜짐, 마지막 선택을 기억
    AI.fb = FilterBar($('#aiFbar'), { ranges: [['total', '월간 검색량'], ['pc', 'PC 검색량'], ['mo', '모바일 검색량'], ['len', '글자 수']], main: ['total', 'len'], onChange: () => draw() });
    const se = $('#aiSendExisting');
    se.onchange = () => localStorage.setItem(AI.briefMode==='guided'?'aiBriefSendExisting':'aiSendExisting', se.checked ? '1' : '0');
    $('#aiClear').onclick = async () => {
      const nBad = AI.items.filter(isBad).length;
      if (!await uiConfirm(`이 탭의 결과를 모두 지울까요? (기존 키워드 목록은 그대로)${nBad ? `\n부적합 ${nBad}개는 제외 목록에 남아서 다시 생성되지 않아요.` : ''}`)) return;
      rejectItems(AI.items);
      AI.items = []; save(); draw();
    };
    // 키워드 도구로 시작: 기본 켜짐, 결과에 넣을 연관 키워드 수 기본 30개 (마지막 선택 기억)
    $('#aiSeed').checked = localStorage.getItem('aiSeed') !== '0';
    $('#aiSeed').onchange = (e) => localStorage.setItem('aiSeed', e.target.checked ? '1' : '0');
    $('#aiWeb').onchange = e => localStorage.setItem(AI.briefMode==='guided'?'aiBriefWeb':'aiWeb', e.target.checked ? '1' : '0');
    // 웹 조사 AI: 자동 (지금 고른 AI가 Claude·GPT면 그것, 아니면 Claude → GPT)
    const fillWebProv = () => fetch('/api/ai/web-info').then((x) => x.json()).then((j) => {
      const w = $('#aiWebWho'); if (w) w.textContent = j.name ? ` · 조사: ${j.name}` : ' · 웹 조사 되는 AI(Claude·GPT 로그인형) 없음';
      $('#aiWeb').disabled = !j.name;
      if (!j.name) $('#aiWeb').checked = false;
      else syncGuidePreferences();
    }).catch(() => {});
    fillWebProv();
    window.__fillWebProv = fillWebProv; // AI를 바꾸면 '자동'이 누구인지 다시 표시 (refreshModel에서 부름)
    // 생성하면서 조건 재검증: 새 작업은 끔, 실제 선택은 작업에 보관
    $('#aiAutoVerify').addEventListener('change', saveNow);
    $('#aiXlsx').onclick = exportXlsx;
    $('#aiTxt').onclick = () => {
      if (!AI.items.length) return alert('내보낼 결과가 없어요');
      const name = (AI.cur.name || 'AI키워드').replace(/[\\/:*?"<>|]/g, '').slice(0, 30);
      const tag=exportFilters();
      downloadTxt(viewRows().map((it) => it.keyword), `${name}_${tag ? tag + '_' : ''}${new Date().toISOString().slice(0, 10)}`);
    };

    $('#aiTitle').oninput = (e) => { if (AI.cur) { window.WorkTitle.apply(AI.cur, e.target.value); save(); } };

    // 우클릭 메뉴 닫기
    document.addEventListener('click', (e) => { if (!e.target.closest('#aiCtx')) $('#aiCtx').classList.add('hidden'); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#aiCtx').classList.add('hidden'); });
    window.addEventListener('scroll', () => $('#aiCtx').classList.add('hidden'), true);

    // 헤더 버튼
    const btn = document.createElement('button');
    btn.className = 'ghost'; btn.id = 'aiBtn'; btn.textContent = 'AI 키워드 생성기';
    btn.onclick = () => showAI($('#aiView').classList.contains('hidden'));
    $('.top-actions').prepend(btn);

    load();
    openTab(newDraft()); // 들어올 때는 항상 새 탭
    drawSources();
    loadSources({migrate:true});
    refreshModel();
    if (location.hash === '#ai') showAI(true);
  }

  function lenUI(moved) {
    let a = +$('#aiLenMin').value, b = +$('#aiLenMax').value;
    if (a > b) { if (moved === 'min') $('#aiLenMax').value = b = a; else $('#aiLenMin').value = a = b; }
    const pct = (v) => ((v - 2) / 28) * 100;
    $('#aiLenFill').style.left = pct(a) + '%';
    $('#aiLenFill').style.width = pct(b) - pct(a) + '%';
    $('#aiLenTxt').textContent = a === 2 && b === 30 ? '제한 없음 (2~30자)' : a === b ? `${a}자만` : `${a} ~ ${b}자`;
    $('#aiLenMin').style.zIndex = a >= 29 ? 3 : 2;
  }

  function fillForm(f) {
    f = { ...DEFAULT_FORM, ...f };
    $('#aiTopic').value = f.topic;
    $('#aiExamples').value = f.examples;
    $('#aiCount').value = String(f.count);
    $('#aiRefMode').value = f.refMode === 'expand' ? 'expand' : 'ref';
    $('#aiPos').value = f.pos || '';
    $('#aiNeg').value = f.neg || '';
    { const B = window.SETTINGS?.rules?.banned || {}; $('#aiBanN').checked = f.banN ?? B.naverOn !== false; $('#aiBanG').checked = f.banG ?? B.googleOn !== false; banCount(); }
    $('#aiLenMin').value = f.minLen;
    $('#aiLenMax').value = f.maxLen;
    $('#aiMinVol').value = f.minVol; $('#aiMinVol2').value = f.minVol;
    $('#aiAutoVerify').checked = f.autoVerify === true;
    $('#aiMethod').value = f.method === 'data' ? 'data' : 'ai';
    $('#aiPoolMax').value = ['300', '600', '1000'].includes(String(f.poolMax)) ? String(f.poolMax) : '600';
    $('#aiDataHop').checked = f.dataHop !== false;
    $('#aiDataGap').checked = f.dataGap !== false;
    setMethod();
    $('#aiMinVol2').closest('.av-mv').classList.toggle('off', !$('#aiAutoVerify').checked);
    AI.guide.load(f.briefV1);
    setBriefMode(f.briefMode==='guided'?'guided':'direct');
    lenUI();
  }
  // 생성 방식: AI가 목록 작성(기존) · 실제 데이터 우선(ai-data.js)
  const COUNT_HINT = { ai: '후보 목표 개수예요. 중복·제외 조건에 따라 적게 나올 수 있어요.', data: '네이버에서 모은 실제 키워드를 기존 키워드 · 제외 목록 · 금지어 · 최소 월간 검색량으로 먼저 거른 뒤, 이 개수까지 AI가 브리프에 맞는지 분류해요. 맞는 키워드는 개수 제한 없이 다 넣어요.' };
  function setMethod() {
    const data = $('#aiMethod').value === 'data';
    $('#aiCountWrap').classList.toggle('hidden', data);
    $('#aiPoolWrap').classList.toggle('hidden', !data);
    $('#aiDataOpts').classList.toggle('hidden', !data);
    $('#aiSeed').closest('label').classList.toggle('hidden', data);
    $('#aiCountHint').textContent = data && isGuided() ? '네이버에서 모은 실제 키워드를 AI가 브리프로 분류해요. 검색량 미달·미확인 표현은 버리지 않고 결과에서 따로 확인해요.' : COUNT_HINT[data ? 'data' : 'ai'];
    $('#aiMore').title = data ? '아직 분류하지 않은 실제 키워드를 이어서 분류하고, 다른 핵심 키워드로 더 넓혀요' : '';
  }
  function syncGuidePreferences() {
    const guided=AI.briefMode==='guided';
    $('#aiSendExisting').checked=guided ? localStorage.getItem('aiBriefSendExisting')==='1' : localStorage.getItem('aiSendExisting')!=='0';
    $('#aiWeb').checked=!$('#aiWeb').disabled && (guided ? localStorage.getItem('aiBriefWeb')==='1' : localStorage.getItem('aiWeb')!=='0');
  }
  function setBriefMode(mode) {
    if(mode!=='guided') AI.guide?.cancelSuggestion?.();
    AI.briefMode=mode;
    const guided=mode==='guided';
    $('#aiBriefGuide').classList.toggle('hidden',!guided);
    $('#aiFreeBrief').classList.toggle('hidden',guided);
    $('#aiGuideSendNote').classList.toggle('hidden',!guided);
    $('#aiBriefLabel').textContent=guided?'① 키워드 생성':'① 브리프';
    $('#aiModeGuided').setAttribute('aria-pressed',String(guided));
    $('#aiModeDirect').setAttribute('aria-pressed',String(!guided));
    $('#aiModeGuided').classList.toggle('on',guided);
    $('#aiModeDirect').classList.toggle('on',!guided);
    $('#aiGenDetails').open=!guided;
    const minVol2 = $('#aiMinVol2');
    minVol2.closest('label').classList.toggle('off', !guided && !$('#aiAutoVerify').checked);
    minVol2.closest('label').title = guided ? '검색량 상태를 나눠 보는 기준이에요. 0이면 기준을 끄고, 미달·미확인 후보도 남겨요.' : '확실히 기준 미만일 때만 검색량을 재검증에 반영해요.';
    $('#aiMinVol2Text').textContent = guided ? '월간 검색량 검토 기준' : '최소 월간 검색량';
    const auto = $('#aiAutoVerify');
    $('#aiAutoVerifyText').textContent = guided ? '생성한 후보의 브리프 관련성도 AI로 재검토' : '생성하면서 조건 재검증까지 하기 (진행은 막대 하나로)';
    auto.closest('label').title = guided ? '브리프 관련성만 AI로 한 번 더 확인해요. 월간 검색량은 별도로 표시해요.' : '생성이 끝나면 새 키워드를 이 탭의 주제·예시·요청 사항과 최소 월간 검색량으로 판정해요.';
    $('#aiDataGapHint').textContent = guided ? '(검색량 미달·미확인 후보도 남겨요)' : '(검색량이 최소 기준을 넘는 것만 넣어요)';
    $('#aiVMsg').textContent = '';
    setMethod();
    syncGuidePreferences();
  }
  function changeBriefMode(mode) {
    if (AI.busy || mode===AI.briefMode) return;
    setBriefMode(mode); save(); drawPlan(); draw();
  }
  function lockBrief(on) {
    AI.guide.setBusy(on);
    for (const id of ['aiModeGuided','aiModeDirect','aiTopic','aiExamples','aiRefMode','aiPos','aiNeg','aiCount','aiLenMin','aiLenMax','aiBanN','aiBanG','aiSendExisting','aiAutoVerify','aiMinVol','aiMinVol2','aiVerify','aiVReset','aiMethod','aiPoolMax','aiDataHop','aiDataGap']) { const el = $('#'+id); if (el) el.disabled = on; }
  }
  // 설정의 금지 키워드 (켠 것만)
  function bannedList(f) {
    const B = window.SETTINGS?.rules?.banned || {};
    const on = (v, d) => (v ?? d !== false);
    return [...new Set([...(on(f?.banN, B.naverOn) ? splitList(B.naver || '') : []), ...(on(f?.banG, B.googleOn) ? splitList(B.google || '') : [])].map((x) => x.trim()).filter(Boolean))];
  }
  const isQuoted = (w) => /^["“”'‘’].+["“”'‘’]$/.test(w);
  const unQ = (w) => (isQuoted(w) ? w.slice(1, -1).trim() : w);
  // AI에 보내는 Negative = 직접 쓴 것 + 금지 키워드 (AI 지시가 너무 길어지지 않게 금지 키워드는 300개까지)
  const negAll = (f) => [...splitList(f.neg), ...bannedList(f).map(unQ).slice(0, 300)];
  function banCount() {
    const B = window.SETTINGS?.rules?.banned || {};
    const c = (t) => splitList(t || '').length;
    const n = c(B.naver), g = c(B.google);
    $('#aiBanNc').textContent = n ? n.toLocaleString('ko-KR') + '개' : '(비어 있음)';
    $('#aiBanGc').textContent = g ? g.toLocaleString('ko-KR') + '개' : '(비어 있음)';
  }
  window.__AI_banCount = () => { try { banCount(); } catch {} };
  function readForm() {
    const briefV1=AI.guide.read();
    return { briefMode:AI.briefMode, ...(AI.briefMode==='guided'||Brief.hasContent(briefV1) ? {briefV1} : {}), topic: $('#aiTopic').value, examples: $('#aiExamples').value, count: $('#aiCount').value, extra: '', refMode: $('#aiRefMode').value, pos: $('#aiPos').value, neg: $('#aiNeg').value, banN: $('#aiBanN').checked, banG: $('#aiBanG').checked, minLen: +$('#aiLenMin').value, maxLen: +$('#aiLenMax').value, autoVerify: $('#aiAutoVerify').checked, minVol: Math.max(0, Math.round(+$('#aiMinVol').value || 0)), method: $('#aiMethod').value === 'data' ? 'data' : 'ai', poolMax: $('#aiPoolMax').value, dataHop: $('#aiDataHop').checked, dataGap: $('#aiDataGap').checked };
  }

  // ---------------------------------------------------------------- 탭 (왼쪽 사이드바)
  function openTab(s) {
    AI.cur = s;
    AI.filter = '전체'; AI.vfilter = '전체'; AI.sort = { key: '', dir: 1 }; AI.tailFilter=AI.targetFilter=AI.reviewFilter=AI.volumeFilter=''; AI.fitFilter=''; AI.fb?.reset();
    fillForm(s.form);
    AI.trendOnly=false; syncTrendInputs();
    $('#aiTitle').value = s.custom ? s.name : '';
    drawPlan();
    $('#aiMsg').textContent = '';
    $('#aiProg').classList.add('hidden');
    $('#aiFbProg').classList.add('hidden');
    $('#aiVProg').classList.add('hidden');
    recheckAll();
    draw();
    drawSide();
    if ($('#aiSources')) drawSources();
  }
  function guardBusy() {
    if (AI.busy) { alert(`${AI.busy} 중에는 탭을 바꿀 수 없어요. 끝나거나 중지한 뒤에 바꿔 주세요.`); return true; }
    return false;
  }
  function drawSide() {
    const side = $('#aiSide');
    if (!side) return;
    const fmtD = (t) => { const d = new Date(t); const today = new Date().toDateString() === d.toDateString(); return today ? d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : `${d.getMonth() + 1}.${d.getDate()}`; };
    const item = (s) => `<div class="sit ${AI.cur === s ? 'on' : ''}" data-sid="${s.id}" title="${esc(s.name)} (우클릭: 고정·이름 변경·삭제)">
        <div class="sn">${s.pinned ? PIN : ''}<span>${esc(s.name)}</span></div>
        <div class="sm">${s.draft ? '작성 중' : `키워드 ${s.items.length}개 · ${fmtD(s.updatedAt)}`}</div></div>`;
    const pinned = AI.sessions.filter((s) => s.pinned).sort((a, b) => b.updatedAt - a.updatedAt);
    const recent = AI.sessions.filter((s) => !s.pinned).sort((a, b) => b.updatedAt - a.updatedAt);
    side.innerHTML = `<button class="btn pri newbtn" id="sideNew">+ 새 탭</button>
      ${AI.cur?.draft ? item(AI.cur) : ''}
      ${pinned.length ? `<div class="side-h">고정됨</div>${pinned.map(item).join('')}` : ''}
      <div class="side-h">기록</div>
      ${recent.map(item).join('') || '<div class="muted" style="padding:6px 10px;font-size:12px">키워드를 생성하면 주제별로 여기 쌓여요</div>'}`;
    $('#sideNew').onclick = () => { if (guardBusy()) return; openTab(newDraft()); AI.guide.focus?.(); };
    // 초기화: 작성하던 게 있으면 탭으로 저장하고 빈 새 탭
    window.__RESET_ai = () => {
      if (guardBusy()) return null;
      const c = AI.cur;
      save(); // 입력 칸 내용을 탭에 반영 (작성 중이면 기록으로 올라감)
      const f = c?.form || {}, had = !!c && (hasContent(c) || [f.topic, f.examples, f.pos, f.neg].some((x) => String(x || '').trim()));
      openTab(newDraft()); scrollTo(0, 0);
      return had ? `작성하던 내용은 '${c.name}' 탭에 저장해 두고 초기화했어요 (왼쪽 기록)` : '초기화했어요';
    };
    $$('.sit', side).forEach((el) => {
      const s = el.dataset.sid === AI.cur?.id ? AI.cur : AI.sessions.find((x) => x.id === el.dataset.sid);
      el.onclick = () => { if (s === AI.cur || guardBusy()) return; openTab(s); };
      el.oncontextmenu = (e) => { e.preventDefault(); if (!s.draft) showCtx(e, s); };
    });
  }
  function showCtx(e, s) {
    const m = $('#aiCtx');
    m.innerHTML = `<button data-a="pin">${s.pinned ? '고정 해제' : '상단에 고정'}</button><button data-a="rename">이름 변경</button><button data-a="del" class="danger">삭제</button>`;
    m.classList.remove('hidden');
    m.style.left = Math.min(e.clientX, innerWidth - 170) + 'px';
    m.style.top = Math.min(e.clientY, innerHeight - 130) + 'px';
    $$('button', m).forEach((b) => (b.onclick = async () => {
      m.classList.add('hidden');
      if (b.dataset.a === 'pin') { s.pinned = !s.pinned; persist(); drawSide(); }
      if (b.dataset.a === 'rename') rename(s);
      if (b.dataset.a === 'del') {
        if (!await uiConfirm(`'${s.name}' 탭을 삭제할까요? 생성된 키워드 ${s.items.length}개도 같이 지워져요.`)) return;
        if (s === AI.cur && guardBusy()) return;
        AI.sessions = AI.sessions.filter((x) => x !== s);
        persist();
        if (s === AI.cur) openTab(newDraft()); else drawSide();
      }
    }));
  }
  function rename(s) {
    const el = $(`.sit[data-sid="${s.id}"] .sn span`);
    if (!el) return;
    const inp = document.createElement('input');
    inp.value = s.name;
    el.replaceWith(inp);
    inp.focus(); inp.select();
    let done = false;
    const finish = (ok) => {
      if (done) return; done = true;
      const v = inp.value.trim();
      if (ok && v) { s.name = v.slice(0, 40); s.custom = true; if (AI.cur === s) $('#aiTitle').value = s.name; persist(); }
      drawSide();
      if (s === AI.cur) $('#aiTabName').textContent = '';
    };
    inp.onkeydown = (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
    inp.onblur = () => finish(true);
    inp.onclick = (e) => e.stopPropagation();
  }

  function showAI(on) {
    if (on) { window.__hideDup?.(); window.__hideBulk?.(); }
    $('#aiView').classList.toggle('hidden', !on);
    $('#main').classList.toggle('hidden', on);
    $('#banners').classList.toggle('hidden', on);
    $('#tabs').classList.toggle('hidden', on || !STATE);
    $('#aiBtn').textContent = on ? '← 키워드 분석' : 'AI 키워드 생성기';
    if (on) { history.replaceState(null, '', location.pathname + location.search + '#ai'); refreshModel(); }
    else history.replaceState(null, '', location.pathname + location.search);
  }
  window.showAI = showAI;

  async function refreshModel() {
    try {
      const c = await (await fetch('/api/config')).json();
      applyCfg(c);
      const p = AICFG.provider;
      AI.aiName = PROV[p].name;
      $('#aiModel').innerHTML = `AI <select id="aiProvSel" class="prov-sel hsel"></select> 모델 <select id="aiModelSel" class="model-sel hsel"></select>
        <label class="pin-tg" title="켜면 선택한 모델로만 돌려요. 바쁘면 약 70초 동안 5번 재시도하고, 그래도 안 되면 멈춰요. 끄면(기본) 바쁜 동안 같은 AI의 다른 모델로 자동 전환해요."><input type="checkbox" class="pin-cb" id="aiPin" ${c.geminiPin ? 'checked' : ''}> <span>모델 고정</span></label>
        <span id="aiModelOk" class="muted"></span>
        ${c.hasAI ? '' : `<span style="color:#b45309">${PROV[p].name} ${PROV[p].cli ? '설치·로그인 필요' : 'API 키 미설정'}</span> <a class="ext" href="#" onclick="openSettings('ai');return false">설정하기</a>`}${PROV[p].cli ? '<span class="muted" style="font-size:12px"> · 로그인형은 한 번에 20초~3분 걸려요 (모델에 따라 다름)</span>' : ''}`;
      fillProviderSelect($('#aiProvSel'));
      const sel = $('#aiModelSel');
      fillModelSelect(sel, AICFG.models[p]);
      $('#aiProvSel').onchange = (e) => setProvider(e.target.value);
      window.__fillWebProv?.();
      sel.onchange = async () => { await setModel(sel.value); $('#aiModelOk').textContent = '적용됨'; setTimeout(() => ($('#aiModelOk').textContent = ''), 1500); };
      $('#aiPin').onchange = async (e) => { await setPin(e.target.checked); $('#aiModelOk').textContent = e.target.checked ? '선택한 모델로만 돌려요' : '바쁘면 다른 모델로 자동 전환해요'; setTimeout(() => ($('#aiModelOk').textContent = ''), 2500); };
      if (c.hasAI && !MODEL_LISTS[p]) loadModels(false, p).then(() => fillModelSelect(sel, AICFG.models[p])).catch(() => {});
      $$('.ai-name').forEach((el) => (el.textContent = AI.aiName));
      AI.hasAd = !!c.hasAd; AI.hasTrendApi = !!c.hasOpen;
      draw();
    } catch {}
  }

  const splitList = (s) => [...new Set(String(s || '').split(/[\n,\t]+/).map((x) => x.trim()).filter(Boolean))];
  const msg = (t, err) => { $('#aiMsg').innerHTML = err ? `<span style="color:#b91c1c">${esc(t)}</span>` : esc(t); };
  const msgFb = (t) => window.toast?.(t, 'warn');
  const fbTexts = (s = AI.cur) => (Array.isArray(s?.feedback) ? s.feedback : []).map((f) => f.text).filter(Boolean);
  function drawFb() {
    const card = $('#aiFbCard'); if (!card || !AI.cur) return;
    const list = Array.isArray(AI.cur.feedback) ? AI.cur.feedback : [];
    card.classList.toggle('hidden', !AI.items.length && !list.length);
    const log = $('#aiFbLog');
    const html = list.map((f, i) => `<div class="fb-turn"><div class="fb-me"><span>${esc(f.text)}</span>${f.liked?.length ? `<small>좋은 예시 ${f.liked.length}개: ${esc(f.liked.slice(0, 6).join(', '))}${f.liked.length > 6 ? ' …' : ''}</small>` : ''}<button type="button" class="fb-x" data-fbx="${i}" title="이 의견 지우기 (다음 생성부터 빠져요)" aria-label="의견 지우기">×</button></div><div class="fb-ai ${f.result === '진행 중' ? 'run' : ''}">${f.mode === 'redo' ? '다시 만들기' : '더 찾기'} · ${esc(f.result || '')}</div></div>`).join('');
    if (log._aiHTML !== html) {
      const top=log.scrollTop, atEnd=log.scrollHeight-log.clientHeight-top<8;
      log.innerHTML=html; log._aiHTML=html;
      log.scrollTop=atEnd ? log.scrollHeight : top;
    }
    log.classList.toggle('hidden', !list.length);
    const n = AI.items.filter((it) => it._sel).length;
    $('#aiFbLikedN').textContent = n ? `(지금 ${n}개 체크)` : '(체크한 키워드 없음)';
    $('#aiFbMore').disabled = $('#aiFbRedo').disabled = !!AI.busy;
  }
  const vmsg = (t, err) => { $('#aiVMsg').innerHTML = err ? `<span style="color:#b91c1c">${esc(t)}</span>` : esc(t); };

  // ---------------------------------------------------------------- 생성
  function addItems(list) {
    const have = new Map(AI.items.map((it) => [norm(it.keyword), it]));
    const haveSorted = new Set(AI.items.map((it) => sortKey(norm(it.keyword))));
    let added = 0, dropped = 0;
    const keys = [];
    for (const x0 of list) {
      const x = { ...x0, keyword: RULES().generate?.noSpace === false ? String(x0.keyword || '').trim().replace(/\s+/g, ' ') : String(x0.keyword || '').replace(/\s+/g, '') }; // 설정에 따라 붙여서
      const n = norm(x.keyword);
      if (!n || have.has(n)) { dropped++; continue; }
      const sk = sortKey(n);
      if (haveSorted.has(sk) && AI.items.some((it) => { const m = norm(it.keyword); return m.length === n.length && (m + m).includes(n); })) { dropped++; continue; }
      const it = { ...x, ...checkOne(x.keyword, IDX), vol: x.vol || null, sem: null, checks: [] }; // 키워드 도구에서 온 것은 검색량을 이미 가짐
      AI.items.push(it);
      have.set(n, it); haveSorted.add(sk);
      keys.push(it.keyword);
      added++;
    }
    save(); draw();
    return { added, dropped, keys };
  }

  // 서버의 SSE 스트림을 읽어 이벤트마다 onEvent 호출, 'done' 이벤트를 반환
  async function streamPost(url, body, onEvent, signal, holder) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('event-stream')) { const j = await res.json(); if (j.error) throw new Error(j.error); return j; }
    const reader = res.body.getReader();
    if (holder) holder.reader = reader;
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop();
      for (const part of parts) {
        const line = part.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        const ev = JSON.parse(line.slice(5).trim());
        if (ev.type === 'error') throw new Error(ev.message);
        if (ev.type === 'done') return ev;
        onEvent(ev);
      }
    }
    throw new Error('서버 연결이 끊겼어요');
  }

  const postJson = async (url, body, signal) => { const j = await (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })).json(); if (j.error) throw new Error(j.error); return j; };
  function drawPlan() {
    const p = isGuided() ? AI.cur?.personaPlan : AI.cur?.plan, box = $('#aiPlan');
    if (!box) return;
    box.classList.toggle('hidden', !p);
    if (!p) return;
    $('#aiPlanBody').innerHTML = `<div><b>검색 의도</b> ${esc(p.intent || '-')}</div>${p.audience ? `<div><b>타깃</b> ${esc(p.audience)}</div>` : ''}
      ${p.personas?.length ? `<div class="ai-persona-plan">${p.personas.map(t=>`<div><b>${esc(t.name)}</b> <span class="muted">${esc(t.source)}</span> · ${esc(t.situation)}${t.need?` / 확인: ${esc(t.need)}`:''}<br><span class="muted">시드: ${esc((t.seeds||[]).join(', ')||'별도 시드 없음')} · 의도: ${esc((t.angles||[]).join(', ')||'미분류')}</span></div>`).join('')}</div>`:''}
      <div><b>각도</b> ${(p.angles || []).map((x) => `<span class="chip">${esc(x)}</span>`).join(' ')}</div>
      <div><b>씨앗 단어</b> ${(p.seeds || []).map(esc).join(', ')}</div>${(p.avoid || []).length ? `<div><b>피할 것</b> ${p.avoid.map(esc).join(', ')}</div>` : ''}
      ${(p.webFindings || []).length ? `<div><b>웹 조사</b> <span class="muted">${esc(p.webBy || '')}</span><ul style="margin:4px 0 0 18px;padding:0">${p.webFindings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${(p.webSources || []).length ? `<div class="muted" style="font-size:12px">출처: ${p.webSources.map((u, i) => { const su = window.Dom ? window.Dom.safeHref(u) : u; return su ? `<a class="ext" target="_blank" rel="noopener noreferrer" href="${esc(su)}">${i + 1}</a>` : ''; }).filter(Boolean).join(' ')}</div>` : ''}</div>` : ''}
      ${p.data ? `<div class="muted">실제 검색 데이터: 키워드 도구 ${p.data.kt.toLocaleString('ko-KR')}개 · 자동완성·관련 검색어 ${p.data.sug.toLocaleString('ko-KR')}개를 모아 AI에 보여줌</div>` : ''}`;
  }
  const isGuided = () => AI.briefMode==='guided';
  const effectiveTopic = (form) => form.briefMode==='guided' ? Brief.summary(form.briefV1) : form.topic;
  const refsFor = (form) => form.briefMode==='guided' ? Brief.payload(form.briefV1).refs : splitList(form.examples);
  const guidedSeeds = (state,refs) => Brief.words([...refs,...state.product.trim().split(/[\s,/()]+/).slice(0,8),state.adaptive?.text||state.customTopic],12);
  // 생성: ① AI가 브리프 해석(탐색 계획·씨앗 단어) → ② 분석기가 씨앗으로 네이버 실제 검색 데이터 서칭 → ③ AI가 그 안에서 고르고 빈 각도 채움 → 검색량 → 재검증
  async function generate(more, fb) {
    if (AI.busy) return;
    const form = readForm(), session = AI.cur;
    session.feedback = Array.isArray(session.feedback) ? session.feedback : [];
    const redo = !!fb && fb.mode === 'redo';
    const guided=form.briefMode==='guided', state=guided?Brief.forRequest(form.briefV1):null;
    const topic=effectiveTopic(form), refs=refsFor(form), pos=splitList(form.pos);
    const neg=[...negAll(form),...(guided ? Brief.payload(state).excludeIntents : [])];
    const refMode=!guided && form.refMode==='expand'?'expand':'ref';
    if (guided) {
      const issue=Brief.firstProblem(state);
      if (issue) { AI.guide.showProblem(); return msg(issue.message,true); }
      if (state.step!==4) return msg('대화형 브리프에서 마지막 검토 단계까지 마친 뒤 생성해 주세요.',true);
    } else if (!topic.trim()&&!refs.length) return msg('브리프를 넣어 주세요',true);
    if (!more && !redo && session.items.length && !await uiConfirm('새 후보가 준비되면 이 탭의 결과를 교체할까요? 이어서 받으려면 “이어서 더 생성”을 눌러 주세요.')) return;
    if (session!==AI.cur || AI.busy) return;
    let turn=null;
    if (fb) { $('#aiFbText').value = ''; turn={text:String(fb.text).slice(0,600),liked:fb.liked||[],mode:fb.mode,at:Date.now(),result:'진행 중'}; session.feedback.push(turn); session.feedback=session.feedback.slice(-12); }
    const fbList=fbTexts(session);
    const liked=[...new Set([...session.feedback.flatMap(f=>f.liked||[]),...session.items.filter(it=>it.decision?.pass).map(it=>it.keyword)])].slice(-80);
    const keep=redo?session.items.filter(it=>it.decision?.pass||(fb.liked||[]).includes(it.keyword)):[], keepN=keep.length;
    const replacing=!more && session.items.length>0;
    const avoid=[...refs,...(more ? session.items.map(it=>it.keyword) : keep.map(it=>it.keyword))];
    const rejected=[...(session.rejected||[]),...(replacing ? session.items.filter(isBad).map(it=>({keyword:it.keyword,reason:'이전 결과 부적합'})) : [])].slice(-150);
    const existing=$('#aiSendExisting').checked ? pickExisting(guided ? state.product : topic,refs,2000) : [];
    const b1 = $('#aiGen'), b2 = $('#aiMore'), stop = $(turn ? '#aiFbStop' : '#aiStop');
    b1.disabled = b2.disabled = true;
    stop.classList.remove('hidden');
    msg('');
    AI.busy = turn ? '의견 반영' : '키워드 생성';
    lockBrief(true); save(); drawFb();
    const auto = form.autoVerify, checkLabel = REVIEW_NAME[guided ? 'brief' : 'direct'];
    const writeEnd = auto ? 60 : AI.hasAd ? 86 : 98;
    const useData = $('#aiSeed').checked;
    const useWeb = $('#aiWeb').checked && !$('#aiWeb').disabled;
    const signature=JSON.stringify([guided?Brief.payload(state):topic,refs,refMode,pos,neg,useWeb,fbList]);
    $(turn ? '#aiProg' : '#aiFbProg').classList.add('hidden');
    const P = progress($(turn ? '#aiFbProg' : '#aiProg'), Number(form.count), '키워드 작성 중');
    const ctrl = new AbortController();
    const holder = {};
    let stopped = false, savedCandidates = '';
    stop.onclick = () => { stopped = true; P.phase('중지하는 중', undefined, true); ctrl.abort(); holder.reader?.cancel().catch(() => {}); };
    const isAbort = (e) => stopped || e.name === 'AbortError';
    try {
      // ① 브리프 해석 ("이어서 더 생성"은 이미 세운 계획을 다시 씀)
      const savedPlan=guided?session.personaPlan:session.plan;
      let plan=more&&savedPlan?.signature===signature?savedPlan:null, planFail='',web=null,webFail='';
      // ⓪ 웹 조사 (선택)
      if (!plan && useWeb) {
        P.stage(0, 16, 1, '웹 조사');
        P.phase('AI가 웹에서 브리프 주제를 조사하는 중 (1~3분)', 0, true);
        try { web = await postJson('/api/ai/web-research', {brief:topic,refs,pos,neg,webProvider:''}, ctrl.signal); }
        catch (e) { if (isAbort(e)) throw e; webFail = e.message; }
      }
      if (!plan) {
        P.stage(useWeb ? 16 : 0, useWeb ? 22 : 10, 1, '브리프 해석');
        P.phase('AI가 브리프를 읽고 탐색 계획을 세우는 중', 0, true);
        try {
          const request={brief:fbList.length?`${topic}\n\n[사용자가 결과를 보고 준 추가 의견 · 번호가 클수록 최근이고 우선]\n${fbList.map((x,i)=>`${i+1}) ${x}`).join('\n')}`:topic,refs,refMode,pos,neg,feedback:fbList,liked,web:web?{findings:web.findings,terms:web.terms}:null};
          if (guided) {
            const planned=await streamPost('/api/ai/persona-plan-stream',{...request,briefV1:state},ev=>{if(ev.type!=='progress') P.event(ev);},ctrl.signal,holder);
            const {type,...found}=planned; plan=found;
          } else plan=await postJson('/api/ai/plan',request,ctrl.signal);
          if (web) Object.assign(plan,{webFindings:web.findings,webSources:web.sources,webBy:web.by,webTerms:web.terms});
          plan.signature=signature;
          if (guided) session.personaPlan=plan; else session.plan=plan;
          save(); drawPlan();
        } catch (e) {
          if (isAbort(e) || guided&&state.personaMode==='ai') throw e;
          planFail=e.message;
          if (guided) plan={personas:Brief.people(state),seeds:guidedSeeds(state,refs),angles:[],avoid:[],webFindings:web?.findings||[]};
        }
      }
      // 실제 데이터 우선 방식 (ai-data.js): 실제 키워드 전부 모으기 → 규칙으로 거르기 → AI는 분류만 → 한 번 더 넓히기 → 빈 의도만 AI가 새로
      if (form.method === 'data') {
        if (!AI.hasAd) throw new Error('실제 데이터 우선 방식은 네이버 검색광고 API 키가 있어야 해요 (설정 › API 설정)');
        const seedWords=plan?.seeds?.length ? [...new Set([...plan.seeds,...(plan.webTerms||[]).slice(0,5)])].slice(0,25) : guided ? guidedSeeds(state,refs) : [...new Set([...topic.split(/[\s,./]+/).filter(w=>w.length>=2),...refs])].slice(0,15);
        const seeds1=guided?[...new Set([...window.AiData.shortSeeds(seedWords,Brief.payload(state).product,refs),...seedWords])].slice(0,30):seedWords;
        const rejIdx0=buildIndex(rejected.map(r=>r.keyword)), exN0=new Set(refs.map(norm));
        const negW0=[...splitList(form.neg).map(norm).filter(w=>w&&w.length<=15&&!/\s/.test(w)),...bannedList(form).filter(w=>!isQuoted(w)).map(norm).filter(Boolean)];
        const banExact0=new Set(bannedList(form).filter(isQuoted).map(w=>norm(unQ(w))).filter(Boolean));
        const plan0=plan ? {intent:plan.intent,audience:plan.audience,angles:plan.angles,avoid:plan.avoid,web:plan.webFindings||[],...(guided?{personas:plan.personas}:{})} : null;
        const common={topic,examples:refs,refMode,pos,neg,plan:plan0,feedback:fbList,liked,...(guided?{briefV1:state}:{})};
        const volumes=async keys=>{const out={};for(let i=0;i<keys.length;i+=25){const j=await postJson('/api/volumes',{keywords:keys.slice(i,i+25),persona:guided},ctrl.signal);Object.assign(out,j.volumes||{});}return out;};
        const st=await window.AiData.run({
          session, guided, Brief, intents:guided?Brief.INTENTS:window.AiData.INTENTS, plan:plan0, excluded:guided?Brief.payload(state).excludeIntents.map(Brief.key):[],
          seeds:seeds1, refs, common, genBody:{...common,existing,rejected,minLen:form.minLen,maxLen:form.maxLen},
          more:more&&!redo, keepKeys:(more?session.items:keep).map(it=>it.keyword), poolMax:Math.max(100,Number(form.poolMax)||600), hop:form.dataHop!==false, gap:form.dataGap!==false,
          minVol:guided ? 0 : form.minVol, minLen:form.minLen, maxLen:form.maxLen, charLen,
          isExisting:k=>IDX.exact.has(norm(k))||exN0.has(norm(k)), isRejected:k=>isRejected(k,rejIdx0), isNeg:k=>{const n=norm(k);return banExact0.has(n)||negW0.some(w=>n.includes(w));},
          addItems, items:()=>AI.items, volumes, streamPost, P, signal:ctrl.signal, holder, span:[useWeb?22:10, auto?66:97],
          onFirst:()=>{if(replacing){const ks=new Set(keep);rejectItems(session.items.filter(x=>!ks.has(x)));session.items=keep;AI.tailFilter=AI.targetFilter=AI.reviewFilter=AI.volumeFilter='';}},
          onAdded:n=>{savedCandidates=`${n}개 추가`;},
        });
        save(); draw();
        const added0=st.keys?session.items.slice(-st.keys):[];
        let volFail='', vr=null;
        const needVol=added0.filter(it=>!it.vol).map(it=>it.keyword);
        if (needVol.length&&!stopped) { P.stage(auto?66:97, auto?72:99, needVol.length, '검색량 조회'); volFail=await attachVolumes(needVol,P,ctrl.signal); }
        const forCheck=added0.filter(it=>!isHeld(it));
        if (auto&&forCheck.length&&!stopped) { P.stage(72,100,forCheck.length,checkLabel); AI.busy=checkLabel; vr=await verify({items:forCheck,P,stop}); }
        const interrupted=stopped||vr?.stopped;
        const head0=[webFail?`웹 조사 실패(${webFail}) → 웹 없이 진행`:web?`${web.by}가 웹 조사 (사실 ${web.findings.length}개 · 표현 ${web.terms.length}개)`:'',planFail?`브리프 해석 실패(${planFail}) → 브리프 단어로 진행`:''].filter(Boolean).join(' · ');
        const text=(head0?head0+' · ':'')+window.AiData.summary(st)+(volFail?` · 검색량 조회 실패: ${volFail}`:'')+reviewNotice(vr,checkLabel);
        if (turn) turn.result=`${st.added}개 추가${interrupted?' · 중지':''}`;
        if (!st.added&&replacing) { P.finish('조건에 맞는 새 후보 없음'); msg('조건에 맞는 새 후보가 없어 기존 결과를 그대로 뒀어요 · '+text); return; }
        P.finish(interrupted?'중지했어요 · 받은 후보는 저장했어요':`완료 · ${st.added}개 추가 (핵심 ${st.core} · 주변 ${st.adjacent}${st.gap?.kept?` · AI 새 표현 ${st.gap.kept}`:''})${vr && !vr.error ? reviewNotice(vr,checkLabel) : ''}`, interrupted?'stop':undefined);
        msg(text);
        return;
      }
      // ② 실제 검색 데이터 서칭
      let data = null, dataFail = '';
      if (useData) {
        P.stage(useWeb ? 22 : 10, useWeb ? 32 : 22, 1, '서칭');
        P.phase('씨앗 단어로 네이버 실제 검색 데이터 모으는 중 (키워드 도구 · 자동완성 · 관련 검색어)', 0, true);
        const words=plan?.seeds?.length ? [...new Set([...plan.seeds,...(plan.webTerms||[]).slice(0,5)])].slice(0,25) : guided ? guidedSeeds(state,refs) : [...new Set([...topic.split(/[\s,./]+/).filter(w=>w.length>=2),...refs])].slice(0,15);
        try {
          data=guided ? await streamPost('/api/ai/persona-research-stream',{seeds:words,refs},()=>{},ctrl.signal,holder) : await postJson('/api/ai/research',{seeds:words,refs},ctrl.signal);
          if (plan) {plan.data={kt:data.list.length,sug:data.suggest.length};drawPlan();}
        } catch (e) {if (isAbort(e)) throw e; dataFail=e.message;}
      }
      // ③ 발굴
      P.stage(useData ? (useWeb ? 32 : 22) : (useWeb ? 22 : 10), writeEnd, Number(form.count), '키워드 작성 중');
      const dataWords=(rows,n) => (rows||[]).slice(0,n).map(x=>guided ? {keyword:x.keyword,from:x.from} : {keyword:x.keyword,total:x.total});
      const genPlan=plan ? {intent:plan.intent,audience:plan.audience,angles:plan.angles,avoid:plan.avoid,web:plan.webFindings||[],...(guided?{personas:plan.personas}:{})} : null;
      const j=await streamPost('/api/ai/generate-stream',{topic,examples:refs,refMode,pos,neg,plan:genPlan,count:Number(form.count),avoid,existing,rejected,minLen:form.minLen,maxLen:form.maxLen,seeds:dataWords(data?.list,300),suggest:dataWords(data?.suggest,200),feedback:fbList,liked,...(guided?{briefV1:state}:{})},ev=>P.event(ev),ctrl.signal,holder);
      if (stopped) throw Object.assign(new Error('중지됨'),{name:'AbortError'});
      P.phase('받은 후보 정리 중', 100);
      const exN = new Set(refs.map(norm));
      const inLen = j.items.filter((x) => { const L = charLen(x.keyword); return L >= form.minLen && L <= form.maxLen; });
      const outLen = j.items.length - inLen.length;
      const rejIdx = buildIndex(rejected.map(r=>r.keyword));
      const notRej = inLen.filter((x) => !isRejected(x.keyword, rejIdx));
      const rejN = inLen.length - notRej.length;
      // 기존 키워드(②)와 띄어쓰기·대소문자·기호만 다른 동일 키워드는 결과에 넣지 않음
      const notSame = notRej.filter((x) => !IDX.exact.has(norm(x.keyword)));
      const sameN = notRej.length - notSame.length;
      const negW = [...splitList(form.neg).map(norm).filter((w) => w && w.length <= 15 && !/\s/.test(w)), ...bannedList(form).filter((w) => !isQuoted(w)).map(norm).filter(Boolean)];
      const banExact = new Set(bannedList(form).filter(isQuoted).map((w) => norm(unQ(w))).filter(Boolean)); // "따옴표" = 정확히 같을 때만
      const notNeg = notSame.filter((x) => !banExact.has(norm(x.keyword)) && !negW.some((w) => norm(x.keyword).includes(w)));
      const negN = notSame.length - notNeg.length;
      const got = notNeg.filter((x) => !exN.has(norm(x.keyword)));
      // 실제 검색 데이터에 있던 키워드는 출처를 표시하고 검색량을 바로 붙임
      const lookup=guided ? Brief.key : norm;
      const dmap=new Map((data?.list||[]).map(x=>[lookup(x.keyword),x]));
      const smap=new Map((data?.suggest||[]).map(x=>[lookup(x.keyword),x]));
      const volume=x=>({pc:x.pc,mo:x.mo,total:x.total,comp:x.comp,pcLow:x.pcLow,moLow:x.moLow,...(x.checkedAt?{checkedAt:x.checkedAt}:{}),...(x.notFound?{notFound:true}:{})});
      const excluded=new Set(guided?Brief.payload(state).excludeIntents.map(Brief.key):[]);
      const ready=got.map(x=>{
        if (guided && x.discovery==='candidate' && excluded.has(Brief.key(x.keyword))) x={...x,discovery:'exclude',reason:'브리프에서 요청한 제외 의도와 같은 표현'};
        const hit=dmap.get(lookup(x.keyword)), suggest=smap.get(lookup(x.keyword));
        if (hit) return {...x,source:guided?'네이버 키워드 도구':'검색데이터',...(guided?{foundAt:hit.checkedAt||''}:{}),vol:volume(hit)};
        if (suggest) {
          const source=guided?(suggest.src||[]).join('·')||'네이버 검색 표현':'자동완성';
          return {...x,source,...(guided?{foundAt:suggest.foundAt||''}:{}),vol:suggest.notFound||suggest.total!=null||suggest.checkedAt||suggest.pcLow||suggest.moLow?volume(suggest):null};
        }
        return {...x,source:'AI'};
      });
      if (replacing && !ready.length) {P.finish('조건에 맞는 새 후보 없음'); msg('조건에 맞는 새 후보가 없어 기존 결과를 그대로 뒀어요.'); if (turn) turn.result='새 후보 없음 · 기존 결과 유지'; return;}
      if (replacing) {const ks=new Set(keep);rejectItems(session.items.filter(x=>!ks.has(x)));session.items=keep;AI.tailFilter=AI.targetFilter=AI.reviewFilter=AI.volumeFilter='';}
      const r=addItems(ready);
      const addedText=`${r.added}개 추가${redo&&keepN?` (남긴 ${keepN}개 포함 ${session.items.length}개)`:''}`;
      savedCandidates = addedText;
      const dupEx = notNeg.length - got.length + r.dropped;
      const fresh = new Set(r.keys);
      const nData=ready.filter(it=>fresh.has(it.keyword)&&dmap.has(lookup(it.keyword))).length;
      const nSug=ready.filter(it=>fresh.has(it.keyword)&&smap.has(lookup(it.keyword))).length;
      // 검색량: 아직 없는 것만
      let volFail = '';
      const needVol = AI.items.filter((it) => fresh.has(it.keyword) && !it.vol).map((it) => it.keyword);
      if (AI.hasAd && needVol.length && !stopped) {
        P.stage(writeEnd, auto ? 72 : 99, needVol.length, '검색량 조회');
        volFail=await attachVolumes(needVol,P,ctrl.signal);
      }
      // 조건 재검증 (새로 들어온 키워드만)
      let vr = null;
      const forCheck=AI.items.filter(it=>fresh.has(it.keyword)&&!isHeld(it));
      if (auto && forCheck.length && !stopped) {
        P.stage(72,100,forCheck.length,checkLabel);
        AI.busy = checkLabel;
        vr=await verify({ items:forCheck, P, stop });
      }
      const interrupted = stopped || vr?.stopped;
      const warning = [volFail && '검색량 조회 실패', vr?.error && checkLabel+' 실패'].filter(Boolean).join(' · ');
      if (turn) turn.result = `${addedText}${interrupted ? ' · 중지' : warning ? ' · '+warning : ''}`;
      P.finish(interrupted ? '중지했어요 · 받은 후보는 저장했어요' : `완료 · ${r.added}개 추가 (실제 검색 데이터 ${nData + nSug} · AI 새 표현 ${r.added - nData - nSug})${vr && !vr.error ? reviewNotice(vr,checkLabel) : ''}${warning ? ' · '+warning : ''}`, interrupted ? 'stop' : undefined);
      const head = [webFail ? `웹 조사 실패(${webFail}) → 웹 없이 진행` : web ? `${web.by}가 웹 조사 (사실 ${web.findings.length}개 · 표현 ${web.terms.length}개)` : '', planFail ? `브리프 해석 실패(${planFail}) → 브리프 단어로 진행` : '', useData ? (dataFail ? `서칭 실패(${dataFail}) → AI만으로 생성` : data ? `씨앗 ${data.seeds.length}개로 실제 검색 데이터 ${(data.list.length + data.suggest.length).toLocaleString('ko-KR')}개를 모아 AI에 보여줌` : '') : ''].filter(Boolean).join(' · ');
      msg(`${head ? head + ' · ' : ''}AI ${j.items.length}개 받음 → ${r.added}개 추가 (실제 검색 데이터에 있던 것 ${nData + nSug}개)${outLen ? `, 글자 수 범위 밖 ${outLen}개 제외` : ''}${rejN ? `, 제외 목록과 같은 ${rejN}개 제외` : ''}${sameN ? `, 기존 키워드와 동일한 ${sameN}개 제외` : ''}${negN ? `, Negative 단어가 들어간 ${negN}개 제외` : ''}${dupEx ? `, 참고 키워드·결과와 겹친 ${dupEx}개 제외` : ''}${existing.length ? ` · 기존 키워드 ${existing.length.toLocaleString('ko-KR')}개를 AI에 알려줌` : ''}${j.fallback ? ` (선택한 모델이 바빠서 ${j.model}(으)로 대신 생성)` : ''}${guided && data?.errors?.length ? ` · 검색 자료 일부 미확인 (${data.errors.length}건)` : ''}${volFail ? ` · 검색량 조회 실패: ${volFail}` : ''}${!AI.hasAd ? ' · 검색량은 검색광고 API 키를 넣으면 자동으로 붙어요' : ''}${reviewNotice(vr,checkLabel)}`);
    } catch (e) {
      const aborted = isAbort(e);
      const note = savedCandidates ? ' · 받은 후보는 저장했어요' : aborted ? ' · 기존 결과 유지' : '';
      P.finish(aborted ? '중지했어요'+note : turn ? `실패 · ${String(e.message).slice(0,120)}${note}` : '실패', aborted ? 'stop' : 'fail');
      if (turn && turn.result==='진행 중') turn.result=(aborted?'중지했어요':'실패: '+String(e.message).slice(0,80))+(savedCandidates?' · '+savedCandidates:'');
      if (!aborted) msg(e.message, true);
    } finally { if (turn && turn.result==='진행 중') turn.result='끝남'; AI.busy=''; lockBrief(false); b1.disabled=b2.disabled=false; stop.classList.add('hidden'); save(); drawFb(); }
  }

  // 진행률 막대 (생성 / 재검증 공용, 생각 과정 글은 표시하지 않음)
  function progress(root, total, label) {
    const q = (c) => root.querySelector(c);
    const bar = q('.p-bar'), track = bar.parentElement;
    const accessible = root.id==='aiFbProg';
    if (accessible) { track.setAttribute('role','progressbar'); track.setAttribute('aria-label','의견 반영 진행률'); }
    root.classList.remove('hidden', 'fail');
    let pct = 0, base = 0, shown = 0, lastCount = 0;
    let lo = 0, hi = 100; // 여러 단계를 막대 하나로: 이 단계가 막대의 lo~hi% 구간을 씀
    const t0 = Date.now();
    const set = (p, phase, indet) => {
      pct = Math.max(pct, p);
      shown = Math.max(shown, lo + ((hi - lo) * pct) / 100);
      const width=shown+'%', count=indet?'진행 중':Math.round(shown)+'%';
      if (bar.style.width!==width) bar.style.width=width;
      track.classList.toggle('indet', !!indet);
      if (q('.p-pct').textContent!==count) q('.p-pct').textContent=count;
      if (accessible) { if (indet) track.removeAttribute('aria-valuenow'); else track.setAttribute('aria-valuenow',String(Math.round(shown))); }
      const stageLabel = q('.p-phase');
      if (phase && phase !== stageLabel.textContent) stageLabel.textContent = phase;
    };
    const timer = setInterval(() => { const time=Math.floor((Date.now()-t0)/1000)+'초'; if(q('.p-time').textContent!==time) q('.p-time').textContent=time; }, 500);
    q('.p-time').textContent = '0초';
    q('.p-model').textContent = '';
    track.classList.add('progress-reset');
    set(0, '준비 중', true);
    void bar.offsetWidth;
    track.classList.remove('progress-reset');
    return {
      // 다음 단계로: 막대의 lo~hi% 구간에서 다시 0부터 (생성 → 검색량 → 재검증을 막대 하나로)
      stage(l, h, t, lab) { lo = l; hi = h; pct = 0; base = 0; lastCount = 0; if (t) total = t; if (lab) label = lab; set(0, lab, true); },
      setBase(b) { base = b; },
      event(ev) {
        if (ev.type === 'status') {
          const head = base ? `${base}/${total}개 완료 · ` : '';
          set(pct, head+ev.text, !base && !lastCount);
          const model=ev.model?`사용 중: ${ev.model}`:'';
          if(q('.p-model').textContent!==model) q('.p-model').textContent=model;
        }
        if (ev.type === 'start' && Number.isFinite(ev.total) && ev.total > 0 && !base && !label.includes('판정')) total=ev.total;
        if (ev.type === 'progress' && total>0 && Number.isFinite(ev.count)) {
          const c = Math.min(total,base+ev.count);
          if (c<lastCount) return;
          lastCount=c;
          set(15 + 80 * (c / total), `${label} ${c} / ${total}개`, false);
        }
      },
      phase(text, p, indet = false) { set(p ?? pct, text, indet); },
      finish(text, mode) {
        clearInterval(timer);
        if (!mode) { lo = 0; hi = 100; pct = 0; set(100, `${text} · ${Math.round((Date.now() - t0) / 1000)}초`, false); }
        else {
          set(pct, text, false);
          q('.p-pct').textContent = mode==='fail'?'실패':'중지';
          if (mode === 'fail') root.classList.add('fail');
        }
      },
    };
  }

  // ---------------------------------------------------------------- 조건 재검증
  const REVIEW_NAME = { brief:'브리프 관련성', direct:'조건 재검증' };
  const reviewTally = vr => [vr.brief.n ? `브리프 관련성: 관련 ${vr.brief.pass} · 낮음 ${vr.brief.fail}` : '', vr.direct.n ? `조건 재검증: 적합 ${vr.direct.pass} · 부적합 ${vr.direct.fail}` : ''].filter(Boolean).join(' · ');
  const reviewNotice = (vr, label) => !vr ? '' : vr.error ? ' · '+label+' 실패: '+vr.error : vr.stopped ? ' · '+label+' 중지' : ' · '+(reviewTally(vr) || '판정 응답 없음');
  async function verify(opts = {}) {
    if (opts instanceof Event) opts = {}; // 버튼 클릭으로 불릴 때
    const inGen = !!opts.items; // 키워드 생성에 이어서 부른 경우
    if (!inGen && AI.busy) { vmsg(`${AI.busy} 중이에요. 끝난 뒤 다시 눌러 주세요`, true); return; }
    if (!AI.items.length) return vmsg('검증할 키워드가 없어요', true);
    const sel = inGen ? [] : AI.items.filter((it) => it._sel);
    const targets=(inGen?opts.items:sel.length?sel:AI.items.filter(it=>!it.decision)).filter(it=>!isHeld(it));
    if (!targets.length) return vmsg('재검증할 후보가 없어요. 보류·제외 후보는 이 판정으로 바뀌지 않아요.',true);
    const form = readForm();
    const conditions = { topic: effectiveTopic(form), examples: form.briefMode!=='guided' && form.refMode==='expand' ? splitList(form.examples) : [], extra: fbTexts().length ? '사용자가 결과를 보고 준 의견 (번호가 클수록 최근이고 우선):\n' + fbTexts().map((x, i) => `${i + 1}) ${x}`).join('\n') : '', brief: true, pos: splitList(form.pos), neg:[...negAll(form),...(form.briefMode==='guided'?Brief.payload(form.briefV1).excludeIntents:[])] };
    if (!conditions.topic.trim() && !conditions.examples.length && !conditions.extra.trim()) { vmsg('이 탭에 주제·예시·요청 사항이 없어서 판정 기준이 없어요', true); return { error: '판정 기준 없음' }; }
    const groups = [true, false].map(brief => ({ brief, items:targets.filter(t => isPersonaItem(t) === brief) })).filter(g => g.items.length);
    const label = groups.map(g => REVIEW_NAME[g.brief ? 'brief' : 'direct']).join(' / ');
    const btn = $('#aiVerify'), stop = opts.stop || $('#aiVStop');
    btn.disabled = true;
    stop.classList.remove('hidden');
    AI.busy = label;
    const runNo = Math.max(0, ...targets.map((t) => (t.checks || []).length)) + 1;
    vmsg(`${runNo}회차 ${label} 중... (${targets.length}개${sel.length ? ', 체크한 것만' : ''})`);
    const P = opts.P || progress($('#aiVProg'), targets.length, `${runNo}회차 판정 중`);
    if (opts.P) P.stage(72, 100, targets.length, `${runNo}회차 판정 중`);
    const ctrl = new AbortController();
    const holder = {};
    let stopped = false;
    stop.onclick = () => { stopped = true; ctrl.abort(); holder.reader?.cancel().catch(() => {}); };
    const stats = { brief:{n:0,pass:0,fail:0}, direct:{n:0,pass:0,fail:0} };
    let missing = 0, lowVol = 0, model = '', done = 0;
    const minVol = form.minVol;
    const directVol = t => Vol.exact(t.vol);
    try {
      // 검색량이 없는 키워드는 판정 전에 먼저 조회
      const need = targets.filter((t) => !t.vol || t.vol.error).map((t) => t.keyword);
      if (AI.hasAd && need.length) { P.phase(`판정 전에 검색량 조회 중 0/${need.length}`, 3); await attachVolumes(need,{phase:txt=>P.phase('판정 전에 '+txt,4)},ctrl.signal); }
      if (stopped) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      const B = 50, batches = groups.reduce((n,g) => n + Math.ceil(g.items.length / B), 0);
      let batch = 0;
      for (const {brief,items} of groups) for (let i = 0; i < items.length; i += B) {
        const part = items.slice(i, i + B), tally = stats[brief ? 'brief' : 'direct'];
        P.setBase(done, batches > 1 ? `묶음 ${++batch} / ${batches} (${part.length}개)` : '');
        const keywords = part.map(t => brief ? {keyword:t.keyword} : {keyword:t.keyword,volume:directVol(t),volumeRange:Vol.bounds(t.vol),volumeStatus:t.vol ? Vol.status(t.vol) : AI.hasAd === false ? 'API 키 미설정' : '미확인',comp:t.vol?.comp||null});
        const j = await streamPost('/api/ai/verify-stream', { conditions:{ ...conditions, judged:MixedReview.judged(AI.items.filter(it => isPersonaItem(it) === brief)) }, minVol:brief ? 0 : minVol, keywords }, ev => P.event(ev), ctrl.signal, holder);
        model = j.model || model;
        const byN = new Map(j.results.map(r => [norm(r.keyword), r]));
        part.forEach((it,k) => {
          const r = byN.get(norm(it.keyword)) || (j.results.length === part.length ? j.results[k] : null);
          if (!r) { missing++; return; }
          const v = brief ? null : directVol(it);
          const g = brief ? r : window.volGate(Vol.bounds(it.vol),minVol,it.vol?.comp,r,volLabel(it.vol));
          if (!brief && g.low) lowVol++;
          const check = {pass:g.pass, reason:g.reason, ai:r.pass, at:Date.now(), model:j.model};
          Object.assign(check, brief ? {scope:'brief'} : {vol:v,volumeRange:Vol.bounds(it.vol),minVol,comp:it.vol?.comp||null,...(g.mix ? {mix:true} : {})});
          (it.checks = it.checks || []).push(check);
          tally.n++;
          tally[g.pass ? 'pass' : 'fail']++;
        });
        done += part.length;
        draw();
      }
      const result = reviewTally(stats) || '판정 응답 없음';
      const consistent = targets.filter(t => !isPersonaItem(t) && vsum(t).cls === 'ok').length;
      if (!inGen) P.finish(`${runNo}회차 완료 · ${result}`);
      const noVol = minVol > 0 ? targets.filter(t => { const z = Vol.bounds(t.vol); return !isPersonaItem(t) && (!z || z[0] < minVol && z[1] >= minVol); }).length : 0;
      vmsg(`${runNo}회차 검증 완료 (${targets.length}개${sel.length ? ', 체크한 것만' : ''}): ${result}${lowVol ? ` (검색량 ${minVol} 미만 ${lowVol}개)` : ''}${missing ? ` · 응답 누락 ${missing}` : ''}${stats.direct.n ? ` · 일관 적합 ${consistent}개` : ''}${model ? ` · ${model}` : ''}${noVol ? ` · 검색량 기준 미확인 ${noVol}개는 검색량으로 탈락시키지 않았어요${AI.hasAd ? '' : ' (검색광고 API 키 필요)'}` : ''}`);
    } catch (e) {
      const aborted = stopped || e.name === 'AbortError';
      if (!inGen) P.finish(aborted ? `중지했어요 (${done}/${targets.length}개 반영)` : '실패', aborted ? 'stop' : 'fail');
      vmsg(aborted ? `중지했어요. 끝난 묶음(${done}개)까지만 판정이 반영됐어요.` : e.message, !aborted);
      if (inGen) return aborted ? { stopped: true } : { error: e.message };
    } finally {
      AI.busy = inGen ? AI.busy : ''; btn.disabled = false; stop.classList.add('hidden');
      save(); draw();
    }
    if (!stopped && MixedReview.opt.auto && targets.some(t => MixedReview.isMixed(reviewProjection(t)))) openMixed(true, targets);
    return stats;
  }

  // 판정 엇갈림 → 사용자에게 물어서 확정
  function openMixed(auto, items) {
    return MixedReview.open({
      items: (items || AI.items).map(reviewProjection), auto,
      volText: it => isPersonaItem(it) ? '' : (it.vol && !it.vol.error ? '월 ' + volLabel(it.vol) : ''),
      onApply: (n) => { save(); draw(); vmsg(n ? `${n}개를 직접 판정했어요. 부적합은 [부적합 선택]으로 지울 수 있어요.${MixedReview.opt.teach ? ' 다음 재검증 때 이 결정을 AI에게 예시로 알려줘요.' : ''}` : '바꾼 판정이 없어요 (모두 보류).'); },
    });
  }
  // 부적합(한 번이라도 적합 판정이 없는 것)만 체크하고 목록을 부적합으로 거름
  function selectBad() {
    const bad = AI.items.filter((it) => vsum(it).group === '부적합');
    if (!bad.length) return vmsg(AI.items.some((it) => (it.checks || []).length) ? '부적합 키워드가 없어요.' : '아직 검증 기록이 없어요. 먼저 [조건 재검증]을 눌러주세요.', true);
    AI.items.forEach((it) => (it._sel = vsum(it).group === '부적합'));
    AI.vfilter = '부적합';
    draw();
    vmsg(`부적합 ${bad.length}개를 체크했어요. [체크한 키워드 삭제]를 누르면 지워져요. (판정이 엇갈린 키워드는 포함하지 않았어요)`);
  }

  // ---------------------------------------------------------------- 기존 키워드 파일
  async function handleFiles(files) {
    for (const file of files) {
      try {
        const sheets = await XlsxLite.readFile(file);
        const usable = sheets.filter((s) => s.rows.some((r) => r && r.some((v) => v)));
        if (!usable.length) { alert(`${file.name}: 내용이 없어요`); continue; }
        AI.pending = { file: file.name, sheets: usable };
        drawPicker();
        await new Promise((res) => (AI.pending.done = res));
      } catch (e) {
        alert(`${file.name}: ${e.message}`);
      }
    }
    $('#aiFile').value = '';
  }
  function guessColumn(rows) {
    const head = rows[0] || [];
    const hi = head.findIndex((h) => /키워드|keyword|검색어/i.test(h || ''));
    if (hi >= 0) return { col: hi, header: true };
    const width = Math.max(...rows.slice(0, 50).map((r) => (r || []).length), 1);
    let best = 0, bestN = -1;
    for (let c = 0; c < width; c++) {
      const n = rows.slice(0, 200).filter((r) => r && r[c] && isNaN(Number(r[c]))).length;
      if (n > bestN) { bestN = n; best = c; }
    }
    return { col: best, header: false };
  }
  const colLetter = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  function drawPicker() {
    const p = AI.pending;
    if (!p) { $('#aiPick').innerHTML = ''; return; }
    p.si = p.si ?? 0;
    const rows = p.sheets[p.si].rows;
    if (p.col == null) { const g = guessColumn(rows); p.col = g.col; p.header = g.header; }
    const width = Math.max(...rows.slice(0, 50).map((r) => (r || []).length), 1);
    const values = (p.col === -1 ? rows.flatMap((r) => r || []) : rows.map((r) => (r || [])[p.col])).slice(p.header && p.col !== -1 ? 1 : 0);
    const kws = [...new Set(values.map((v) => String(v ?? '').trim()).filter((v) => v && isNaN(Number(v))))];
    p.keywords = kws;
    $('#aiPick').innerHTML = `<div class="pick">
      <b>${esc(p.file)}</b>
      <div class="toolbar" style="margin:8px 0 6px">
        ${p.sheets.length > 1 ? `<select id="pkSheet">${p.sheets.map((s, i) => `<option value="${i}" ${i === p.si ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : ''}
        <select id="pkCol"><option value="-1" ${p.col === -1 ? 'selected' : ''}>모든 열</option>${Array.from({ length: width }, (_, c) => `<option value="${c}" ${c === p.col ? 'selected' : ''}>${colLetter(c)}열: ${esc(String((rows[0] || [])[c] ?? '').slice(0, 20))}</option>`).join('')}</select>
        <label class="muted"><input type="checkbox" id="pkHead" ${p.header ? 'checked' : ''}> 첫 행은 제목</label>
      </div>
      <div class="muted">키워드 ${kws.length.toLocaleString('ko-KR')}개 · 미리보기: ${esc(kws.slice(0, 6).join(', '))}${kws.length > 6 ? ' …' : ''}</div>
      <div style="display:flex;gap:6px;margin-top:8px"><input id="pkName" class="inp" maxlength="80" style="flex:1" placeholder="목록 이름" value="${esc(p.nameOverride ?? (p.file + (p.sheets.length > 1 ? ` (${p.sheets[p.si].name})` : '')))}"><button class="btn pri" id="pkAdd">목록에 추가</button><button class="btn" id="pkCancel">취소</button></div></div>`;
    if ($('#pkSheet')) $('#pkSheet').onchange = (e) => { p.si = +e.target.value; p.col = null; drawPicker(); };
    $('#pkCol').onchange = (e) => { p.col = +e.target.value; drawPicker(); };
    $('#pkHead').onchange = (e) => { p.header = e.target.checked; drawPicker(); };
    $('#pkAdd').onclick = async () => {
      const button=$('#pkAdd');
      const name=($('#pkName').value.trim() || p.file + (p.sheets.length>1 ? ' ('+p.sheets[p.si].name+')' : '')).slice(0,80);
      button.disabled=true;
      const saved=await addSource(name,p.keywords);
      button.disabled=false;
      if (!saved || AI.pending!==p) return;
      AI.pending=null; drawPicker(); p.done?.();
    };
    $('#pkName').oninput = (e) => (p.nameOverride = e.target.value);
    $('#pkCancel').onclick = () => { const d = p.done; AI.pending = null; drawPicker(); d && d(); };
  }
  async function addSource(name, keywords) {
    const saved = await changeSource(() => SourceCatalog.add(name, keywords, 'ai'));
    if (saved?.dropped?.length) toast(`목록의 머리글·요약 줄 ${saved.dropped.length}개(예: ${saved.dropped[0].text})는 빼고 저장했어요.`, 'info', 8000);
    return saved;
  }
  function srcChanged() { recheckAll(); save(); drawSources(); draw(); }
  function drawSources() {
    const c = AI.cur;
    const total = buildIndex(existingList()).arr.length;
    const onN = activeSources().length;
    $('#exCount').textContent = c?.srcNone ? '사용 안 함' : total ? `사용 중 ${onN}개 목록 · 중복 제외 ${total.toLocaleString('ko-KR')}개` : '';
    const fd = (t) => (t ? new Date(t).toLocaleDateString('ko-KR') : '');
    $('#aiSources').innerHTML = AI.sources.length
      ? `<div class="src-master"><label style="display:flex;align-items:center;gap:8px;cursor:pointer;min-width:0"><input type="checkbox" id="srcUse" ${c?.srcNone ? '' : 'checked'}> <b>기존 키워드 목록</b> <span class="muted">${c?.srcNone ? '(꺼짐: 생성 결과끼리만 중복을 걸러요)' : ''}</span></label>${AI.sources.length > 1 && !c?.srcNone ? '<span class="src-all"><a href="#" class="ext" id="srcAll">모두 켜기</a><a href="#" class="ext" id="srcNoneAll">모두 끄기</a></span>' : ''}</div>
        <div class="src-list ${c?.srcNone ? 'off' : ''}">
        ${AI.sources.map((s) => `<div class="src-row"><label><input type="checkbox" data-src="${esc(s.id)}" ${(c?.srcOff || []).includes(String(s.id)) ? '' : 'checked'} ${c?.srcNone ? 'disabled' : ''}> <span class="sn2">${esc(s.name)}</span></label><span class="muted src-acts">${s.keywords.length.toLocaleString('ko-KR')}개${s.dropped?.length ? ` <span title="${esc(s.dropped.map((d) => d.row + '번째 줄: ' + d.text + ' (' + d.reason + ')').join('\n'))}">(머리글·요약 ${s.dropped.length}줄 제외)</span>` : ''}${s.addedAt ? ' · ' + fd(s.addedAt) : ''} <a href="#" class="ext" data-rn="${esc(s.id)}">이름 변경</a><a href="#" class="ext" data-dl="${esc(s.id)}" data-fmt="txt" title="한 줄에 키워드 하나">TXT</a><a href="#" class="ext" data-dl="${esc(s.id)}" data-fmt="xlsx">엑셀</a><a href="#" class="ext" data-rm="${esc(s.id)}">삭제</a></span></div>`).join('')}
        </div>
        <div class="muted" style="font-size:11px;margin-top:6px">목록은 분석기 폴더에 저장돼 모든 탭이 같이 써요. 켜고 끄기는 탭마다 따로 기억해요.${srcFile ? `<br>${esc(srcFile)}` : ''}</div>`
      : '<div class="muted">아직 불러온 기존 키워드가 없어요. 없어도 생성 결과끼리는 중복을 걸러요.</div>';
    const box = $('#aiSources');
    if ($('#srcUse')) $('#srcUse').onchange = (e) => { c.srcNone = !e.target.checked; srcChanged(); };
    $$('[data-src]', box).forEach((cb) => (cb.onchange = () => {
      const id = cb.dataset.src;
      c.srcOff = (c.srcOff || []).filter((x) => x !== id);
      if (!cb.checked) c.srcOff.push(id);
      srcChanged();
    }));
    if ($('#srcAll')) $('#srcAll').onclick = (e) => { e.preventDefault(); c.srcOff = []; srcChanged(); };
    if ($('#srcNoneAll')) $('#srcNoneAll').onclick = (e) => { e.preventDefault(); c.srcOff = AI.sources.map((s) => String(s.id)); srcChanged(); };
    // 이름 바꾸기: 파일에 저장돼 모든 탭 · 중복 검사 화면에 같이 반영
    const rename = async (id) => {
      const s = AI.sources.find((x) => String(x.id) === id);
      if (!s) return;
      const v = await uiPrompt('기존 키워드 목록 이름', { value: s.name, max: 80 });
      if (!v || v === s.name) return;
      if (!await changeSource(() => SourceCatalog.change('rename',{id:s.id,name:v,expectedName:s.name},'ai'))) return;
      toast('이름을 바꿨어요', 'ok');
    };
    $$('[data-rn]', box).forEach((a) => (a.onclick = (e) => { e.preventDefault(); rename(a.dataset.rn); }));
    // 내려받기: TXT(한 줄에 하나) · 엑셀
    $$('[data-dl]', box).forEach((a) => (a.onclick = (e) => {
      e.preventDefault();
      const s = AI.sources.find((x) => String(x.id) === a.dataset.dl);
      if (!s) return;
      const base = String(s.name).replace(/\.(txt|csv|xlsx?|xlsm|tsv)(?=\s*(\([^)]*\))?\s*$)/i, '').replace(/[\\/:*?"<>|]/g, '').trim() || '기존 키워드';
      const blob = a.dataset.fmt === 'xlsx'
        ? window.XlsxLite.writeXlsx([{ name: '기존 키워드', rows: [['키워드'], ...s.keywords.map((k) => [k])], widths: [40] }])
        : new Blob(['\ufeff' + s.keywords.join('\r\n')], { type: 'text/plain;charset=utf-8' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob); link.download = base + (a.dataset.fmt === 'xlsx' ? '.xlsx' : '.txt');
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 3000);
    }));
    $$('[data-rm]', box).forEach((a) => (a.onclick = async (e) => {
      e.preventDefault();
      const s = AI.sources.find((x) => String(x.id) === a.dataset.rm);
      if (!await uiConfirm(`'${s?.name}' 목록(${s?.keywords.length}개)을 파일에서 삭제할까요? 모든 탭에서 사라져요.\n잠깐 안 쓰려면 삭제 대신 체크를 끄세요.`)) return;
      if (s) await changeSource(() => SourceCatalog.change('delete',{id:s.id,expectedName:s.name},'ai'));
    }));
  }

  // ---------------------------------------------------------------- 검색량 / 의미 중복
  // keys를 주면 그 키워드만(생성 직후 자동 조회), 없으면 검색량이 없는 것 전부. P는 진행 표시 객체(선택)
  async function attachVolumes(keys,P,signal) {
    if (!AI.hasAd) { if (!keys) alert('검색량은 API 설정에서 검색광고 API 키를 넣으면 볼 수 있어요.'); return; }
    const todo = keys || AI.items.filter((it) => !it.vol || it.vol.error).map((it) => it.keyword);
    if (!todo.length) { if (!keys) msg('모든 키워드에 검색량이 붙어 있어요'); return; }
    const btn = $('#aiVol') || {}; btn.disabled = true;
    const sess = AI.cur;
    const prevBusy = AI.busy;
    AI.busy = AI.busy || '검색량 조회';
    let fail = '';
    try {
      const typed=new Set(sess.items.filter(isPersonaItem).map(it=>it.keyword));
      const batches=[true,false].flatMap(persona=>{
        const list=todo.filter(k=>typed.has(k)===persona),out=[];
        for(let i=0;i<list.length;i+=25)out.push({persona,keywords:list.slice(i,i+25)});
        return out;
      });
      let done=0;
      for (const chunk of batches) {
        if (signal?.aborted) break;
        const label=`검색량 조회 중 ${done}/${todo.length}`;
        btn.textContent=label;
        P?.phase(label,(100*done)/todo.length);
        const j=await (await fetch('/api/volumes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(chunk),signal})).json();
        if(j.error) throw new Error(j.error);
        for(const it of sess.items) if(Object.hasOwn(j.volumes,it.keyword)) it.vol=j.volumes[it.keyword];
        done+=chunk.keywords.length;
        P?.phase(`검색량 조회 ${done}/${todo.length}개`,(100*done)/todo.length);
        if(sess===AI.cur) draw();
      }
    } catch (e) {
      if(!signal?.aborted){fail=e.message;if(!P)toast('검색량 조회 실패: '+e.message,'warn');}
    } finally {
      AI.busy = prevBusy;
      btn.disabled = false; btn.textContent = '검색량 붙이기';
      if (sess === AI.cur) save(); else persist();
    }
    return fail;
  }

  function actCount() {
    const el = $('#aiActCnt'); if (!el) return;
    const n = AI.items.filter((it) => it._sel).length;
    el.textContent = n ? `${n.toLocaleString('ko-KR')}개 체크됨` : '체크한 키워드 없음';
    $('#aiActBar').classList.toggle('has-sel', n > 0);
    $('#aiActBar').classList.toggle('hidden', !AI.items.length);
  }
  document.addEventListener('change', (e) => { if (e.target.closest?.('#aiTbl')) setTimeout(actCount, 0); });
  // 데이터랩 추세는 기존 검색량/AI 판정과 별개. 확인한 후보만 추가하고 목록은 바꾸지 않아요.
  let trendJob;
  const trendMessages = new WeakMap();
  const trendLimits = (min) => ({...SearchTrend.limits(AI.cur?.trendLimits),min});
  function syncTrendInputs() {
    const {mid,high}=SearchTrend.limits(AI.cur?.trendLimits);
    $('#aiTrendMid').value=mid; $('#aiTrendHigh').value=high;
  }
  const hasTrend = it => it.searchTrend?.version===1;
  function trendVerdict(it, limits) {
    const scoped = briefChecks(it), direct = historicalChecks(it);
    const matching = it.decision ? it.decision.pass : scoped.length ? scoped.some(c=>c.pass) : direct.some(c=>c.ai===true) || !direct.some(c=>c.ai===false);
    const trend=hasTrend(it)?it.searchTrend:null, v=it.vol;
    const volume = trend?.volume && (!v?.checkedAt || v.error || v.notFound || trend.volume.checkedAt>=v.checkedAt) ? trend.volume
      : v && !v.checkedAt && (v.pcLow||v.moLow) ? null : v;
    return SearchTrend.verdict(trend,volume,limits,isHeld(it)||!matching);
  }
  function drawTrend(limits, showTrend) {
    const n=AI.items.length;
    const panel=$('#aiTrendPanel');
    panel.classList.toggle('hidden', !n && !trendJob);
    // Buttons keep focus while events arrive; avoid replacing the controls.
    const run = $('#aiTrendRun'), stop = $('#aiTrendStop'), all = $('#aiTrendAll'), rec = $('#aiTrendRecommended');
    run.disabled=!n || !!trendJob;
    stop.hidden=!trendJob;
    rec.disabled=!showTrend || !!trendJob;
    all.disabled=!!trendJob;
    all.setAttribute('aria-pressed', String(!AI.trendOnly));
    rec.setAttribute('aria-pressed', String(AI.trendOnly));
    const message=trendMessages.get(AI.cur) || (AI.hasTrendApi===false ? '검색어 트렌드 API 키를 설정하면 조회할 수 있어요.' : '');
    const output=$('#aiTrendMsg'); if(output.textContent!==message)output.textContent=message;
    const counts={recommended:0,review:0,season:0,excluded:0,unknown:0,unchecked:0,other:0};
    for(const it of AI.items){
      if(!hasTrend(it)){counts.unchecked++;continue;}
      const tag=trendVerdict(it,limits).key;
      counts[Object.hasOwn(counts,tag)?tag:'other']++;
    }
    const text=showTrend ? '추천 '+fmt(counts.recommended)+' · 유지 검토 '+fmt(counts.review)+' · 시즌 대기 '+fmt(counts.season)+' · 추천 제외 '+fmt(counts.excluded)+' · 미확인 '+fmt(counts.unknown)+(counts.other?' · 기타 '+fmt(counts.other):'')+' · 미조회 '+fmt(counts.unchecked) : '';
    const info=$('#aiTrendCounts'); if(info.textContent!==text)info.textContent=text;
  }
  async function runSearchTrend() {
    if (AI.busy || trendJob) return toast('진행 중인 작업을 끝내거나 중지한 뒤 확인해 주세요.', 'warn');
    const session=AI.cur, picks=session.items.filter(it=>it._sel);
    const targets=picks.length?picks:session.items.slice();
    if(!targets.length)return;
    const valid=targets.filter(it=>typeof it.keyword==='string' && it.keyword.trim() && it.keyword.replace(/\s+/g,'').length<=100);
    if(!valid.length || valid.length>1000)return toast('조회할 키워드를 1~1,000개 체크해 주세요. 키워드당 최대 100자예요.', 'warn');
    const byKey=new Map(valid.map(it=>[it.keyword.replace(/\s+/g,''),it]));
    const controller=new AbortController(), started=Date.now();
    trendJob={ controller };
    AI.busy='검색 추세 조회';
    let done=0, added=0, unavailable=0, current='네이버 데이터랩 연결 중', lastPaint=0;
    const show = (text,paints=false) => {
      trendMessages.set(session,text);
      if(AI.cur===session){ if(paints){lastPaint=Date.now();draw();} else $('#aiTrendMsg').textContent=text; }
    };
    const tick=()=>show(current+' · '+Math.floor((Date.now()-started)/1000)+'초');
    tick();draw();
    const timer=setInterval(tick,1000);
    try {
      const wantVolume=[...byKey].filter(([,it])=>{
        const v=it.vol;
        if(!v || v.error || v.notFound || !v.checkedAt) return true;
        return !Number.isFinite(Date.parse(v.checkedAt)) || Date.now()-Date.parse(v.checkedAt)>48*3600000;
      }).map(([kw])=>kw);
      const result=await streamPost('/api/ai/search-trend-stream',{keywords:[...byKey.keys()],wantVolume},ev=>{
        if(ev.type==='rows')for(const row of ev.rows||[]){
          const it=byKey.get(row.keyword);
          if(!it || !session.items.includes(it))continue;
          if(row.data?.version===1){
            const volume=row.volume||it.searchTrend?.volume;
            it.searchTrend=volume?{...row.data,volume}:row.data;
            added++;
          }
          else unavailable++; // 일시적 실패는 이전에 확인한 값으로 덮어쓰지 않음
        }
        if(ev.type==='progress'){
          done=ev.done; current='네이버 데이터랩 '+fmt(done)+'/'+fmt(ev.total)+'개 확인';
          if(Date.now()-lastPaint>=500){show(current+' · '+Math.floor((Date.now()-started)/1000)+'초',true);}else tick();
        }
      },controller.signal);
      if (result.halted || unavailable) show((result.halted||'일부 조회에 실패했어요. 이전 추세는 그대로예요.')+' 확인 '+fmt(added)+'개'+(result.pending?' · 미시도 '+fmt(result.pending)+'개':'')+'.');
      else {
        show('조회 완료 · '+fmt(added)+'개'+(picks.length?' (체크한 후보만)':'')+(valid.length<targets.length?' · 100자 초과 등 '+(targets.length-valid.length)+'개 미조회':'')+' · 네이버 데이터랩');
        if(!picks.length) AI.trendOnly=session.items.some(it=>hasTrend(it)&&trendVerdict(it,trendLimits(readForm().minVol)).key==='recommended');
      }
    } catch(e) {
      show(controller.signal.aborted ? '중지했어요. 확인한 '+fmt(added)+'개와 이전 결과는 남겼어요.' : e.message || '검색 추세를 가져오지 못했어요.');
    } finally {
      clearInterval(timer); trendJob=undefined; AI.busy='';
      if(!session.draft && added) persist();
      if(AI.cur===session)draw();
    }
  }
  async function removeOneResult(keyword) {
    const session=AI.cur, item=session.items.find(it=>it.keyword===keyword);
    if(!item || AI.busy)return;
    const note=isBad(item) ? '\n부적합 판정은 이 탭의 제외 목록에 남아요.' : '';
    if(!await uiConfirm('‘'+keyword+'’ 후보만 삭제할까요?'+note))return;
    if(AI.cur!==session || AI.busy || !session.items.includes(item))return;
    rejectItems([item]); AI.items=AI.items.filter(it=>it!==item); save(); draw();
  }
  window.ContextActions?.register('#aiTbl tr[data-ai-row]',row=>{
    const keyword=row.querySelector('[data-x]')?.dataset.x;
    return keyword && !AI.busy ? [{label:'이 키워드 삭제',run:()=>removeOneResult(keyword)}] : [];
  });
  // ---------------------------------------------------------------- 표
  const COLS = [['keyword', '키워드', 'l'], ['status', '중복 상태', 'l'], ['verify', '조건 검증', 'l'], ['match', '겹치는 기존 키워드', 'l'], ['intent', '의도', 'l'], ['reason', '이유', 'l'], ['total', '월간 검색량'], ['pc', 'PC'], ['mo', 'Mobile'], ['comp', '경쟁']];
  const val = (it, k) => {
    if (k === 'total') return Vol.lo(it.vol);
    if (k === 'comp') return ({ 높음: 3, 중간: 2, 낮음: 1 })[it.vol?.comp]; // 가나다가 아니라 정도 순
    if (k === 'pc' || k === 'mo') return Vol.deviceLo(it.vol, k);
    if (k === 'verify') { const v = vsum(it); return v.n ? v.p / v.n + v.n / 1000 : -1; }
    return it[k];
  };
  function verifyCell(it, form) {
    const stored = vsum(it), scoped = briefChecks(it);
    const v = scoped.length && !it.decision ? vsum({checks:scoped}) : stored;
    const label = scoped.length && !it.decision ? briefVerdict(it) : isPersonaItem(it) && !stored.n && !it.decision ? '미검토' : stored.label;
    const history = isPersonaItem(it) ? historicalChecks(it) : [];
    const L = charLen(it.keyword);
    const lenBad = L < form.minLen || L > form.maxLen;
    const cs = scoped.length && !it.decision ? scoped : it.checks || [];
    const tip = cs.map((c, i) => `${i + 1}회: ${c.scope === 'brief' ? (c.pass ? '관련 있음' : '관련성 낮음') : (c.pass ? '적합' : '부적합')} - ${c.reason}`).join('\n');
    const dots = cs.slice(-10).map((c) => `<i class="${c.pass ? 'p' : 'f'}"></i>`).join('');
    const last = cs[cs.length - 1];
    return `<div title="${esc(tip)}"><span class="vb ${v.cls}">${label}</span>${v.n ? ` <span class="muted" style="font-size:11px">AI ${v.p}/${v.n}</span><span class="dots">${dots}</span>` : ''}</div>
      ${v.manual ? `<div class="muted" style="font-size:11px">${it.decision.pass ? '' : esc(it.decision.reason) + ' · '}<a href="#" class="undec" data-undec="${esc(it.keyword)}">직접 판정 취소</a></div>` : last ? `<div class="muted" style="font-size:11px;white-space:normal">${esc(last.reason)}</div>` : ''}${stored.cls === 'mix' ? `<div><a href="#" class="undec" data-mix1="${esc(it.keyword)}">어느 쪽으로 할지 정하기</a></div>` : ''}
      ${history.length && scoped.length ? `<div class="muted" style="font-size:11px">기존 조건 검증: ${vsum({checks:history}).label} · ${esc(history.at(-1).reason)}</div>` : ''}
      ${lenBad ? `<div style="font-size:11px;color:#b91c1c">글자 수 범위 밖 (${L}자)</div>` : ''}`;
  }
  function personaFilters(rows, minVol) {
    const panel=$('#aiPersonaFilters'), guided=AI.items.some(isPersonaItem);
    panel.classList.toggle('hidden',!guided);
    if(!guided)return;
    const names=[...new Set(AI.items.flatMap(targetNames))];
    const select=$('#aiTargetFilter'), signature=JSON.stringify(names);
    if (select.dataset.names!==signature) {
      select.replaceChildren(new Option('전체',''),...names.map(n=>new Option(n,n)));
      select.dataset.names=signature;
    }
    select.value=AI.targetFilter;
    $('#aiTailFilter').value=AI.tailFilter;
    $('#aiReviewFilter').value=AI.reviewFilter;
    $('#aiVolumeFilter').value=AI.volumeFilter;
    const counts = {met:0, below:0, uncertain:0, missing:0, checked:0};
    for (const it of AI.items.filter(isPersonaItem)) counts[volumeReview(it,minVol).group]++;
    const cutoff = minVol > 0 ? `월 ${fmt(minVol)}회 기준: 충족 ${counts.met} · 미달 ${counts.below} · 충족 여부 미확인 ${counts.uncertain}` : `검색량 기준 끔: 조회됨 ${counts.checked}`;
    $('#aiPersonaCount').textContent = `표시 ${fmt(rows.length)}개 · 페르소나 후보 전체 검색량(PC+모바일): ${cutoff} · 검색량 미확인 ${counts.missing} · 집행 추천 아님 (검색 결과·랜딩 별도 확인)`;
  }
  const rankPersona = (it,minVol) => isHeld(it)?4:!isPersonaItem(it)?3:['below','uncertain','missing'].includes(volumeReview(it,minVol).group)?2:it.fit==='core'?0:1;
  const intentOrder = name => Brief.INTENTS.indexOf(name)+1||5;
  function sortPersona(a,b,minVol) {
    return rankPersona(a,minVol)-rankPersona(b,minVol) || (a.fit==='core'?0:1)-(b.fit==='core'?0:1) || intentOrder(a.intent)-intentOrder(b.intent) || (Vol.lo(b.vol) ?? -1) - (Vol.lo(a.vol) ?? -1);
  }
  // 실제 데이터 우선 방식으로 들어온 키워드: AI 분류(핵심·주변) 또는 AI가 새로 지은 표현
  const fitOf = it => it.via==='gap' ? 'gap' : it.via==='data' ? (it.fit==='core'?'core':'adjacent') : '';
  const fitChip = it => it.via==='gap' ? ` <span class="chip ai-fit gap" title="실제 데이터에 없어서 AI가 새로 지은 표현이에요. ${isPersonaItem(it) ? '검색량은 별도 표시해요.' : '검색량을 확인하고 넣었어요'}">AI 새 표현</span>` : it.via==='data' ? ` <span class="chip ai-fit ${it.fit==='core'?'core':'adj'}" title="${it.fit==='core'?'AI 분류: 브리프 타깃이 직접 검색할 표현':'AI 분류: 간접 관련 · 검토 후보'}">${it.fit==='core'?'핵심':'주변'}</span>` : '';
  function personaCell(it) {
    if(!isPersonaItem(it)) return '';
    const targets=it.personas||[];
    const detail=targets.map(p=>p.name+' · '+p.situation+(p.need?' / '+p.need:'')).join('\n');
    return `<div class="ai-persona-row"><span class="chip">${Brief.TAIL_LABELS[it.tail]}</span>${isHeld(it)?` <span class="chip ai-persona-hold">${statusText(it)}</span>`:''}${it.seed?` <span class="muted">시드: ${esc(it.seed)}</span>`:''}${targets.length?`<div class="muted" title="${esc(detail)}">${esc(targets.map(p=>p.name+(p.source===Brief.SOURCE.ai?' (가설)':'')).join(' · '))}</div>`:''}</div>`;
  }
  function draw({ reorient = false } = {}) {
    const tableView = window.AiTableView, table = $('#aiTbl');
    const viewport = tableView.snapshot(table, AI.cur, !reorient);
    drawFb();
    const form = readForm();
    $('#aiTabName').textContent = AI.cur && !AI.cur.draft ? `· ${AI.cur.name}` : '';
    const counts = Object.fromEntries(STATUS.map((s) => [s, s === '전체' ? AI.items.length : AI.items.filter((it) => it.status === s).length]));
    $('#aiFilters').innerHTML = STATUS.map((s) => `<span class="chip click ${AI.filter === s ? 'on' : ''}" data-f="${s}">${s} (${counts[s]})</span>`).join('');
    $$('#aiFilters [data-f]').forEach((c) => (c.onclick = () => { AI.filter = c.dataset.f; draw(); }));
    const mode = reviewMode(), heading = mode === 'mixed' ? '브리프 관련성 / 조건 검증' : mode === 'brief' ? '브리프 관련성' : '조건 검증';
    $('#aiVHeading').textContent = heading;
    $('#aiVerify').textContent = mode === 'mixed' ? '관련성·조건 재검증 (AI)' : mode === 'brief' ? '브리프 관련성 검토 (AI)' : '조건 재검증 (AI)';
    $('#aiMinVolText').textContent = mode === 'direct' ? '최소 월간 검색량' : '월간 검색량 검토 기준';
    $('#aiMinVol').closest('label').title = mode === 'direct' ? '월간 검색량(PC+Mobile)이 확실히 기준 미만일 때만 경쟁 정도와 함께 판정해요. 0이면 검색량 기준 없이 AI 판단만 써요.' : '0이면 검색량 기준을 끄고, 미달·미확인 후보도 남겨요.';
    const directHelp = '체크한 키워드만, 체크가 없으면 전체를 이 탭의 주제·예시·요청 사항과 월간 검색량으로 다시 판정해요. 여러 번 눌러 판정이 계속 같으면 "일관 적합"이 돼요.';
    const briefHelp = 'AI는 브리프 관련성만 판단해요. 월간 검색량(PC+모바일)은 별도 표시하며, 확인된 0회, 10회 미만, 미확인을 구분해요. 검색량 기준 미달·미확인 후보도 남겨요.';
    $('#aiVHelp').textContent = mode === 'direct' ? directHelp : briefHelp + (mode === 'mixed' ? ' 직접 입력 후보는 기존처럼 조건과 검색량을 함께 판정해요. 기존 판정은 그대로 표시해요.' : ' 체크한 후보만, 체크가 없으면 전체를 검토해요.');
    const vcounts = Object.fromEntries(VGROUPS.map((g) => [g, g === '전체' ? AI.items.length : AI.items.filter((it) => verdictMatches(vsum(it).group,g)).length]));
    $('#aiVFilters').innerHTML = VGROUPS.map((g) => `<span class="chip click ${AI.vfilter === g ? 'on' : ''}" data-v="${g}">${mode === 'brief' ? BRIEF_LABEL[g] || g : g} (${vcounts[g]})</span>`).join('');
    $$('#aiVFilters [data-v]').forEach((c) => (c.onclick = () => { AI.vfilter = c.dataset.v; draw(); }));
    // 실제 데이터 우선 방식 결과가 있을 때만: 핵심 · 주변 · AI 새 표현으로 나눠 보기
    const fitN = { core: 0, adjacent: 0, gap: 0 };
    for (const it of AI.items) { const f = fitOf(it); if (f) fitN[f]++; }
    const hasFit = fitN.core + fitN.adjacent + fitN.gap > 0;
    if (!hasFit) AI.fitFilter = '';
    $('#aiFitFilters').classList.toggle('hidden', !hasFit);
    $('#aiFitChips').innerHTML = hasFit ? [['', '전체', AI.items.length], ['core', '핵심', fitN.core], ['adjacent', '주변', fitN.adjacent], ['gap', 'AI 새 표현', fitN.gap]].filter(([k, , n]) => !k || n).map(([k, name, n]) => `<span class="chip click ${(AI.fitFilter || '') === k ? 'on' : ''}" data-fit="${k}">${name} (${n})</span>`).join('') : '';
    $$('#aiFitChips [data-fit]').forEach((c) => (c.onclick = () => { AI.fitFilter = c.dataset.fit; draw(); }));
    const related = AI.items.filter(it => briefChecks(it).some(c => c.pass) && briefChecks(it).every(c => c.pass)).length;
    const directConsistent = AI.items.filter(it => !isPersonaItem(it) && vsum(it).group === '일관 적합').length;
    $('#aiSummary').textContent = AI.items.length ? `후보 ${AI.items.length}개 · 신규 ${counts['신규']}개${mode !== 'direct' ? ` · 브리프 관련 있음 ${related}개` : ''}${mode !== 'brief' ? ` · 일관 적합 ${directConsistent}개` : ''}` : '';
    const limits=trendLimits(form.minVol), showTrend=AI.items.some(hasTrend);
    if(!showTrend) AI.trendOnly=false;
    table.classList.toggle('ai-trend-has-data',showTrend);
    drawTrend(limits,showTrend);
    const rows=viewRows();
    personaFilters(rows,form.minVol);
    const {key,dir}=AI.sort;
    if(!key&&rows.some(isPersonaItem)) rows.sort((a,b)=>sortPersona(a,b,form.minVol));
    if (key) rows.sort((a, b) => { const x = val(a, key), y = val(b, key); return typeof x === 'number' || typeof y === 'number' ? ((x ?? -1) - (y ?? -1)) * dir : String(x ?? '').localeCompare(String(y ?? ''), 'ko') * dir; });
    const vcell=(it,k)=>{
      if (isPersonaItem(it)) {
        const v=it.vol;
        if(k==='total') {
          const {label:state} = volumeReview(it,form.minVol), label = personaTotal(it);
          return `${label ? `<b>${esc(label)}</b><br>` : ''}<span class="muted" title="${esc(v?.checkedAt||'')}">${esc(state)}</span>`;
        }
        if(!v||v.error||v.notFound) return '';
        if(k==='comp') return esc(v.comp||'–');
        return Vol.deviceHtml(v, k, '<span class="muted">미확인</span>');
      }
      if (!it.vol) return AI.hasAd === false ? (k === 'total' ? '<span class="muted" title="API 설정에서 검색광고 키를 넣으면 자동으로 표시돼요">키 필요</span>' : '') : '<span class="muted" title="[검색량 붙이기]를 누르면 조회해요">-</span>';
      if (it.vol.error) return '<span class="muted" title="' + esc(it.vol.error) + '">오류</span>';
      if (it.vol.notFound) return k === 'total' ? '<span class="muted">일치값 없음</span>' : '';
      if (k === 'comp') return `<span class="comp ${esc(it.vol.comp)}">${esc(it.vol.comp)}</span>`;
      if (k === 'total') return `<b>${Vol.html(it.vol, esc(volLabel(it.vol)))}</b>`;
      return Vol.deviceHtml(it.vol, k, '<span class="muted">미확인</span>');
    };
    const header = `<thead><tr><th data-ai-col="check" class="l" style="width:30px"><input type="checkbox" id="aiAll" title="표에 보이는 키워드 전체 체크 / 다시 누르면 전체 해제"></th><th data-ai-col="rowNumber" class="rn">#</th>${COLS.map(([k,n,c]) => `<th data-ai-col="${k}" data-k="${k}" class="${c || ''}">${k==='verify' ? heading : n}<span class="ar">↕</span></th>`).join('')}<th data-ai-col="searchTrend" class="l" title="네이버 데이터랩 상대지수 · 키워드별 추세">검색 추세</th><th data-ai-col="remove"></th></tr></thead>`;
    const rendered = rows.map((it) => ({ key:it.keyword, checked:!!it._sel, html:`<tr>
        <td data-ai-col="check" class="l"><input type="checkbox" data-sel="${esc(it.keyword)}" ${it._sel ? 'checked' : ''}></td><td data-ai-col="rowNumber" class="rn"></td>
        <td data-ai-col="keyword" class="l kwc"><a href="#" data-go="${esc(it.keyword)}">${esc(it.keyword)}</a>${it.source && it.source !== 'AI' ? ` <span class="muted" title="${it.source === '검색데이터' ? '네이버 키워드 도구에 실제로 있는 키워드' : it.source === '자동완성' ? '네이버·구글 자동완성/관련 검색어에 실제로 나온 키워드' : ''}">(${esc(it.source)})</span>` : ''}${fitChip(it)}${personaCell(it)}</td>
        <td data-ai-col="status" class="l"><span class="st" data-s="${esc(it.status)}">${esc(it.status)}</span>${it.kind ? `<div class="muted" style="font-size:11px">${esc(it.kind)}</div>` : ''}</td>
        <td data-ai-col="verify" class="l" style="min-width:150px">${isHeld(it)?`<span class="muted">${statusText(it)}</span>`:verifyCell(it,form)}</td>
        <td data-ai-col="match" class="l">${esc(it.match || '')}</td>
        <td data-ai-col="intent" class="l">${esc(it.intent || '')}</td>
        <td data-ai-col="reason" class="l muted" style="white-space:normal;min-width:110px">${esc(it.reason || '')}</td>
        <td data-ai-col="total">${vcell(it, 'total')}</td><td data-ai-col="pc" class="pc">${vcell(it, 'pc')}</td><td data-ai-col="mo" class="mo">${vcell(it, 'mo')}</td><td data-ai-col="comp">${vcell(it, 'comp')}</td>
        <td data-ai-col="searchTrend" class="l ai-trend-cell">${showTrend?SearchTrend.cell(hasTrend(it)?it.searchTrend:null,trendVerdict(it,limits),esc):''}</td>
        <td data-ai-col="remove"><a href="#" class="muted" data-x="${esc(it.keyword)}" title="삭제" style="text-decoration:none">✕</a></td></tr>`}));
    tableView.paint(table, {scope:AI.cur, header, rows:rendered, sortKey:key, sortDir:dir, heading,
      empty:AI.items.length ? '이 조건에 맞는 키워드가 없어요' : '브리프를 작성하고 “키워드 생성”을 누르세요. 다른 주제는 왼쪽 “+ 새 탭”에서 시작할 수 있어요.'}, viewport);
    const syncAll = () => {
      drawFb();
      const n = rows.filter(it => it._sel).length, cb = $('#aiAll');
      cb.checked = !!rows.length && n===rows.length;
      cb.indeterminate = n>0 && n<rows.length;
      actCount();
    };
    table.onchange = (e) => {
      const node=e.target;
      if (node.id==='aiAll') { const on=!(rows.length&&rows.every(it=>it._sel)); rows.forEach(it=>it._sel=on); draw(); }
      else if (node.hasAttribute('data-sel')) { const it=AI.items.find(x=>x.keyword===node.dataset.sel); if (it) it._sel=node.checked; syncAll(); }
    };
    table.onclick = (e) => {
      const th=e.target.closest('th[data-k]');
      if(th){const k=th.dataset.k;AI.sort={key:k,dir:AI.sort.key===k?-AI.sort.dir:['total','pc','mo','verify','comp'].includes(k)?-1:1};draw({reorient:true});return;}
      const a=e.target.closest('a[data-x],a[data-undec],a[data-mix1],a[data-go]');
      if(!a)return;
      e.preventDefault();
      const d=a.dataset;
      if(d.x!=null) void removeOneResult(d.x);
      else if(d.undec!=null){const it=AI.items.find(x=>x.keyword===d.undec);if(it){delete it.decision;save();draw();}}
      else if(d.mix1!=null)openMixed(false,AI.items.filter(it=>it.keyword===d.mix1));
      else if(d.go!=null){showAI(false);run(d.go);scrollTo({top:0});}
    };
    syncAll();
    drawRejected();
  }

  // 제외 목록(부적합 판정 후 지운 키워드): 다음 생성에서 빠짐
  function drawRejected() {
    const rej = AI.cur.rejected || [];
    $('#aiRejBox').classList.toggle('hidden', !rej.length);
    $('#aiRejSum').innerHTML = `제외 목록 ${rej.length}개 <span class="muted" style="font-weight:500">· 부적합으로 지웠거나 직접 제외한 키워드로, 이 탭에서는 다시 생성되지 않아요</span>`;
    if (!rej.length) { $('#aiRej').innerHTML = ''; return; }
    const fd = (t) => { const d = new Date(t); return `${d.getMonth() + 1}.${d.getDate()} ${d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`; };
    $('#aiRej').innerHTML = `<div style="display:flex;justify-content:flex-end;margin:6px 0"><button class="btn" id="aiRejClear">제외 목록 비우기</button></div>
      <div class="tbl-wrap" style="max-height:260px"><table class="mini"><tr><th>키워드</th><th style="text-align:left">제외 사유</th><th>제외한 때</th><th></th></tr>
      ${rej.slice().reverse().map((r) => `<tr><td>${esc(r.keyword)}</td><td style="text-align:left" class="muted">${esc(r.reason)}</td><td class="muted">${fd(r.at)}</td><td><a href="#" class="ext" data-unrej="${esc(r.keyword)}">제외 해제</a></td></tr>`).join('')}</table></div>`;
    $('#aiRejClear').onclick = async () => { if (await uiConfirm(`제외 목록 ${rej.length}개를 모두 비울까요? 비우면 다음 생성에서 다시 나올 수 있어요.`)) { AI.cur.rejected = []; save(); draw(); } };
    $$('[data-unrej]', $('#aiRej')).forEach((a) => (a.onclick = (e) => { e.preventDefault(); AI.cur.rejected = rej.filter((r) => r.keyword !== a.dataset.unrej); save(); draw(); $('#aiRejBox').open = true; }));
  }
  const fval = (it, k) => k === 'len' ? charLen(it.keyword) : k === 'total' ? Vol.bounds(it.vol) : Vol.part(it.vol, k);
  function viewRows() {
    const minVol = Math.max(0, Math.round(Number($('#aiMinVol').value) || 0));
    const personaMatch = it => (!AI.tailFilter || it.tail === AI.tailFilter) && (!AI.targetFilter || targetNames(it).includes(AI.targetFilter)) &&
      (!AI.reviewFilter || isPersonaItem(it) && (AI.reviewFilter === 'hold' ? isHeld(it) : !isHeld(it))) &&
      (!AI.volumeFilter || isPersonaItem(it) && volumeReview(it,minVol).group === AI.volumeFilter);
    const limits=trendLimits(minVol);
    return AI.items.filter(it=>(!AI.trendOnly||(hasTrend(it)&&trendVerdict(it,limits).key==='recommended'))&&(AI.filter==='전체'||it.status===AI.filter)&&verdictMatches(vsum(it).group,AI.vfilter)&&personaMatch(it)&&(!AI.fitFilter||fitOf(it)===AI.fitFilter)&&(!AI.fb||AI.fb.pass(it.keyword,k=>fval(it,k))));
  }

  function exportXlsx() {
    if (!AI.items.length) return alert('내보낼 결과가 없어요');
    const rows = viewRows();
    const guided=AI.items.some(isPersonaItem), minVol=readForm().minVol;
    const extra=guided?['유형','부모 시드','페르소나','발굴 상태','브리프 관련성 (AI)','관련성 검토 횟수','마지막 관련성 사유','월간 검색량 검토 기준','검색량 상태','발견일','검색량 조회일','PC 검색 결과 확인','모바일 검색 결과 확인']:[];
    const dataCol=AI.items.some(it=>it.via);
    const head = ['키워드', '글자 수', '중복 상태', '구분', '겹치는 기존 키워드', '조건 검증', '적합 횟수', '검증 횟수', '마지막 판정 사유', '의도', '이유', '출처', '월간 검색량', 'PC', 'Mobile', '경쟁 정도', '검색량 조회 상태', ...extra, ...(dataCol?['실제 데이터 우선 분류']:[])];
    const num=(it,k)=>k==='total' ? Vol.out(it.vol) : Vol.deviceOut(it.vol,k);
    const data = [head, ...rows.map((it) => {
      const cs = historicalChecks(it), scoped = briefChecks(it);
      const v = vsum({...it, checks:cs});
      return [it.keyword, charLen(it.keyword), it.status, it.kind || '', it.match || '', isPersonaItem(it) && !cs.length && !it.decision ? '' : v.label, v.p, v.n, cs.length ? cs[cs.length - 1].reason : '', it.intent || '', it.reason || '', it.source || '', num(it, 'total'), num(it, 'pc'), num(it, 'mo'), it.vol?.comp&&!it.vol.notFound?it.vol.comp:'', !it.vol && AI.hasAd === false ? 'API 키 미설정' : Vol.status(it.vol), ...(guided?(isPersonaItem(it)?[Brief.TAIL_LABELS[it.tail],it.seed||'',(it.personas||[]).map(p=>p.name+(p.source===Brief.SOURCE.ai?' (가설)':'')).join(' · '),statusText(it),isHeld(it)?'':briefVerdict(it),scoped.length,scoped.at(-1)?.reason||'',minVol,volumeReview(it,minVol).label,it.foundAt||'',it.vol?.checkedAt||'','미확인','미확인']:extra.map(()=>'')):[]), ...(dataCol?[it.via==='gap'?'AI 새 표현':it.via==='data'?(it.fit==='core'?'핵심':'주변'):'']:[])];
    })];
    const blob = XlsxLite.writeXlsx([{ name: 'AI 키워드', rows: data, widths: [28,8,10,22,22,12,9,9,22,10,22,15,12,10,10,10,16,...(guided?[10,24,25,14,20,14,24,20,21,24,24,18,18]:[]),...(dataCol?[16]:[])] }]);
    const a = document.createElement('a');
    const name = (AI.cur.name || 'AI키워드').replace(/[\\/:*?"<>|]/g, '').slice(0, 30);
    const tag=exportFilters();
    a.href = URL.createObjectURL(blob);
    a.download = `${name}_${tag ? tag + '_' : ''}${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
  }

  function openDirectBrief(topic,examples) {
    if (guardBusy()) return false;
    const draft=newDraft();
    Object.assign(draft.form,{briefMode:'direct',topic:String(topic||''),examples:(examples||[]).slice(0,30).join(', ')});
    openTab(draft); save(); return true;
  }
  window.__AI = { AI, drawSide, openDirectBrief, norm, checkOne, buildIndex, recheckAll, addItems, draw, refreshModel, handleFiles, vsum, openTab, newDraft, streamPost, progress, progHTML };
  mount();
})();

// 금지 키워드: 설정 열기 링크 · 설정 저장 후 개수 갱신
document.addEventListener('click', (e) => {
  if (e.target?.id !== 'aiBanEdit') return;
  e.preventDefault();
  Promise.resolve(window.openSettings?.('rules')).then(() => setTimeout(() => document.querySelector('[data-sec="banned"]')?.scrollIntoView({ block: 'start' }), 150));
});
