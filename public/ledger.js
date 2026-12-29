// 7 운영 원장 화면 (2026-12-11 재설계 Phase 1)
// 네이버 검색광고 계정의 파워링크 캠페인·광고그룹·키워드를 조회만 해서 쌓은 원장을 보여 줘요.
// - 스냅샷 받기: API 전체 조회(진행 상황·경과 시간·중지) 또는 광고다운로드 파일 가져오기
// - 광고그룹 기기 범위: 원장에서 관리해요 (앱에만 저장, 계정에는 쓰지 않음)
// - 기존 키워드 목록은 참고용으로 읽기만 해요
(function () {
  'use strict';
  const STALE_HOURS = 24;
  const SCOPE_LABEL = { pc: 'PC', mo: '모바일', all: 'PC+모바일' };
  const scopeOf = (v) => (v === 'pc' || v === 'mo' || v === 'all' ? v : null);
  const devicesToScope = (d) => (d && typeof d.pc === 'boolean' && typeof d.mobile === 'boolean' ? (d.pc && d.mobile ? 'all' : d.pc ? 'pc' : d.mobile ? 'mo' : null) : null);
  const groupScope = (g) => scopeOf(g?.scope) || devicesToScope(g?.devices);
  const ageHours = (at, now = Date.now()) => { const t = Date.parse(at); return Number.isFinite(t) ? Math.max(0, (now - t) / 3600000) : Infinity; };
  const OLD_SERVER = '운영 원장은 서버를 다시 시작한 뒤 쓸 수 있어요. 위쪽 띠의 [서버 다시 시작]을 누르거나 start.bat을 다시 실행해 주세요.';
  async function readJson(r) {
    const text = await r.text();
    try { return JSON.parse(text); } catch { throw Object.assign(new Error(r.status === 404 ? OLD_SERVER : `서버 응답을 읽지 못했어요 (${r.status}).`), { status: r.status }); }
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { groupScope, ageHours, readJson, OLD_SERVER }; return; }
  const $ = (id) => document.getElementById(String(id).replace(/^#/, ''));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmtN = (n) => Number(n || 0).toLocaleString('ko-KR');
  const pad = (n) => String(n).padStart(2, '0');
  const fmtAt = (at) => { const t = new Date(at); return isNaN(t) ? '-' : `${t.getMonth() + 1}.${t.getDate()} ${pad(t.getHours())}:${pad(t.getMinutes())}`; };
  const fmtDay = (at) => { const t = new Date(at); return isNaN(t) ? '' : `${t.getFullYear()}.${t.getMonth() + 1}.${t.getDate()}`; };
  const ageText = (h) => (!Number.isFinite(h) ? '받은 적 없음' : h < 1 ? `${Math.max(1, Math.round(h * 60))}분 전` : h < 48 ? `${Math.round(h)}시간 전` : `${Math.round(h / 24)}일 전`);
  const elapsed = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${pad(s % 60)}초`; };
  const PAGE = 300;
  const S = { st: null, q: '', status: '', gid: '', shown: PAGE, onlyUnset: false, refs: [], poll: 0, pollJob: '' };

  const v = document.createElement('main');
  v.id = 'ledgerView'; v.className = 'ai-main sec hidden'; v.setAttribute('aria-labelledby', 'lgHeading');
  v.innerHTML = `<header><h2 id="lgHeading">운영 원장 <span class="muted" style="font-size:13px;font-weight:500">7단계 · 계정 스냅샷</span></h2>
    <p>네이버 검색광고 계정의 파워링크 캠페인·광고그룹·키워드를 <b>조회만</b> 해서 쌓아요. 계정에는 아무것도 쓰지 않아요.</p></header>
    <div class="card st-card" aria-labelledby="lgSnapTitle">
      <div class="st-tools"><b id="lgSnapTitle">스냅샷</b><span id="lgSnap" class="muted">읽는 중...</span></div>
      <div class="st-tools">
        <button type="button" class="btn pri" id="lgFetch">API로 스냅샷 받기</button>
        <button type="button" class="btn hidden" id="lgStop">중지</button>
        <label class="fd-box" data-file-drop>광고다운로드 파일 가져오기 <input id="lgFile" type="file" accept=".xlsx,.xlsm,.csv,.tsv"></label>
        <button type="button" class="btn sm" id="lgReload">다시 읽기</button>
      </div>
      <div id="lgJob" class="muted" role="status" aria-live="polite"></div>
      <div id="lgMsg" role="status"></div>
      <details style="margin-top:6px"><summary class="muted">받는 방식 안내</summary>
        <ul class="muted" style="font-size:12px;margin:6px 0 0 18px;padding:0">
          <li>API: 파워링크 캠페인 → 광고그룹 → 키워드 순서로 1,000개씩 읽어요(조회만). 하나라도 실패하거나 중간에 계정이 바뀌면 저장하지 않고 이전 스냅샷을 그대로 둬요.</li>
          <li>파일: 네이버 광고다운로드 원본(광고그룹ID·키워드ID·키워드 열)을 넣으면 <b>그 파일에 있는 광고그룹만</b> 갱신해요. 파일에 없는 그룹을 삭제로 보지 않아요. 한 행이라도 이상하면 전체를 가져오지 않아요.</li>
          <li>ON/OFF 값이 없으면 상태는 '모름'으로 표시해요.</li>
          <li>스냅샷은 최근 20개(30일)만 보관해요. 이 PC의 data\\ledger 폴더에만 저장되고 GitHub 백업에는 올라가지 않아요.</li>
        </ul></details>
    </div>
    <div class="card st-card" id="lgSummary"></div>
    <section class="card st-card" aria-labelledby="lgGroupTitle">
      <div class="st-tools"><b id="lgGroupTitle">광고그룹 기기 범위</b><label><input type="checkbox" id="lgUnset"> 기기 미지정만</label><span class="muted" id="lgGroupInfo"></span></div>
      <p class="muted" style="font-size:12px;margin:2px 0 6px">광고그룹의 기기 범위를 원장과 내보내기에 표시해요. API 타게팅 값이 있으면 그 값을 쓰고, 여기서 직접 정하면 직접 정한 값이 먼저예요.</p>
      <div class="tbl-wrap" id="lgGroups" style="max-height:420px"></div>
    </section>
    <section class="card st-card" aria-labelledby="lgKwTitle">
      <div class="st-tools"><b id="lgKwTitle">키워드</b>
        <input type="search" class="inp" id="lgQ" placeholder="키워드 검색 (띄어쓰기 무시)" aria-label="키워드 검색">
        <label>상태 <select class="hsel" id="lgStatus"><option value="">전체(삭제됨 제외)</option><option value="on">ON</option><option value="off">OFF</option><option value="unknown">모름</option><option value="gone">삭제됨(스냅샷 기준)</option></select></label>
        <label>광고그룹 <select class="hsel" id="lgGroup"><option value="">전체</option></select></label>
        <span class="muted" id="lgKwInfo"></span>
      </div>
      <div class="tbl-wrap" id="lgKw" style="max-height:640px"></div>
      <div class="st-tools"><button type="button" class="btn sm hidden" id="lgMore">더 보기</button><button type="button" class="btn sm" id="lgXlsx">보이는 조건으로 엑셀 받기</button><button type="button" class="btn sm" id="lgTsv">TSV 복사</button><span class="muted" id="lgExportMsg"></span></div>
    </section>
    <section class="card st-card" aria-labelledby="lgRefTitle">
      <div class="st-tools"><b id="lgRefTitle">참고 목록 (읽기 전용)</b><span class="muted">기존 키워드 목록이에요. 원장과 별개라 여기서는 바꾸지 않아요.</span></div>
      <div id="lgRefs" class="muted"></div>
    </section>
    <section class="card st-card" aria-labelledby="lgHistTitle">
      <div class="st-tools"><b id="lgHistTitle">최근 기록</b></div>
      <div id="lgHist"></div>
    </section>`;
  $('main').after(v);

  const groupsById = () => new Map((S.st?.ledger?.groups || []).map((g) => [g.id, g]));
  const devicesText = (d) => (!d ? '-' : d.pc && d.mobile ? 'PC+모바일' : d.pc ? 'PC' : d.mobile ? '모바일' : '없음');
  const stateOf = (k) => (k.goneAt ? 'gone' : k.on === true ? 'on' : k.on === false ? 'off' : 'unknown');
  const STATE_CHIP = { on: '<span class="st" data-s="신규">ON</span>', off: '<span class="st" data-s="유사">OFF</span>', unknown: '<span class="st muted">모름</span>', gone: '<span class="st" data-s="중복">삭제됨</span>' };
  const STATE_TEXT = { on: 'ON', off: 'OFF', unknown: '모름', gone: '삭제됨(스냅샷 기준)' };

  async function load() {
    try {
      const [st, src] = await Promise.all([
        fetch('/api/ledger', { cache: 'no-store' }).then(async (r) => { const j = await readJson(r); if (!r.ok || j.error) throw new Error(j.error || '운영 원장을 읽지 못했어요.'); return j; }),
        window.SourceCatalog?.read().catch(() => ({ sources: [] })),
      ]);
      S.st = st;
      S.refs = (src?.sources || []).map((s) => { const c = window.NaverExport.cleanKeywords(s.keywords || []); return { name: s.name, count: c.keywords.length, dropped: c.dropped.length }; });
      draw();
      if (st.job?.running) watch(st.job.id);
    } catch (e) { $('lgSnap').innerHTML = `<span style="color:#b91c1c">${esc(e.message)}</span>`; }
  }
  function draw() { drawSnap(); drawSummary(); drawGroups(); drawGroupSelect(); drawKw(); drawRefs(); drawHist(); }

  function drawSnap() {
    const st = S.st, snap = st.ledger.snapshot, h = ageHours(snap?.fetchedAt), stale = h > STALE_HOURS;
    $('lgSnap').innerHTML = snap
      ? `${esc(fmtAt(snap.fetchedAt))} (${esc(ageText(h))}) · ${snap.source === 'api' ? 'API 전체 조회' : `파일 '${esc(snap.fileName || '')}' (파일에 있는 그룹만)`} ${stale ? `<span class="st" data-s="중복">${STALE_HOURS}시간 넘음</span>` : '<span class="st" data-s="신규">최신</span>'}${snap.otherCampaignCount ? ` · 파워링크가 아닌 캠페인 ${fmtN(snap.otherCampaignCount)}개는 건너뜀` : ''}`
      : '아직 받은 스냅샷이 없어요. API로 받거나 광고다운로드 파일을 가져와 주세요.';
    const running = !!st.job?.running;
    $('lgFetch').disabled = running || !st.account.apiConfigured;
    $('lgFetch').title = st.account.apiConfigured ? '파워링크 캠페인·광고그룹·키워드를 조회해 새 스냅샷을 만들어요' : '설정에서 네이버 검색광고 API를 연결하면 쓸 수 있어요. 지금은 파일 가져오기를 써 주세요.';
    $('lgStop').classList.toggle('hidden', !running);
    $('lgFile').disabled = running;
  }
  function drawSummary() {
    const c = S.st.ledger.counts, groups = S.st.ledger.groups.filter((g) => !g.goneAt);
    const unset = groups.filter((g) => !groupScope(g)).length;
    $('lgSummary').innerHTML = `<div class="st-tools" style="gap:6px 18px"><span>캠페인 <b>${fmtN(c.campaigns)}</b></span><span>광고그룹 <b>${fmtN(c.groups)}</b></span><span>키워드 <b>${fmtN(c.keywords)}</b> <span class="muted">(ON ${fmtN(c.on)} · OFF ${fmtN(c.off)} · 모름 ${fmtN(c.unknown)})</span></span><span class="muted">삭제됨(스냅샷 기준) ${fmtN(c.gone)}</span>${unset ? `<span class="st" data-s="유사">기기 미지정 그룹 ${fmtN(unset)}</span>` : ''}</div><p class="muted" style="font-size:12px;margin:4px 0 0">네이버 광고관리 화면의 캠페인·광고그룹·키워드 수와 같은지 한 번 확인해 주세요. 다르면 스냅샷을 다시 받아 주세요.</p>`;
  }
  function drawGroups() {
    const list = S.st.ledger.groups.filter((g) => !g.goneAt && (!S.onlyUnset || !groupScope(g)))
      .sort((a, b) => String(a.campaignName).localeCompare(String(b.campaignName), 'ko') || String(a.name).localeCompare(String(b.name), 'ko'));
    $('lgGroupInfo').textContent = `${fmtN(list.length)}개`;
    const opt = (g) => ['', 'pc', 'mo', 'all'].map((s) => `<option value="${s}" ${(g.scope || '') === s ? 'selected' : ''}>${s ? SCOPE_LABEL[s] : g.devices ? `API 값 따르기 (${devicesText(g.devices)})` : '미지정'}</option>`).join('');
    $('lgGroups').innerHTML = list.length ? `<table class="rel" style="min-width:760px"><thead><tr><th class="l">캠페인</th><th class="l">광고그룹</th><th>키워드 (ON/전체)</th><th>API 타게팅</th><th class="l" style="width:220px">기기 범위</th><th>적용 기기</th></tr></thead><tbody>${list.map((g) => `<tr><td class="l">${esc(g.campaignName || '-')}</td><td class="l">${esc(g.name)}${g.on === false ? ' <span class="st" data-s="유사">그룹 OFF</span>' : ''}</td><td>${fmtN(g.onCount)}/${fmtN(g.keywordCount)}</td><td>${esc(devicesText(g.devices))}</td><td class="l"><select class="hsel" data-scope="${esc(g.id)}" aria-label="${esc(g.name)} 기기 범위">${opt(g)}</select></td><td>${groupScope(g) ? esc(SCOPE_LABEL[groupScope(g)]) : '<span class="muted">모름</span>'}</td></tr>`).join('')}</tbody></table>`
      : `<p class="muted" style="padding:8px">${S.onlyUnset ? '기기 미지정 그룹이 없어요.' : '광고그룹이 없어요.'}</p>`;
    v.querySelectorAll('[data-scope]').forEach((sel) => (sel.onchange = () => setScope(sel.dataset.scope, sel.value, sel)));
  }
  async function setScope(gid, scope, sel) {
    sel.disabled = true;
    try {
      const r = await fetch('/api/ledger/scope', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gid, scope, version: S.st.ledger.version }) });
      const j = await readJson(r);
      if (!r.ok || j.error) throw Object.assign(new Error(j.error || '저장하지 못했어요.'), { status: r.status });
      S.st.ledger.version = j.version;
      const g = S.st.ledger.groups.find((x) => x.id === gid); if (g) g.scope = scope || null;
      window.toast?.(`기기 범위를 ${scope ? SCOPE_LABEL[scope] : '미지정'}(으)로 정했어요`, 'ok');
      window.dispatchEvent(new Event('ledger-changed'));
      drawSummary(); drawGroups(); drawKw();
    } catch (e) {
      window.toast?.(e.message, 'err');
      if (e.status === 409) await load(); else drawGroups();
    }
  }
  function drawGroupSelect() {
    const sel = $('lgGroup'), keep = S.gid;
    const list = S.st.ledger.groups.filter((g) => !g.goneAt).sort((a, b) => String(a.campaignName).localeCompare(String(b.campaignName), 'ko') || String(a.name).localeCompare(String(b.name), 'ko'));
    sel.innerHTML = '<option value="">전체</option>' + list.map((g) => `<option value="${esc(g.id)}">${esc(g.campaignName ? g.campaignName + ' › ' : '')}${esc(g.name)}</option>`).join('');
    sel.value = list.some((g) => g.id === keep) ? keep : '';
    S.gid = sel.value;
  }
  function filtered() {
    const q = window.KwKey.k1(S.q);
    return S.st.ledger.keywords.filter((k) => {
      const s = stateOf(k);
      if (S.status ? s !== S.status : s === 'gone') return false;
      if (S.gid && k.gid !== S.gid) return false;
      return !q || (k.k1 || window.KwKey.k1(k.kw)).includes(q);
    }).sort((a, b) => String(a.kw).localeCompare(String(b.kw), 'ko'));
  }
  const bidText = (k, g) => (k.bidMode === 'group' ? `그룹 입찰가${g?.bid ? ` ${fmtN(g.bid)}원` : ''}` : k.bid ? `${fmtN(k.bid)}원` : '-');
  function drawKw() {
    const list = filtered(), G = groupsById();
    $('lgKwInfo').textContent = `${fmtN(list.length)}개`;
    const rows = list.slice(0, S.shown);
    const safe = (u) => (window.Dom ? window.Dom.safeHref(u) : /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');
    const url = (k) => { const pc = safe(k.pcUrl), mo = safe(k.mobileUrl); return [pc ? `<a class="ext" href="${esc(pc)}" target="_blank" rel="noopener noreferrer">PC</a>` : '', mo ? `<a class="ext" href="${esc(mo)}" target="_blank" rel="noopener noreferrer">MO</a>` : ''].filter(Boolean).join(' ') || '<span class="muted">-</span>'; };
    $('lgKw').innerHTML = `<table class="rel" style="min-width:900px"><thead><tr><th class="l">키워드</th><th class="l">캠페인 › 광고그룹</th><th>기기</th><th>상태</th><th>입찰가</th><th>최종 URL</th><th>처음 본 날</th><th>마지막 본 날</th></tr></thead><tbody>${rows.map((k) => { const g = G.get(k.gid), s = stateOf(k), sc = groupScope(g); return `<tr><td class="l">${esc(k.kw)}</td><td class="l">${esc(g?.campaignName ? g.campaignName + ' › ' : '')}${esc(g?.name || k.gid)}</td><td>${sc ? esc(SCOPE_LABEL[sc]) : '<span class="muted">미지정</span>'}</td><td>${STATE_CHIP[s]}${s === 'gone' ? `<div class="muted" style="font-size:11px">${esc(fmtDay(k.goneAt))}</div>` : ''}</td><td>${esc(bidText(k, g))}</td><td>${url(k)}</td><td>${esc(fmtDay(k.firstSeenAt))}</td><td>${esc(fmtDay(k.lastSeenAt))}</td></tr>`; }).join('') || `<tr><td colspan="8" class="l muted" style="padding:16px">${S.st.ledger.snapshot ? '조건에 맞는 키워드가 없어요.' : '스냅샷을 받으면 키워드가 여기 보여요.'}</td></tr>`}</tbody></table>`;
    $('lgMore').classList.toggle('hidden', list.length <= S.shown);
    $('lgMore').textContent = `더 보기 (${fmtN(Math.min(PAGE, list.length - S.shown))}개 더 · 지금 ${fmtN(Math.min(S.shown, list.length))}/${fmtN(list.length)})`;
    $('lgXlsx').disabled = $('lgTsv').disabled = !list.length;
  }
  function exportRows() {
    const G = groupsById();
    return filtered().map((k) => { const g = G.get(k.gid), sc = groupScope(g); return [g?.campaignName || '', g?.name || '', k.gid, k.kw, k.id, STATE_TEXT[stateOf(k)], k.bidMode === 'group' ? '그룹 입찰가' : k.bidMode === 'keyword' ? '키워드 입찰가' : '', k.bidMode === 'group' ? g?.bid ?? '' : k.bid ?? '', sc ? SCOPE_LABEL[sc] : '', k.pcUrl || '', k.mobileUrl || '', fmtAt(k.firstSeenAt), fmtAt(k.lastSeenAt), k.goneAt ? fmtAt(k.goneAt) : '']; });
  }
  const HEAD = ['캠페인', '광고그룹', '광고그룹ID', '키워드', '키워드ID', '상태', '입찰가 방식', '입찰가', '기기 범위', 'PC 최종 URL', '모바일 최종 URL', '처음 본 시각', '마지막 본 시각', '삭제됨(스냅샷 기준)'];
  const stamp = () => { const t = new Date(); return `${t.getMonth() + 1}${pad(t.getDate())}_${pad(t.getHours())}${pad(t.getMinutes())}`; };
  $('lgXlsx').onclick = () => {
    const rows = exportRows(); if (!rows.length) return;
    const snap = S.st.ledger.snapshot;
    const blob = window.XlsxLite.writeXlsx([{ name: '운영 원장', rows: [HEAD, ...rows], widths: [20, 24, 22, 28, 24, 10, 12, 10, 10, 36, 36, 12, 12, 14] }, { name: '기준', rows: [['스냅샷 시각', snap ? fmtAt(snap.fetchedAt) : ''], ['방식', snap ? (snap.source === 'api' ? 'API 전체 조회' : `파일 ${snap.fileName || ''}`) : ''], ['조건', [S.q && `검색 '${S.q}'`, S.status ? STATE_TEXT[S.status] : '삭제됨 제외', S.gid && `그룹 ${groupsById().get(S.gid)?.name || S.gid}`].filter(Boolean).join(' · ')], ['행 수', rows.length]], widths: [14, 60] }]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `운영원장_${stamp()}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    $('lgExportMsg').textContent = `${fmtN(rows.length)}행을 받았어요`;
  };
  $('lgTsv').onclick = async () => {
    const rows = exportRows(); if (!rows.length) return;
    // 스프레드시트에 붙여넣을 때 =,+,@로 시작하는 값이 수식으로 바뀌지 않게 앞에 ' 를 붙여요
    const cell = (x) => { const s = String(x ?? '').replace(/[\t\r\n]+/g, ' '); return /^[=+@]/.test(s) ? "'" + s : s; };
    try { await navigator.clipboard.writeText([HEAD, ...rows].map((r) => r.map(cell).join('\t')).join('\n')); $('lgExportMsg').textContent = `${fmtN(rows.length)}행을 복사했어요 (머리글 포함)`; }
    catch { window.toast?.('클립보드에 복사하지 못했어요. 엑셀 받기를 써 주세요.', 'err'); }
  };
  function drawRefs() {
    $('lgRefs').innerHTML = S.refs.length ? S.refs.map((r) => `<span style="display:inline-block;margin:2px 14px 2px 0">${esc(r.name)} <b>${fmtN(r.count)}</b>개${r.dropped ? ` <span style="font-size:11px">(머리글·요약 ${r.dropped}줄 제외)</span>` : ''}</span>`).join('') : '저장된 기존 키워드 목록이 없어요.';
  }
  const snapTime = (f) => { const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(f); return m ? fmtAt(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : f; };
  function drawHist() {
    const snaps = S.st.snapshots || [];
    $('lgHist').innerHTML = `<div class="st-form" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))"><div><div class="muted" style="font-size:12px">스냅샷 (최근 ${fmtN(snaps.length)}개)</div>${snaps.map((f) => `<div style="font-size:13px">${esc(snapTime(f))}${S.st.ledger.snapshot && f.startsWith(S.st.ledger.snapshot.id) ? ' <span class="st" data-s="신규">지금 기준</span>' : ''}</div>`).join('') || '<div class="muted">없음</div>'}</div></div>`;
  }

  // ------------------------------------------------ API 스냅샷: 시작 · 진행 상황 · 중지
  function showJob(job) {
    if (!job) { $('lgJob').textContent = ''; return; }
    const count = job.phase === '키워드' ? `광고그룹 ${fmtN(job.done)}/${fmtN(job.total)} · 키워드 ${fmtN(job.keywords)}개` : job.phase === '광고그룹' ? `캠페인 ${fmtN(job.done)}/${fmtN(job.total)} · 광고그룹 ${fmtN(job.groups)}개` : job.phase;
    $('lgJob').innerHTML = job.running
      ? `<span class="spin" style="display:inline-block;width:12px;height:12px;border-width:2px;vertical-align:-2px"></span> 받는 중 · ${esc(job.phase)} · ${esc(count)} · 경과 ${esc(elapsed(job.elapsedMs))} <span class="muted">(다른 메뉴로 가도 서버에서 계속 받아요)</span>`
      : job.error ? `<span style="color:#b91c1c">${esc(job.error)}</span>` : job.result ? `완료 · 광고그룹 ${fmtN(job.result.groups)} · 키워드 ${fmtN(job.result.keywords)} · ${esc(elapsed(job.elapsedMs))}` : '';
  }
  function watch(id) {
    if (S.poll && S.pollJob === id) return;
    clearTimeout(S.poll); S.pollJob = id;
    const tick = async () => {
      if (v.classList.contains('hidden')) { S.poll = 0; S.pollJob = ''; return; } // 화면을 떠나면 확인만 멈춰요(조회는 서버에서 계속)
      try {
        const { job } = await readJson(await fetch('/api/ledger/job', { cache: 'no-store' }));
        if (!job || job.id !== id) { S.poll = 0; S.pollJob = ''; return; }
        showJob(job);
        if (job.running) { S.poll = setTimeout(tick, 1000); return; }
        S.poll = 0; S.pollJob = '';
        if (job.error) window.toast?.(job.error, 'err');
        else { window.toast?.(`스냅샷을 받았어요 · 키워드 ${fmtN(job.result?.keywords)}개`, 'ok'); window.dispatchEvent(new Event('ledger-changed')); }
        await load(); showJob(job);
      } catch { S.poll = setTimeout(tick, 2000); }
    };
    S.poll = setTimeout(tick, 400);
  }
  $('lgFetch').onclick = async () => {
    $('lgMsg').textContent = '';
    try {
      const r = await fetch('/api/ledger/fetch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const j = await readJson(r);
      if (!r.ok || j.error) throw new Error(j.error || '시작하지 못했어요.');
      S.st.job = j.job; drawSnap(); showJob(j.job); watch(j.job.id);
    } catch (e) { window.toast?.(e.message, 'err'); }
  };
  $('lgStop').onclick = async () => {
    try { const { job } = await readJson(await fetch('/api/ledger/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })); showJob(job); } catch {}
  };
  $('lgReload').onclick = () => load();

  // ------------------------------------------------ 파일 가져오기 (네이버 광고다운로드 원본)
  const onoffHeader = (h) => String(h ?? '').replace(/^\ufeff/, '').replace(/[\s_\-/]/g, '').toLowerCase() === 'onoff';
  function readOnOff(rows, report) {
    // 머리글 줄에서 'ON/OFF' 열을 찾아 그 값이 정확히 ON 또는 OFF일 때만 씀. 다른 값은 '모름'
    const BM = window.BidMatch, at = rows.slice(0, 50).findIndex(BM.isFileRawHeader);
    const cols = at < 0 ? [] : (rows[at] || []).flatMap((h, i) => (onoffHeader(h) ? [i] : []));
    return report.rows.map((r) => {
      const raw = cols.length === 1 ? String(rows[r.line - 1]?.[cols[0]] ?? '').trim().toUpperCase() : '';
      return { ...r, on: raw === 'ON' ? true : raw === 'OFF' ? false : null };
    });
  }
  $('lgFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    $('lgMsg').innerHTML = `<span class="muted">${esc(f.name)} 읽는 중...</span>`;
    try {
      const BM = window.BidMatch;
      if (!BM?.inspectRaw) throw new Error('파일 읽기 도구를 불러오지 못했어요. 새로고침 후 다시 시도해 주세요.');
      const sheets = await window.XlsxLite.readFile(f, { raw: true, trackFormulas: true, csvHeader: BM.isFileRawHeader });
      const rows = [], errors = [];
      let skipped = 0;
      for (const s of sheets) {
        if (s.hidden) continue;
        try {
          const report = BM.inspectRaw(s.rows, { formulas: s.formulas });
          if (report.needsGroup) throw new Error('광고그룹ID 열이 없어요. 광고그룹ID가 들어 있는 광고다운로드 원본을 넣어 주세요.');
          rows.push(...readOnOff(s.rows, report)); skipped += report.skippedSummary || 0;
        } catch (err) { errors.push(`${s.name}: ${err.message}`); }
      }
      if (!rows.length) throw new Error(errors.join('\n') || '읽을 수 있는 시트가 없어요.');
      const known = rows.filter((r) => r.on !== null).length;
      const body = { fileName: f.name, rows: rows.map((r) => ({ line: r.line, gid: r.gid, id: r.id, kw: r.kw, campaign: r.campaign, group: r.group, bid: r.bid, bidMode: r.bidMode, on: r.on, pcUrl: r.pcUrl || '', mobileUrl: r.mobileUrl || '' })) };
      const send = () => fetch('/api/ledger/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      let res = await send(), j = await readJson(res);
      if (res.status === 409 && j.code === 'foreign') {
        // 다른 계정 파일로 보여요: 사용자가 확인해야만 가져와요
        if (!(await window.uiConfirm?.(`${j.error}\n\n같은 계정이 맞으면(새로 만든 광고그룹 등) 그래도 가져올까요?`))) { $('lgMsg').innerHTML = `<span class="muted">${esc(f.name)}: 가져오지 않았어요.</span>`; return; }
        body.force = true; res = await send(); j = await readJson(res);
      }
      if (!res.ok || j.error) throw new Error(j.error || '가져오지 못했어요.');
      const groups = new Set(rows.map((r) => r.gid)).size;
      $('lgMsg').innerHTML = `<span style="color:var(--ok-fg)">${esc(f.name)}: 광고그룹 ${fmtN(groups)}개 · 키워드 ${fmtN(rows.length)}개를 가져왔어요.</span> <span class="muted">${skipped ? `요약 줄 ${fmtN(skipped)}개 제외 · ` : ''}ON/OFF ${known ? `${fmtN(known)}개 확인` : '열이 없어 모름으로 둠'}${errors.length ? ` · 건너뛴 시트 ${errors.length}개` : ''}</span>`;
      window.dispatchEvent(new Event('ledger-changed'));
      await load();
    } catch (err) { $('lgMsg').innerHTML = `<span style="color:#b91c1c;white-space:pre-line">${esc(f.name)}: ${esc(err.message)}</span>`; }
  };

  // ------------------------------------------------ 필터
  $('lgQ').oninput = () => { S.q = $('lgQ').value; S.shown = PAGE; drawKw(); };
  $('lgStatus').onchange = () => { S.status = $('lgStatus').value; S.shown = PAGE; drawKw(); };
  $('lgGroup').onchange = () => { S.gid = $('lgGroup').value; S.shown = PAGE; drawKw(); };
  $('lgUnset').onchange = () => { S.onlyUnset = $('lgUnset').checked; drawGroups(); };
  $('lgMore').onclick = () => { S.shown += PAGE; drawKw(); };

  window.__LEDGER = {
    show() { v.classList.remove('hidden'); for (const id of ['main', 'banners', 'tabs']) $(id)?.classList.add('hidden'); history.replaceState(null, '', location.pathname + location.search + '#ledger'); void load(); },
    hide() { v.classList.add('hidden'); clearTimeout(S.poll); S.poll = 0; S.pollJob = ''; if (location.hash === '#ledger') history.replaceState(null, '', location.pathname + location.search); },
    reload: load,
  };
  window.__RESET_ledger = () => { S.q = ''; S.status = ''; S.gid = ''; S.onlyUnset = false; S.shown = PAGE; $('lgQ').value = ''; $('lgStatus').value = ''; $('lgGroup').value = ''; $('lgUnset').checked = false; $('lgMsg').textContent = ''; if (S.st) { drawGroups(); drawKw(); } return '필터를 초기화했어요 (원장 데이터는 그대로예요)'; };
})();
