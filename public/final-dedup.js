// 3단계 최종 중복: 등록 직전, 운영 원장(계정 스냅샷)과 대조해 등록 가능 여부를 정해요. (2026-12-11 재설계 Phase 1)
// 판정표(설계서 5-2)는 1차(발굴, stage 'first')와 최종(등록 직전, stage 'final')을 같은 규칙으로 판정해요.
// 식별·매칭은 K1(kw-key.js), '확인 필요' 판단만 K2·어순·포함·1글자 차이를 써요. 계정에는 아무것도 쓰지 않아요.
(function () {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const KwKey = node ? require('./kw-key.js') : window.KwKey;
  const STALE_HOURS = 24;
  const SCOPE_LABEL = { pc: 'PC', mo: '모바일', all: 'PC+모바일' };
  const scopeOf = (v) => (v === 'pc' || v === 'mo' || v === 'all' ? v : null);
  // 두 기기 범위가 겹치는지: true · false · null(하나라도 모름)
  const overlap = (a, b) => { a = scopeOf(a); b = scopeOf(b); return !a || !b ? null : a === 'all' || b === 'all' || a === b; };
  const devicesToScope = (d) => (d && typeof d.pc === 'boolean' && typeof d.mobile === 'boolean' ? (d.pc && d.mobile ? 'all' : d.pc ? 'pc' : d.mobile ? 'mo' : null) : null);
  // 그룹 기기 범위: 사용자가 정한 값 > API 타게팅 값 > 모름
  const groupScope = (g) => scopeOf(g?.scope) || devicesToScope(g?.devices);
  const ageHours = (at, now = Date.now()) => { const t = Date.parse(at); return Number.isFinite(t) ? Math.max(0, (now - t) / 3600000) : Infinity; };
  const sortKey = (n) => [...n].sort().join('');
  const tokens = (s) => String(s ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).sort().join(' ');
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
  // 다른 작업 묶음의 단계 순서 (Phase 2부터 채워져요). 최종 단계에서는 '업로드 대기' 이후면 막아요.
  const BATCH_STAGES = ['discover', 'analyze', 'final', 'register', 'upload', 'confirmed'];
  const ACTION_LABEL = { go: '진행', decide: '선택 필요', block: '등록 불가', separate: '별도 목록', merge: '하나만 남김', hide: '기본 숨김', info: '표시만' };

  // ledger: { keywords: [{id,gid,kw,k1?,on,goneAt}], groups: { gid: {name,campaignName,scope,devices} } }
  // target: { groupId, scope } (최종 단계는 groupId 필수, scope가 없으면 그룹 범위)
  function judge(candidates, ctx = {}, { stage = 'final' } = {}) {
    const first = stage === 'first';
    const now = ctx.now ?? Date.now();
    const d = ctx.dedup || {};
    const k2 = typeof ctx.k2 === 'function' ? ctx.k2 : KwKey.makeK2(d);
    const groups = ctx.ledger?.groups || {};
    const target = ctx.target || {};
    const tScope = scopeOf(target.scope) || groupScope(groups[target.groupId]);
    const rows = (ctx.ledger?.keywords || []).map((r) => ({ ...r, k1: r.k1 || KwKey.k1(r.kw), n: k2(r.kw), live: !r.goneAt && r.on !== false, scope: groupScope(groups[r.gid]) }));
    const byK1 = new Map(), bySort = new Map();
    for (const r of rows) {
      if (!r.k1) continue;
      if (!byK1.has(r.k1)) byK1.set(r.k1, []);
      byK1.get(r.k1).push(r);
      const sk = sortKey(r.n);
      if (!bySort.has(sk)) bySort.set(sk, []);
      bySort.get(sk).push(r);
    }
    const refs = new Map();
    for (const l of ctx.refLists || []) for (const k of l.keywords || []) { const x = KwKey.k1(k); if (x && !refs.has(x)) refs.set(x, { kw: k, list: l.name }); }
    const excluded = new Map((ctx.excluded || []).map((e) => [KwKey.k1(e.keyword), e]));
    const batches = new Map();
    for (const b of ctx.batches || []) for (const k of b.keywords || []) { const x = KwKey.k1(k); if (x && !batches.has(x)) batches.set(x, b); }
    const where = (r) => ({ keyword: r.kw, id: r.id, gid: r.gid, group: groups[r.gid]?.name || r.gid, campaign: groups[r.gid]?.campaignName || '', scope: r.scope, on: r.goneAt ? 'gone' : r.on === false ? 'off' : r.on === true ? 'on' : 'unknown' });
    const tMin = d.typoMinLen ?? 4, cMin = d.containMinLen ?? 2;
    const seen = new Map(), out = [];
    (Array.isArray(candidates) ? candidates : []).forEach((raw, i) => {
      const keyword = KwKey.k0(raw), k1 = KwKey.k1(raw);
      const row = { no: i + 1, keyword, k1, verdict: '', action: '', reason: '', matches: [] };
      const set = (verdict, action, reason, matches = []) => Object.assign(row, { verdict, action, reason, matches: matches.map(where) });
      if (!k1) { set('빈 값', 'merge', '키워드가 비어 있어요'); out.push(row); return; }
      // R1 후보끼리 K1 같음
      if (seen.has(k1)) { set('후보 중복', 'merge', `${seen.get(k1)}번째 줄과 같은 키워드라 하나만 남겨요`); out.push(row); return; }
      seen.set(k1, i + 1);
      const m = byK1.get(k1) || [];
      const sameGroup = target.groupId ? m.filter((r) => r.gid === target.groupId) : [];
      const others = m.filter((r) => !target.groupId || r.gid !== target.groupId);
      const unknownState = (list) => (list.some((r) => r.on == null && !r.goneAt) ? ' (상태 미확인은 운영 중으로 봐요)' : '');
      if (sameGroup.some((r) => r.live)) { // R2
        const hit = sameGroup.filter((r) => r.live);
        first ? set('운영 중', 'hide', '대상 그룹에서 이미 운영 중' + unknownState(hit), hit) : set('이미 운영 중', 'block', '같은 광고그룹에 이미 있어요 (같은 그룹 중복 등록 불가)' + unknownState(hit), hit);
      } else if (sameGroup.length) { // R5 (같은 그룹 OFF·삭제됨)
        first ? set('중지된 키워드', 'info', '대상 그룹에 중지·삭제된 같은 키워드가 있어요', sameGroup) : set('재활성화 후보', 'separate', '대상 그룹에 중지·삭제된 같은 키워드가 있어요. 새로 등록하지 말고 다시 켤지 확인하세요', sameGroup);
      } else {
        const liveSame = others.filter((r) => r.live && overlap(r.scope, tScope) === true);
        const liveUnknown = others.filter((r) => r.live && overlap(r.scope, tScope) === null);
        const offNear = others.filter((r) => !r.live && overlap(r.scope, tScope) !== false);
        const liveOther = others.filter((r) => r.live && overlap(r.scope, tScope) === false);
        if (liveSame.length) { // R3
          first ? set('운영 중', 'info', '같은 기기의 다른 그룹에서 운영 중' + unknownState(liveSame), liveSame) : set('그룹 간 중복', 'decide', '같은 기기의 다른 그룹에서 운영 중이에요. 전략(입찰·소재)이 같으면 한 그룹만 노출돼요' + unknownState(liveSame), liveSame);
        } else if (liveUnknown.length) { // R3 (기기 범위 모름)
          first ? set('운영 중', 'info', '다른 그룹에서 운영 중 (기기 범위 미지정)', liveUnknown) : set('그룹 간 중복', 'decide', '다른 그룹에서 운영 중인데 기기 범위를 몰라 같은 기기인지 확인하지 못했어요. 운영 원장에서 그룹 기기 범위를 정하면 자동으로 판정해요', liveUnknown);
        } else if (offNear.length) { // R5
          first ? set('중지된 키워드', 'info', '다른 그룹에 중지·삭제된 같은 키워드가 있어요', offNear) : set('재활성화 후보', 'separate', '다른 그룹에 중지·삭제된 같은 키워드가 있어요. 새로 등록할지, 기존 키워드를 다시 켤지 확인하세요', offNear);
        } else if (liveOther.length) { // R4
          set('다른 기기 운영 중', first ? 'info' : 'go', '다른 기기 그룹에서만 운영 중이라 정상 진행해요', liveOther);
        }
      }
      if (!row.verdict && excluded.has(k1)) { // R6
        const e = excluded.get(k1);
        if (first) set('이전 제외', 'hide', `이전 작업에서 제외: ${e.reason || '이유 없음'}${e.batch ? ` (${e.batch})` : ''}`);
      }
      if (!row.verdict && batches.has(k1)) { // R7
        const b = batches.get(k1);
        const late = BATCH_STAGES.indexOf(b.stage) >= BATCH_STAGES.indexOf('upload');
        if (first) set('다른 작업 진행 중', 'info', `'${b.name}' 작업에 이미 있어요`);
        else if (late) set('다른 작업과 겹침', 'block', `'${b.name}' 작업이 업로드 대기 이후라 이 키워드는 그쪽에서 등록돼요`);
        else set('다른 작업 진행 중', 'go', `'${b.name}' 작업에도 있어요 (아직 업로드 전)`);
      }
      if (!row.verdict) { // R8 K2 같음 · 어순만 다름
        const n = k2(raw);
        const hits = [];
        for (const r of bySort.get(sortKey(n)) || []) {
          if (r.k1 === k1) continue;
          const order = d.order !== false && r.n.length === n.length && (r.n + r.n).includes(n) && r.n !== n;
          if (r.n === n || order || (d.order !== false && tokens(r.kw) === tokens(raw))) hits.push(r);
        }
        if (hits.length) {
          const why = hits.some((r) => r.n === n) ? '띄어쓰기 외 기호·같은 말만 다른' : '어순만 다른';
          set('확인 필요', first ? 'info' : 'decide', `${why} 운영 키워드가 있어요. 다른 검색어일 수 있어 자동으로 빼지 않아요`, hits.slice(0, 3));
        }
      }
      if (!row.verdict) { // R9 포함 · 1글자 차이
        const n = k2(raw);
        const hits = [];
        for (const r of rows) {
          if (!r.n || r.n === n) continue;
          if (tMin > 0 && n.length >= tMin && (d.typoDigits === false || n.replace(/\D/g, '') === r.n.replace(/\D/g, '')) && lev1(n, r.n)) hits.push([r, '1글자 차이']);
          else if (cMin > 0 && Math.min(n.length, r.n.length) >= cMin && (r.n.includes(n) || n.includes(r.n))) hits.push([r, '포함']);
          if (hits.length >= 3) break;
        }
        if (hits.length) set('참고', first ? 'info' : 'go', `비슷한 운영 키워드가 있어요 (${[...new Set(hits.map((h) => h[1]))].join('·')})`, hits.map((h) => h[0]));
      }
      if (!row.verdict && refs.has(k1)) { // R10 참고 목록
        const r = refs.get(k1);
        set(first ? '참고 목록 일치' : '참고', first ? 'info' : 'go', `참고 목록 '${r.list}'에 있어요`);
      }
      if (!row.verdict) set(first ? '신규' : '등록 가능', 'go', '');
      out.push(row);
    });
    const counts = {};
    for (const r of out) counts[r.verdict] = (counts[r.verdict] || 0) + 1;
    const age = ageHours(ctx.snapshotAt, now);
    const provisional = !first && age > (ctx.staleHours ?? STALE_HOURS);
    return { stage, rows: out, counts, target: { groupId: target.groupId || '', scope: tScope }, snapshotAt: ctx.snapshotAt || '', ageHours: age, provisional, blockedNext: provisional };
  }
  // 등록 파일로 넘길 수 있는 줄: 진행 + 사용자가 '진행'을 고른 선택 필요 줄 (선택 안 한 줄이 있으면 null)
  function exportable(result, decisions = new Map()) {
    const pending = result.rows.filter((r) => r.action === 'decide' && !decisions.has(r.k1));
    if (pending.length) return { ok: false, pending: pending.length, rows: [] };
    return { ok: !result.provisional, pending: 0, rows: result.rows.filter((r) => r.action === 'go' || (r.action === 'decide' && decisions.get(r.k1) === 'go')) };
  }

  // 서버 응답 읽기: 파일만 바뀝고 서버를 아직 다시 시작하지 않았으면 원장 주소가 없어 JSON이 아닌 404('Not found')가 와요
  // → 알아볼 수 있는 안내로 바꿔요. 새 서버의 404는 JSON({error})이라 그대로 써요
  const OLD_SERVER = '운영 원장·최종 중복은 서버를 다시 시작한 뒤 쓸 수 있어요. 위쪽 띠의 [서버 다시 시작]을 누르거나 start.bat을 다시 실행해 주세요.';
  async function readJson(r) {
    const text = await r.text();
    try { return JSON.parse(text); } catch { throw Object.assign(new Error(r.status === 404 ? OLD_SERVER : `서버 응답을 읽지 못했어요 (${r.status}).`), { status: r.status }); }
  }

  const api = { judge, exportable, overlap, scopeOf, groupScope, devicesToScope, ageHours, readJson, OLD_SERVER, STALE_HOURS, SCOPE_LABEL, ACTION_LABEL, BATCH_STAGES };
  if (node) { module.exports = api; return; }
  window.FinalDedup = api;

  // ---------------------------------------------------------------- 화면 (3 최종 중복)
  const $ = (id) => document.getElementById(String(id).replace(/^#/, ''));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmtN = (n) => Number(n || 0).toLocaleString('ko-KR');
  const fmtAt = (at) => { const t = new Date(at); return isNaN(t) ? '-' : `${t.getMonth() + 1}.${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; };
  const ageText = (h) => (!Number.isFinite(h) ? '받은 적 없음' : h < 1 ? `${Math.max(1, Math.round(h * 60))}분 전` : h < 48 ? `${Math.round(h)}시간 전` : `${Math.round(h / 24)}일 전`);
  const S = { state: null, result: null, decisions: new Map(), refs: [], refOn: new Set(), filter: '전체' };
  const v = document.createElement('main');
  v.id = 'fdupView'; v.className = 'ai-main sec hidden'; v.setAttribute('aria-labelledby', 'fdHeading');
  v.innerHTML = `<header><h2 id="fdHeading">최종 중복 <span class="muted" style="font-size:13px;font-weight:500">3단계 · 등록 직전 확인</span></h2>
    <p>등록하려는 키워드를 운영 원장(네이버 계정 스냅샷)과 대조해 <b>등록 가능 · 선택 필요 · 등록 불가</b>로 나눠요. 같은 그룹·같은 기기·ON/OFF까지 봐요. 계정에는 아무것도 쓰지 않아요.</p></header>
    <div class="card st-card" id="fdSnap"><span class="muted">운영 원장을 읽는 중...</span></div>
    <div class="card st-card">
      <div class="st-form">
        <label>등록할 광고그룹 <select class="hsel" id="fdGroup"></select></label>
        <label>대상 기기 <select class="hsel" id="fdScope"><option value="">그룹 기기 범위 따르기</option><option value="pc">PC</option><option value="mo">모바일</option><option value="all">PC+모바일</option></select></label>
      </div>
      <div class="muted" id="fdGroupNote" style="font-size:12px;margin:4px 0 8px"></div>
      <label class="muted" for="fdInput">후보 키워드 (줄바꿈·쉼표로 구분 · 네이버 목록을 그대로 붙여넣어도 머리글·요약 줄은 빼요)</label>
      <textarea id="fdInput" class="inp" rows="6" placeholder="운전자보험추천&#10;운전자보험비교"></textarea>
      <div class="st-tools" style="margin-top:6px"><label class="btn sm" style="cursor:pointer">파일 넣기<input type="file" id="fdFile" accept=".xlsx,.xlsm,.csv,.txt,.tsv" hidden></label><span class="muted" id="fdCount"></span></div>
      <details id="fdRefBox" style="margin-top:8px"><summary class="muted">참고 목록도 함께 보기 (켠 목록에 있으면 '참고'로 표시)</summary><div id="fdRefs" style="margin-top:6px"></div></details>
      <div class="st-tools" style="margin-top:10px"><button type="button" class="btn pri" id="fdRun">최종 중복 검사</button><span class="muted" id="fdMsg"></span></div>
    </div>
    <section class="card st-card hidden" id="fdResult" aria-label="최종 중복 결과">
      <div class="st-tools" id="fdChips"></div>
      <div class="muted" id="fdNote" style="font-size:12px;margin:6px 0"></div>
      <div class="tbl-wrap" id="fdTbl" style="max-height:620px"></div>
      <div class="st-tools" style="margin-top:10px"><button type="button" class="btn pri" id="fdExport">등록 가능 목록 받기 (TXT)</button><button type="button" class="btn" id="fdExportX">전체 결과 엑셀</button><button type="button" class="btn" id="fdSep">재활성화 후보 받기</button><button type="button" class="btn" id="fdSave">결과 저장</button><span class="muted" id="fdExportMsg"></span></div>
    </section>`;
  $('main').after(v);

  const splitList = (s) => String(s || '').split(/[\r\n,\t]+/).map((x) => x.trim()).filter(Boolean);
  const candidates = () => window.NaverExport.cleanKeywords(splitList($('#fdInput').value));
  const ledgerCtx = () => {
    const L = S.state?.ledger;
    const groups = Object.fromEntries((L?.groups || []).map((g) => [g.id, g]));
    return { ledger: { keywords: L?.keywords || [], groups }, snapshotAt: L?.snapshot?.fetchedAt || '', dedup: window.SETTINGS?.rules?.dedup || {} };
  };
  function drawCount() {
    const c = candidates();
    $('#fdCount').textContent = c.keywords.length ? `${fmtN(c.keywords.length)}개${c.dropped.length ? ` (머리글·요약 ${c.dropped.length}줄 제외)` : ''}` : '';
  }
  function drawSnap() {
    const st = S.state, L = st?.ledger, snap = L?.snapshot;
    if (!st) return;
    const h = ageHours(snap?.fetchedAt);
    const stale = !snap || h > STALE_HOURS;
    $('#fdSnap').innerHTML = snap
      ? `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>운영 원장 기준</b><span>스냅샷 ${esc(fmtAt(snap.fetchedAt))} (${esc(ageText(h))}) · ${snap.source === 'api' ? 'API' : '파일'} · 광고그룹 ${fmtN(L.counts?.groups)} · 키워드 ${fmtN(L.counts?.keywords)}</span>${stale ? `<span class="st" data-s="중복">${STALE_HOURS}시간 넘음 · 결과는 임시</span>` : '<span class="st" data-s="신규">최신</span>'}<a href="#" class="ext" id="fdGoLedger">운영 원장에서 새로 받기</a></div>${stale ? `<div class="muted" style="font-size:12px;margin-top:4px">그사이 다른 사람이 키워드를 등록하거나 껐을 수 있어요. 스냅샷을 새로 받기 전에는 내려받기·저장을 막아요.</div>` : ''}`
      : '<b>운영 원장이 비어 있어요.</b> <a href="#" class="ext" id="fdGoLedger">운영 원장</a>에서 스냅샷을 먼저 받아 주세요.';
    const go = $('#fdGoLedger'); if (go) go.onclick = (e) => { e.preventDefault(); window.__LAYOUT?.go('ledger'); };
    const sel = $('#fdGroup'), keep = sel.value;
    const groups = (L?.groups || []).filter((g) => !g.goneAt).sort((a, b) => String(a.campaignName).localeCompare(String(b.campaignName), 'ko') || String(a.name).localeCompare(String(b.name), 'ko'));
    sel.innerHTML = '<option value="">광고그룹 선택</option>' + groups.map((g) => `<option value="${esc(g.id)}">${esc(g.campaignName ? g.campaignName + ' › ' : '')}${esc(g.name)}${groupScope(g) ? ' · ' + SCOPE_LABEL[groupScope(g)] : ' · 기기 미지정'}</option>`).join('');
    if (keep && groups.some((g) => g.id === keep)) sel.value = keep;
    drawGroupNote();
    $('#fdRefs').innerHTML = S.refs.length ? S.refs.map((r) => `<label style="display:block"><input type="checkbox" data-ref="${esc(r.id)}" ${S.refOn.has(r.id) ? 'checked' : ''}> ${esc(r.name)} <span class="muted">${fmtN(r.keywords.length)}개</span></label>`).join('') : '<span class="muted">저장된 참고 목록이 없어요.</span>';
    v.querySelectorAll('[data-ref]').forEach((cb) => (cb.onchange = () => { cb.checked ? S.refOn.add(cb.dataset.ref) : S.refOn.delete(cb.dataset.ref); S.result = null; drawResult(); }));
  }
  function drawGroupNote() {
    const g = (S.state?.ledger?.groups || []).find((x) => x.id === $('#fdGroup').value);
    const sc = scopeOf($('#fdScope').value) || groupScope(g);
    $('#fdGroupNote').textContent = !g ? '' : `${g.campaignName ? g.campaignName + ' › ' : ''}${g.name} · 키워드 ${fmtN(g.keywordCount)}/1,000 · 기기 ${sc ? SCOPE_LABEL[sc] : '미지정 (다른 그룹과 같은 기기인지 판단하지 못해 "선택 필요"가 늘 수 있어요)'}`;
  }
  async function load() {
    try {
      const [st, src] = await Promise.all([fetch('/api/ledger', { cache: 'no-store' }).then(readJson), window.SourceCatalog?.read().catch(() => ({ sources: [] }))]);
      if (st.error) throw new Error(st.error);
      S.state = st;
      S.refs = (src?.sources || []).map((s) => ({ id: String(s.id), name: s.name, keywords: window.NaverExport.cleanKeywords(s.keywords).keywords }));
      drawSnap();
      // 원장이 바뀌었으면(새 스냅샷·기기 범위) 예전 결과를 두지 않고 다시 검사해요
      if (S.result && S.result.version !== st.ledger.version) {
        if ($('#fdGroup').value && candidates().keywords.length) run({ keep: true });
        else { S.result = null; S.decisions = new Map(); drawResult(); $('#fdMsg').textContent = '운영 원장이 바뀌었는데 대상 광고그룹이 없어 결과를 지웠어요. 다시 골라 검사해 주세요.'; }
      }
    } catch (e) { $('#fdSnap').innerHTML = `<span style="color:#b91c1c">운영 원장을 읽지 못했어요: ${esc(e.message)}</span>`; }
  }
  function run({ keep = false } = {}) {
    const c = candidates();
    if (!S.state?.ledger?.snapshot) return ($('#fdMsg').textContent = '운영 원장 스냅샷이 없어요. 먼저 운영 원장에서 받아 주세요.');
    if (!$('#fdGroup').value) return ($('#fdMsg').textContent = '등록할 광고그룹을 골라 주세요.');
    if (!c.keywords.length) return ($('#fdMsg').textContent = '후보 키워드를 넣어 주세요.');
    const ctx = { ...ledgerCtx(), target: { groupId: $('#fdGroup').value, scope: $('#fdScope').value }, refLists: S.refs.filter((r) => S.refOn.has(r.id)) };
    const t0 = performance.now(), prev = S.result, prevDecisions = S.decisions;
    S.result = judge(c.keywords, ctx, { stage: 'final' });
    S.result.dropped = c.dropped;
    S.result.version = S.state.ledger.version;
    // 대상 그룹·기기가 같으면 고른 선택을 이어요. 단, 판정·이유가 그대로인 줄만 (이유가 바뀌면 다시 고르게)
    const same = !!prev && prev.target.groupId === S.result.target.groupId && prev.target.scope === S.result.target.scope;
    const prevRows = new Map((same ? prev.rows : []).map((r) => [r.k1, r]));
    const kept = new Map(), changed = [];
    for (const [k, d] of same ? prevDecisions : []) {
      const now = S.result.rows.find((r) => r.k1 === k && r.action === 'decide'), old = prevRows.get(k);
      if (now && old && old.verdict === now.verdict && old.reason === now.reason) kept.set(k, d); else if (now) changed.push(k);
    }
    S.decisions = kept;
    if (!same || (S.filter !== '전체' && !S.result.counts[S.filter])) S.filter = '전체';
    $('#fdMsg').textContent = `${keep ? '운영 원장이 바뀌어 다시 검사했어요' : '검사 완료'} · ${fmtN(c.keywords.length)}개 · ${Math.round(performance.now() - t0)}ms${kept.size ? ` · 고른 선택 ${fmtN(kept.size)}개 유지` : ''}${changed.length ? ` · ${fmtN(changed.length)}개는 판정 이유가 바뀌어 다시 골라 주세요` : ''}`;
    drawResult();
    if (!keep) $('#fdResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const tone = (a) => (a === 'go' ? '신규' : a === 'decide' || a === 'separate' ? '유사' : '중복');
  function drawResult() {
    const R = S.result, box = $('#fdResult');
    box.classList.toggle('hidden', !R);
    if (!R) return;
    const order = ['등록 가능', '다른 기기 운영 중', '참고', '다른 작업 진행 중', '그룹 간 중복', '확인 필요', '이미 운영 중', '재활성화 후보', '다른 작업과 겹침', '후보 중복', '빈 값'];
    const names = Object.keys(R.counts).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    $('#fdChips').innerHTML = ['전체', ...names].map((n) => `<button type="button" class="btn sm ${S.filter === n ? 'pri' : ''}" data-ff="${esc(n)}">${esc(n)} ${fmtN(n === '전체' ? R.rows.length : R.counts[n])}</button>`).join('');
    v.querySelectorAll('[data-ff]').forEach((b) => (b.onclick = () => { S.filter = b.dataset.ff; drawResult(); }));
    const ex = exportable(R, S.decisions);
    $('#fdNote').innerHTML = [R.provisional ? `<b style="color:#b91c1c">임시 결과</b>: 스냅샷이 ${STALE_HOURS}시간보다 오래됐어요. 운영 원장에서 새로 받은 뒤 다시 검사하면 내려받기·저장을 쓸 수 있어요.` : '',
      ex.pending ? `<b style="color:#b45309">선택 필요 ${fmtN(ex.pending)}개</b>: 각 줄에서 진행/제외를 골라야 등록 가능 목록을 받을 수 있어요.` : '',
      R.dropped?.length ? `입력의 머리글·요약 ${R.dropped.length}줄은 뺐어요.` : ''].filter(Boolean).join(' · ');
    const list = S.filter === '전체' ? R.rows : R.rows.filter((r) => r.verdict === S.filter);
    const matchText = (r) => r.matches.map((m) => `${m.keyword} — ${m.campaign ? m.campaign + ' › ' : ''}${m.group} · ${m.scope ? SCOPE_LABEL[m.scope] : '기기 미지정'} · ${{ on: 'ON', off: 'OFF', gone: '삭제됨', unknown: '상태 모름' }[m.on]}`).join('<br>');
    $('#fdTbl').innerHTML = `<table class="rel" style="min-width:860px"><thead><tr><th style="width:52px">#</th><th class="l">후보 키워드</th><th class="l">판정</th><th class="l">이유</th><th class="l">겹친 운영 키워드 (캠페인 › 그룹 · 기기 · 상태)</th><th class="l" style="width:130px">결정</th></tr></thead><tbody>${list.slice(0, 2000).map((r) => `<tr><td>${r.no}</td><td class="l">${esc(r.keyword)}</td><td class="l"><span class="st" data-s="${tone(r.action)}">${esc(r.verdict)}</span> <span class="muted" style="font-size:11px">${esc(ACTION_LABEL[r.action] || '')}</span></td><td class="l muted wrap">${esc(r.reason)}</td><td class="l wrap" style="font-size:12px">${matchText(r)}</td><td class="l">${r.action === 'decide' ? `<label><input type="radio" name="fd${r.no}" data-dk="${esc(r.k1)}" value="go" ${S.decisions.get(r.k1) === 'go' ? 'checked' : ''}> 진행</label> <label><input type="radio" name="fd${r.no}" data-dk="${esc(r.k1)}" value="skip" ${S.decisions.get(r.k1) === 'skip' ? 'checked' : ''}> 제외</label>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="l muted" style="padding:16px">해당하는 키워드가 없어요</td></tr>'}</tbody></table>${list.length > 2000 ? `<div class="muted">앞의 2,000줄만 보여요 (엑셀에는 전부 들어가요)</div>` : ''}`;
    v.querySelectorAll('[data-dk]').forEach((x) => (x.onchange = () => { S.decisions.set(x.dataset.dk, x.value); drawResult(); }));
    $('#fdExport').disabled = !ex.ok || !ex.rows.length;
    $('#fdSave').disabled = R.provisional || ex.pending > 0;
    $('#fdSep').disabled = !R.rows.some((r) => r.action === 'separate');
    $('#fdExportMsg').textContent = R.provisional ? '임시 결과라 막혀 있어요' : ex.pending ? '선택 필요 줄을 먼저 정해 주세요' : `등록 가능 ${fmtN(ex.rows.length)}개`;
  }
  const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); };
  const stamp = () => { const t = new Date(); return `${t.getMonth() + 1}${String(t.getDate()).padStart(2, '0')}_${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}`; };
  const groupName = () => (S.state?.ledger?.groups || []).find((g) => g.id === S.result?.target.groupId)?.name || '그룹';
  const txt = (list) => new Blob(['\ufeff' + list.join('\r\n')], { type: 'text/plain;charset=utf-8' });
  $('#fdExport').onclick = () => { const ex = exportable(S.result, S.decisions); if (!ex.ok) return; download(txt(ex.rows.map((r) => r.keyword)), `등록가능_${groupName()}_${stamp()}.txt`); };
  $('#fdSep').onclick = () => download(txt(S.result.rows.filter((r) => r.action === 'separate').map((r) => r.keyword)), `재활성화후보_${groupName()}_${stamp()}.txt`);
  $('#fdExportX').onclick = () => {
    const R = S.result, rows = [['#', '후보 키워드', '판정', '처리', '이유', '결정', '겹친 운영 키워드', '캠페인', '광고그룹', '기기', '상태']];
    for (const r of R.rows) {
      const m = r.matches[0];
      rows.push([r.no, r.keyword, r.verdict, ACTION_LABEL[r.action] || '', r.reason, r.action === 'decide' ? ({ go: '진행', skip: '제외' }[S.decisions.get(r.k1)] || '미정') : '', m?.keyword || '', m?.campaign || '', m?.group || '', m?.scope ? SCOPE_LABEL[m.scope] : '', m ? { on: 'ON', off: 'OFF', gone: '삭제됨', unknown: '모름' }[m.on] : '']);
    }
    download(window.XlsxLite.writeXlsx([{ name: R.provisional ? '최종 중복(임시)' : '최종 중복', rows, widths: [6, 30, 16, 12, 48, 8, 30, 20, 24, 10, 8] }]), `최종중복_${groupName()}_${stamp()}${R.provisional ? '_임시' : ''}.xlsx`);
  };
  $('#fdSave').onclick = async () => {
    const R = S.result; if (!R || R.provisional) return;
    const body = { snapshotAt: R.snapshotAt, target: { ...R.target, groupName: groupName() }, counts: R.counts, rows: R.rows.map((r) => ({ keyword: r.keyword, verdict: r.verdict, action: r.action, reason: r.reason, decision: S.decisions.get(r.k1) || '', match: r.matches[0] ? `${r.matches[0].group} · ${r.matches[0].keyword}` : '' })) };
    try {
      const j = await readJson(await fetch('/api/ledger/checks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      if (j.error) throw new Error(j.error);
      window.toast?.('최종 중복 결과를 저장했어요 (운영 원장 › 최근 최종 중복)', 'ok');
    } catch (e) { window.toast?.('결과를 저장하지 못했어요: ' + e.message, 'err'); }
  };
  $('#fdRun').onclick = () => run();
  $('#fdInput').oninput = () => { drawCount(); };
  $('#fdGroup').onchange = $('#fdScope').onchange = () => { drawGroupNote(); if (S.result) run(); };
  $('#fdFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const sheets = await window.XlsxLite.readFile(f);
      const rows = sheets[0]?.rows || [];
      const head = (rows[0] || []).findIndex((h) => window.NaverExport.isListHeader(h));
      const col = head >= 0 ? head : 0;
      const list = rows.map((r) => (r || [])[col]).filter((x) => x != null && String(x).trim());
      $('#fdInput').value = [$('#fdInput').value.trim(), ...list.map(String)].filter(Boolean).join('\n');
      drawCount();
    } catch (err) { window.toast?.(`${f.name}: ${err.message}`, 'err'); }
  };
  window.__FDUP = {
    show() { v.classList.remove('hidden'); for (const id of ['main', 'banners', 'tabs']) $(id)?.classList.add('hidden'); history.replaceState(null, '', location.pathname + location.search + '#fdup'); void load(); },
    hide() { v.classList.add('hidden'); if (location.hash === '#fdup') history.replaceState(null, '', location.pathname + location.search); },
    reload: load,
  };
  window.addEventListener('ledger-changed', () => { if (!v.classList.contains('hidden')) void load(); });
  window.__RESET_fdup = () => { $('#fdInput').value = ''; S.result = null; S.decisions = new Map(); drawCount(); drawResult(); $('#fdMsg').textContent = ''; return '초기화했어요'; };
})();
