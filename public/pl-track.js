// 파워링크 순위 추적 화면 (파워링크 분석기 왼쪽 '순위 추적')
// - 확인은 서버(powerlink-track.mjs)가 계속 함. 화면이 보일 때만 5초마다 선택한 추적 상태를 읽음 → 탭을 닫아도 추적은 계속
// - 알림: 어느 메뉴에 있든 15초마다 새 알림을 확인해서 화면 알림 + 윈도 알림 (추적마다 켜고 끄기)
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const e2 = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const n0 = (v) => (v == null || v === '' ? '' : Math.round(+v).toLocaleString('ko-KR'));
  const DEVN = { pc: 'PC', mo: '모바일' }, MAXN = { pc: 10, mo: 5 };
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (t, sec) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}${sec ? ':' + pad(d.getSeconds()) : ''}`; };
  const dayClock = (t) => { const d = new Date(t); return new Date().toDateString() === d.toDateString() ? clock(t) : `${d.getMonth() + 1}/${d.getDate()} ${clock(t)}`; };
  const dur = ms => {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s}초`;
    if (s < 3600) return `${Math.floor(s / 60)}분${s % 60 ? ' ' + (s % 60) + '초' : ''}`;
    const m = Math.round(s / 60);
    return `${Math.floor(m / 60)}시간${m % 60 ? ' ' + (m % 60) + '분' : ''}`;
  };
  const fmtMin = (m) => (m < 60 ? `${m}분` : m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`);
  const rankText = (r, dev) => (r == null ? '미노출' : r > MAXN[dev] ? `더보기 ${r}위` : `${r}위`);
  const gapS = () => (S.guard?.gapMs || 1350) / 1000;
  const INTERVALS = [1, 3, 5, 10, 15, 30, 60];
  const deviceEnabled = (it, dev) => !it?.creativeExcluded?.[dev] && (typeof it?.deviceOn?.[dev] === 'boolean' ? it.deviceOn[dev] : it?.on !== false);
  const asMinutes = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
  function roundEstimate(pairs, interval, sched) {
    const ms = Math.round(pairs * gapS() * 1000);
    const span = sched?.mode === 'hours' ? asMinutes(sched.to) - asMinutes(sched.from) : 1440;
    const length = sched?.mode === 'for' ? sched.minutes : span < 0 ? span + 1440 : span;
    const volume = Math.ceil(length / Math.max(interval, ms / 60000)) * pairs;
    const warnings = [];
    if (ms > interval * 60000) warnings.push(`한 바퀴가 설정한 ${interval}분보다 오래 걸릴 수 있어요. 같은 키워드를 다시 확인하기까지 더 기다릴 수 있어요.`);
    else if (ms >= 10 * 60000) warnings.push(`확인 대상이 많아 첫 바퀴에 약 ${dur(ms)} 걸려요.`);
    if (volume > 15000) warnings.push('예상 검색량이 많아 네이버 검색 제한으로 확인이 늦어질 수 있어요.');
    return { ms, volume, warnings };
  }
  const warningHTML = (warnings) => warnings.map(w => `<div class="plt-warn">${e2(w)}</div>`).join('');
  const DURS = [[30, '30분'], [60, '1시간'], [120, '2시간'], [180, '3시간'], [360, '6시간'], [720, '12시간']];
  const RANGES = [['1h', '1시간'], ['3h', '3시간'], ['today', '오늘'], ['7d', '7일'], ['30d', '30일']];

  const S = { list: [], sel: localStorage.getItem('pltSel') || '', row: '', range: localStorage.getItem('pltRange') || 'today', edit: null,
    pause: 0, onCount: 0, onKw: 0, root: null, loaded: false, pts: null, ptsKey: '', detail: null, revision: '', redraw: true,
    tabPick: new Set(), tabBusy: false, device: localStorage.getItem('pltDevice') || 'all',
    pick: new Set(), switches: new Map(), posN: localStorage.getItem('pltPosN') || 't', hold: 0 }; // pick = 체크한 키워드, posN = 평균 입찰가 볼 순위('t' = 목표 순위), hold = 화살표 누르는 동안 다시 그리기 멈춤
  const api = async (url, body, signal) => {
    const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
    const r = await fetch(url, multipart ? {method:'POST',body} : body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store', signal });
    if (r.status === 404 && !(r.headers.get('content-type') || '').includes('json')) throw new Error('서버를 다시 시작해야 순위 추적을 쓸 수 있어요 (상단 [서버 다시 시작])');
    let j; try { j = await r.json(); } catch { throw new Error('서버를 다시 시작해야 순위 추적을 쓸 수 있어요 (상단 [서버 다시 시작])'); }
    if (!r.ok || j.error) throw new Error(j.error || '서버 오류 ' + r.status);
    return j;
  };
  const cur = () => S.detail?.id === S.sel ? S.detail : null;
  const rowId = r => r.key + '|' + r.dev;
  const deviceView = t => t?.devices.length > 1 && t.devices.includes(S.device) ? S.device : 'all';
  const tableRows = t => {
    const rows = t?.rows || [], device = deviceView(t);
    return device === 'all' ? rows : rows.filter(r => r.dev === device);
  };
  // 현재 추적 탭·기기 보기에 보이는 키워드 행만 찾아요. 추적 상태는 바꾸지 않아요.
  function findScope() {
    const t = cur(), card = S.root?.querySelector('.plt-card'), body = card?.querySelector('#pltDeviceRows');
    if (!t || S.edit || !S.root?.isConnected || !body || card.dataset.cid !== t.id) return null;
    const device = deviceView(t);
    if (card.dataset.device !== device) return null;
    return {
      id: 'track:' + t.id + ':' + device,
      label: '현재 추적 · ' + (device === 'all' ? t.devices.map(d => DEVN[d]).join('·') : DEVN[device]),
      rows: () => tableRows(t).map(r => ({ id: rowId(r), kw: r.kw })),
      locate: id => [...body.rows].find(tr => tr.dataset.row === id),
    };
  }
  const pickedIn = rows => rows.filter(r => S.pick.has(rowId(r)));
  const pickedRows = t => pickedIn(tableRows(t));
  const switchId = (t, k) => t.id + '|' + k;
  const visible = () => !document.hidden && !!S.root?.isConnected && !$('#rankTrackView')?.classList.contains('hidden');
  function select(id) {
    if (S.sel === id) return;
    S.sel = id; localStorage.setItem('pltSel', id);
    S.detail = null; S.revision = ''; S.row = ''; S.ptsKey = ''; S.pts = null; S.pick.clear(); S.hold = 0;
    S.pointRequest?.controller.abort(); S.pointRequest = null;
  }
  const searchPaused = () => S.guard?.mode === 'review' || S.guard?.mode === 'wait' || S.pause > Date.now();
  function paintSearchGuard(state = S.guard) {
    if (!state) return;
    const before = S.guard?.mode;
    S.guard = state;
    if (state.mode !== before || state.pauseUntil !== S.pause) S.redraw = true;
    S.pause = state.pauseUntil || 0;
    const warn = state.mode === 'review', check = state.mode === 'probe', area = $('#plSearchGuard');
    if (warn && state.lastAt && S.guardAlert !== state.lastAt) {
      S.guardAlert = state.lastAt; toast('네이버 검색을 자동으로 멈췄어요. 순위 추적 화면에서 확인해 주세요.', 'warn', 8000);
    }
    if (!area) return;
    area.hidden = state.mode === 'ready';
    const stamp = JSON.stringify([state.mode, state.pauseUntil, !!state.canResume, state.reason]);
    if (area._stamp === stamp) return;
    area._stamp = stamp;
    if (area.hidden) { area.textContent = ''; return; }
    const timing = state.pauseUntil ? ` <span class="plt-guard-time">남은 대기 <b data-guard-until="${state.pauseUntil}">${dur(state.pauseUntil - Date.now())}</b></span>` : '';
    const resume = warn ? `<button type="button" class="btn sm" data-guard-resume ${state.canResume ? '' : 'disabled'}>검색 재개</button>` : '';
    const title = warn ? '네이버 자동 검색 중지' : check ? '검색 재개 확인 중' : '네이버 검색 대기';
    const message = warn ? (state.reason === 'state' ? '보호 상태를 확인하지 못했어요. 자동 검색을 멈췄어요.' : '순위 추적과 파워링크 분석의 새 검색을 멈췄어요. 기록은 그대로예요. 네이버 검색이 정상으로 돌아온 뒤 재개하세요.') : check ? '다음 검색 한 건을 먼저 확인해요. 다시 제한되면 자동 검색을 멈춰요.' : '순위 추적과 분석기의 새 검색을 잠시 미뤄요. 대기가 끝나면 순위 추적은 자동으로 이어져요.';
    area.innerHTML = `<div role="status"><b>${title}</b>${timing}<div>${message}</div></div>${resume}`;
    const btn = $('[data-guard-resume]', area);
    if (btn) btn.onclick = async () => {
      if (!S.guard?.canResume || S.guardBusy) return;
      S.guardBusy = true; btn.disabled = true;
      try {
        const ok = await uiConfirm('네이버 검색이 정상으로 돌아왔는지 확인했나요?\n재개하면 다음 검색 한 건을 먼저 확인해요. 다시 제한되면 자동 검색을 멈춰요.', { ok: '확인했고 재개', danger: false, focusCancel: true });
        if (!ok) return;
        paintSearchGuard(await api('/api/pl/search-guard', { confirmed: true }));
        if (visible()) await refresh(true);
      } catch (e) { toast(e.message, 'warn'); }
      finally { S.guardBusy = false; if (btn.isConnected) btn.disabled = !S.guard?.canResume; }
    };
  }
  function applyStatus(j) {
    if (j.searchGuard) paintSearchGuard(j.searchGuard);
    const pause = j.pauseUntil || 0, onCount = j.on || 0, onKw = j.onKw || 0;
    if (S.pause !== pause || S.onCount !== onCount || S.onKw !== onKw) S.redraw = true;
    Object.assign(S, { pause, onCount, onKw, reviewRemainder:j.reviewRemainder===true,rawArchive:j.rawArchive===true });
    sideBadge();
  }

  // ---------------------------------------------------------------- 불러오기
  async function refresh(force = false) {
    if (!visible() || (!force && (S.request || S.edit))) return;
    const id = S.sel, ver = S.ver, controller = new AbortController();
    const params = new URLSearchParams({ view: 'poll' });
    if (id) params.set('id', id);
    if (!force && cur() && S.revision) params.set('rev', S.revision);
    S.request?.abort(); S.request = controller;
    // 이전 선택/줄 순서의 응답, 멈춘 화면으로 돌아오는 응답은 버림
    const current = () => S.request === controller && visible() && S.sel === id && S.ver === ver;
    try {
      const j = await api('/api/pl/track?' + params, null, controller.signal);
      if (!current()) return;
      const list = j.trackers || [];
      if ('selectedId' in j) {
        select(j.selectedId);
        if (!j.unchanged) { if (S.detail || j.selected) S.redraw = true; S.detail = j.selected || null; }
        S.revision = j.revision;
      } else { // 서버 재시작 전(< view=poll)에는 예전 응답도 읽음
        const t = list.find((t) => t.id === id) || list[0];
        select(t?.id || '');
        if (S.detail || t) S.redraw = true;
        S.detail = t || null;
      }
      S.list = list.map(({ id, name, on, waiting, createdAt, groupOnly }) => ({ id, name, on, waiting, createdAt, groupOnly }));
      const ids = new Set(S.list.map(t => t.id));
      for (const id of S.tabPick) if (!ids.has(id)) S.tabPick.delete(id);
      const listKey = JSON.stringify(S.list);
      if (listKey !== S.listKey || !S.loaded || S.err) S.redraw = true;
      S.listKey = listKey; S.down = 0; S.loaded = true; S.err = '';
      applyStatus(j);
      if (S.redraw || S.pause > Date.now() || (cur() && ((S.row && !S.ptsKey) || S.drawMinute !== Math.floor(Date.now() / 60000)))) draw(true);
    } catch (e) {
      if (!current()) return;
      S.err = e.message; S.down = (S.down || 0) + 1; S.loaded = true; S.redraw = true; draw(true);
    } finally { if (S.request === controller) S.request = null; }
  }

  // ---------------------------------------------------------------- 그리기
  function draw(soft) {
    const root = S.root;
    if (!visible()) return;
    if (S.edit) { if (!soft || !root.querySelector('#pltForm')) { root.innerHTML = formHTML(); bindForm(); } return; }
    const t = cur();
    // 표의 목표 칸에 입력 중이거나 줄을 끄는 중이면 표는 그대로 두고 상태 줄만
    const ae = document.activeElement;
    const typing = (root.contains(ae) && (ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || (ae.tagName === 'INPUT' && !/checkbox|radio|button/.test(ae.type)))) || Date.now() < S.hold || S.drag;
    if (soft && typing && t && root.querySelector('.plt-card')?.dataset.cid === t.id) { const h = headHTML(t); swapEl(root.querySelector('#pltHead'), h, headKey(h), bindHead); return; }
    S.redraw = false; S.drawMinute = Math.floor(Date.now() / 60000);
    const loading = '<div class="muted" style="padding:20px">불러오는 중…</div>';
    const error = () => `<div class="card"><b>순위 추적을 불러오지 못했어요</b><div class="muted" style="margin-top:6px">${e2(S.err)}</div></div>`;
    if (!S.loaded) { root.innerHTML = loading; return; }
    if (S.err && !S.list.length) { root.innerHTML = error(); return; }
    if (!S.list.length) { root.innerHTML = emptyHTML(); $('#pltNew', root).onclick = () => openForm(); return; }
    if (!t) { root.innerHTML = chipsHTML() + (S.err ? error() : loading); bindChips(); return; }
    if (t.groupOnly) {
      root.innerHTML = `${chipsHTML()}<div class="card plt-card">${headHTML(t)}<p class="muted">그룹과 RAW만 저장된 상태예요. 모니터링할 키워드는 [그룹으로 빠른 추적]에서 입력하세요.</p></div>`;
      bindChips(); bindHead(); return;
    }
    const rows = tableRows(t), device = deviceView(t);
    fixRow(t, rows);
    // 같은 추적 · 같은 줄 구성이면 바뀐 부분만 바꿔 끼움 (깜박임 · 스크롤 튐 없음)
    if (patch(t, rows, device)) return;
    const card = root.querySelector('.plt-card'), same = !!card && card.dataset.cid === t.id;
    const back = keepScroll(root, same && card.dataset.device === device);
    const oldChart = same ? root.querySelector('#pltChart') : null;
    const P = parts(t, rows, device);
    root.innerHTML = `${P.chips}<div class="card plt-card" data-cid="${e2(t.id)}" data-device="${device}" data-shift-context="${e2(t.id)}|${device}">${P.head}${P.view}<div id="pltBulkW">${P.bulk}</div><div class="tbl-wrap plt-tbl"><table class="rel plt">${P.thead}<tbody id="pltDeviceRows">${P.rows.join('')}</tbody></table></div><div id="pltChart" class="plt-chart"></div></div>`;
    // 그래프는 예전 것을 그대로 붙여 둠 → 새 기록을 받는 동안 자리가 비지 않음
    if (oldChart) root.querySelector('#pltChart').replaceWith(oldChart);
    const q = (s) => root.querySelector(s);
    q('.plt-chips')._h = P.chips; q('#pltHead')._h = headKey(P.head); q('#pltBulkW')._h = P.bulk; q('table.plt thead')._h = P.thead;
    const tb = q('table.plt tbody');
    if (q('#pltDeviceView')) q('#pltDeviceView')._h = P.view;
    tb._sig = sigOf(rows);
    [...tb.rows].forEach((tr, i) => (tr._h = P.rows[i]));
    bindChips(); bindHead(); bindDeviceView(); bindTable();
    pinLeft();
    back();
    const w = q('.plt-tbl');
    w.onscroll = () => w.classList.toggle('sx', w.scrollLeft > 0);
    w.onscroll();
    chart(t);
  }
  const frag = (html) => { const tp = document.createElement('template'); tp.innerHTML = html.trim(); return tp.content.firstElementChild; };
  // 상태 줄은 남은 시간 글자만 바뀌면 바꿔 끼우지 않음 (1초마다 따로 고침)
  const headKey = (h) => h.replace(/(data-(?:next|left)="\d+">)[^<]*/g, '$1');
  function swapEl(el, html, key, bind) {
    if (!el || el._h === key) return;
    const n = frag(html);
    if (!n) return;
    n._h = key; el.replaceWith(n); bind?.();
  }
  const parts = (t, rows, device) => ({ chips: chipsHTML(), head: headHTML(t), view: deviceViewHTML(t, device),
    bulk: bulkHTML(t, rows), thead: theadHTML(rows), rows: rows.map((r) => rowHTML(t, r)) });
  // 다시 그리기 전 스크롤(표 안 세로·가로, 화면) 기억 → 그린 뒤 그대로
  function keepScroll(root, withTable) {
    const list = [];
    const w = root.querySelector('.plt-tbl');
    if (w && withTable) list.push([null, w.scrollTop, w.scrollLeft]);
    for (let p = root.parentElement; p; p = p.parentElement) if (p.scrollTop || p.scrollLeft) list.push([p, p.scrollTop, p.scrollLeft]);
    const se = document.scrollingElement;
    if (se && (se.scrollTop || se.scrollLeft) && !list.some((x) => x[0] === se)) list.push([se, se.scrollTop, se.scrollLeft]);
    return () => {
      for (const [el, top, left] of list) {
        const e = el || root.querySelector('.plt-tbl');
        if (!e) continue;
        if (e.scrollTop !== top) e.scrollTop = top;
        if (e.scrollLeft !== left) e.scrollLeft = left;
      }
    };
  }
  function patch(t, rows, device) {
    const root = S.root, card = root.querySelector('.plt-card'), tb = root.querySelector('table.plt tbody');
    if (!card || card.dataset.cid !== t.id || card.dataset.device !== device || !tb || tb._sig !== sigOf(rows)) return false;
    const P = parts(t, rows, device);
    // 설정에서 기기 구성이 달라지면 보기 스위치도 제대로 추가/제거함.
    if (!!root.querySelector('#pltDeviceView') !== !!P.view) return false;
    swapEl(root.querySelector('.plt-chips'), P.chips, P.chips, bindChips);
    swapEl(root.querySelector('#pltHead'), P.head, headKey(P.head), bindHead);
    swapEl(root.querySelector('#pltDeviceView'), P.view, P.view, bindDeviceView);
    const bw = root.querySelector('#pltBulkW');
    if (bw && bw._h !== P.bulk) {
      // 일괄 적용 줄에 넣어 둔 값은 그대로
      const keep = $$('input,select', bw).map((x) => [x.id ? '#' + x.id : x.dataset.bk ? `[data-bk="${x.dataset.bk}"]` : '', x.value]).filter((x) => x[0]);
      bw.innerHTML = P.bulk; bw._h = P.bulk;
      for (const [sel, v] of keep) { const x = bw.querySelector(sel); if (x && v) x.value = v; }
      bindBulk();
    }
    swapEl(root.querySelector('table.plt thead'), P.thead, P.thead, bindThead);
    [...tb.rows].forEach((tr, i) => {
      if (tr._h === P.rows[i]) return;
      const n = frag(P.rows[i]);
      n._h = P.rows[i]; tr.replaceWith(n); bindRows([n]);
    });
    pinLeft();
    chart(t);
    return true;
  }
  // 키워드 열 고정 위치 = 첫 칸(손잡이 · 체크) 너비
  function pinLeft() {
    const tbl = S.root?.querySelector('table.plt'), th = tbl?.querySelector('thead th.plt-pin');
    if (!th) return;
    const w = Math.round(th.getBoundingClientRect().width * 100) / 100;
    if (tbl._kl !== w) { tbl._kl = w; tbl.style.setProperty('--plt-kl', w + 'px'); }
  }
  function emptyHTML() {
    return `<div class="card plt-empty">
      <h3>순위 추적</h3>
      <p>입찰가를 바꾼 뒤 내 파워링크가 <b>몇 위로 움직이는지</b> 계속 확인해요. 켜 두면 이 PC가 정해진 간격(기본 5분)으로 네이버를 검색해서 순위만 기록해요. 광고는 누르지 않고 캡처도 하지 않아요.</p>
      <ul class="muted"><li>브라우저 탭을 닫아도 서버(start.bat 창)가 켜져 있으면 계속 확인해요. PC를 끄거나 절전에 들어가면 멈추고, 서버를 다시 켜면 이어가요.</li>
      <li>입찰가를 기록하면 그 키워드만 <b>20분 동안 1분마다</b> 확인해서 변화를 빨리 볼 수 있어요.</li>
      <li>목표 순위에 닿거나 밀리면, 광고가 안 보이면 알림을 줄 수 있어요 (추적마다 켜고 끄기).</li></ul>
      <button class="btn pri" id="pltNew">+ 새 추적 만들기</button></div>`;
  }
  const trackRegistered = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function registration(ts) {
    if (!Number.isFinite(ts) || ts <= 0 || ts > 8640000000000000) return null;
    const d = Object.fromEntries(trackRegistered.formatToParts(ts).map(p => [p.type, p.value]));
    return { short: `${d.hour}:${d.minute}`, full: `${d.year}-${d.month}-${d.day} ${d.hour}:${d.minute}`, iso: new Date(ts).toISOString() };
  }
  function chipsHTML() {
    return `<div class="plt-chips">
      <div class="plt-tablist" id="pltTabList" data-shift-list="trackers" role="group" aria-label="추적 탭" aria-describedby="pltTabHelp">
        ${S.list.map(t => {const when = registration(t.createdAt); return `<div class="plt-tab">
          <input type="checkbox" class="plt-tab-pick" data-tab-pick="${e2(t.id)}" aria-label="${e2(t.name)} 추적 선택" title="일괄 관리에 선택 · Shift+클릭으로 범위 선택">
          <button type="button" class="plt-chip ${t.id === S.sel ? 'on' : ''}" data-tid="${e2(t.id)}" ${t.id === S.sel ? 'aria-current="true"' : ''} title="${e2(t.name)} · ${t.on ? t.waiting ? '대기 중' : '추적 중' : '멈춤'}${when ? ' · 등록 ' + when.full + ' (한국시간)' : ''}"><span class="plt-dot ${t.on ? (t.waiting ? 'wait' : 'on') : ''}"></span><span class="plt-chip-name">${e2(t.name)}</span>${when ? `<time class="plt-chip-time" datetime="${when.iso}">등록 ${when.short}</time>` : ''}</button>
        </div>`;}).join('')}
        <button type="button" class="plt-chip add" id="pltNew">+ 새 추적</button>
        ${S.onCount ? `<span class="muted plt-load">켜진 추적 ${S.onCount}개 · 한 바퀴 검색 ${S.onKw.toLocaleString('ko-KR')}번</span>` : ''}
      </div>
      <div class="plt-tabtools" role="group" aria-label="순위 추적 탭 일괄 관리">
        <label class="inl"><input type="checkbox" id="pltTabAll"> 전체</label>
        <span class="muted" id="pltTabHelp">Shift+클릭으로 범위 선택</span>
        <span id="pltTabCount" class="muted" aria-live="polite"></span>
        <button type="button" class="btn sm" data-tab-action="start">일괄 시작</button>
        <button type="button" class="btn sm" data-tab-action="stop">일괄 멈춤</button>
        <button type="button" class="btn sm" data-tab-action="delete">일괄 삭제</button>
      </div></div>`;
  }
  function schedText(t) {
    const s = t.sched || {};
    if (s.mode === 'hours') return `매일 ${s.from}~${s.to}`;
    if (s.mode === 'for') return `시작부터 ${fmtMin(s.minutes)}`;
    return '24시간 계속';
  }
  function statusHTML(t) {
    // 두 번 연속 못 받으면: 화면의 '추적 중'은 마지막으로 받은 상태일 뿐이라고 알림
    if (S.down >= 2) return '<span class="plt-st warn" title="start.bat 창이 켜져 있는지 확인해 주세요. 다시 연결되면 바로 이어서 보여드려요">서버와 연결이 끊겼어요 · 마지막으로 받은 상태예요</span>';
    const now = Date.now();
    if (searchPaused() && t.on) return '<span class="plt-st warn">검색 보호로 대기 중</span>';
    if (!t.on) return `<span class="plt-st">멈춤${t.endReason === 'time' ? ' · 추적 시간이 끝났어요' : ''}${t.stoppedAt ? ` · ${dayClock(t.stoppedAt)}` : ''}</span>`;
    if (!t.rows.some(r => r.on)) return '<span class="plt-st wait">확인할 행 없음 · 표에서 기기별 추적을 켜 주세요</span>';
    if (t.waiting) return `<span class="plt-st wait">${e2(t.note)}</span>`;
    const left = t.endAt ? ` · 남은 시간 <b data-left="${t.endAt}">${dur(t.endAt - now)}</b>` : '';
    if (t.inRound) return `<span class="plt-st on">확인 중 · ${e2(t.cur)}${left}</span>`;
    return `<span class="plt-st on">추적 중 · 다음 확인 <b data-next="${t.nextAt}">${t.nextAt > now ? dur(t.nextAt - now) + ' 뒤' : '곧'}</b>${left}</span>${t.note ? ` <span class="plt-st warn">${e2(t.note)}</span>` : ''}`;
  }
  function headHTML(t) {
    if(t.groupOnly)return `<div id="pltHead" class="plt-head">
      <div class="plt-title"><b>${e2(t.name)}</b><span class="plt-tag">저장된 그룹</span></div>
      <div class="plt-meta muted">${t.devices.map(d=>DEVN[d]).join(' / ')} / ${t.interval}분 간격 / ${e2(schedText(t))}</div>
      <div class="plt-acts"><button type="button" class="btn pri" id="pltQuick">그룹으로 빠른 추적</button><button type="button" class="btn" id="pltBidDraft">입찰가 CSV 초안</button><button type="button" class="btn" id="pltEdit">설정</button><button type="button" class="btn" id="pltDel">삭제</button></div>
    </div>`;
    const active = t.rows.filter(r => r.on), kwN = new Set(active.map(r => r.key)).size, per = active.length;
    const load = roundEstimate(per, t.interval, t.sched);
    return `<div id="pltHead" class="plt-head">
      <div class="plt-title"><span class="plt-dot big ${t.on ? (t.waiting ? 'wait' : 'on') : ''}"></span><b>${e2(t.name)}</b>${t.matchMode==='creative'?'<span class="plt-tag">소재 ID 기준</span>':''}${statusHTML(t)}</div>
      <div class="plt-meta muted">${t.interval}분마다 · ${t.devices.map((d) => DEVN[d]).join('·')} · 키워드 ${kwN}개 · 한 바퀴 ${per}번 검색(약 ${dur(load.ms)}) · ${schedText(t)}${t.roundMs ? ` · 지난 바퀴 ${dur(t.roundMs)}` : ''}${warningHTML(load.warnings)}</div>
      <div class="plt-acts">
        <button type="button" class="btn" id="pltFind" title="키워드 찾기 (Ctrl+F)">⌕ 키워드 찾기</button>
        <label class="inl" title="목표 순위 도달·이탈, 미노출일 때 화면 알림과 윈도 알림"><input type="checkbox" id="pltNotify" ${t.notify ? 'checked' : ''}> 알림</label>
        <button class="btn" id="pltNow" ${t.on && !t.waiting && !searchPaused() && per ? '' : 'disabled'} title="보기와 상관없이 이 추적의 켜진 모든 기기 행을 지금 확인">지금 확인</button>
        <button type="button" class="btn" id="pltAdd" title="설정을 열지 않고 이 추적에 키워드 추가">+ 키워드 추가</button>
        ${t.quickFrom ? '<button type="button" class="btn" id="pltQuickSource" title="RAW를 갱신하는 원래 그룹 탭 열기">그룹 원본 열기</button>' : t.matchMode==='creative' && t.creativeRawVersion ? '<button type="button" class="btn" id="pltQuick" title="이 탭에 저장한 광고그룹과 RAW를 써서 새 추적 시작">그룹으로 빠른 추적</button>' : ''}
        <button class="btn" id="pltEdit">설정</button>
        <button class="btn" id="pltXlsx" title="키워드 목록·입찰 조정 현황·확인 기록을 엑셀·TXT로">내려받기</button>
        <button type="button" class="btn" id="pltBidDraft" title="변경 입찰가를 비워 내려받기">입찰가 CSV 초안</button>
        <button class="btn" id="pltDel">삭제</button>
        <button class="btn ${t.on ? '' : 'pri'}" id="pltOn" ${!t.items.length?'disabled':''} title="보기와 상관없이 이 추적 전체를 시작하거나 멈춤">${t.on ? '멈춤' : '시작'}</button>
      </div></div>`;
  }
  function deviceViewHTML(t, device) {
    if (t.devices.length < 2) return '';
    const counts = { all: t.rows.length, pc: 0, mo: 0 };
    for (const r of t.rows) counts[r.dev]++;
    return `<div id="pltDeviceView" class="plt-device-view" role="group" aria-label="표 보기">
      <span class="plt-device-label muted">표 보기</span>
      ${[['all', '전체'], ['pc', 'PC'], ['mo', '모바일']].map(([d, label]) => `<button type="button" class="btn sm" data-plt-device="${d}" aria-pressed="${d === device}" aria-controls="pltDeviceRows">${label}<span class="plt-device-count" aria-hidden="true">${n0(counts[d])}</span></button>`).join('')}</div>`;
  }
  function bindDeviceView() {
    $$('[data-plt-device]', S.root).forEach(b => b.onclick = () => {
      const device = b.dataset.pltDevice;
      if (S.drag || device === deviceView(cur())) return;
      S.device = device;
      localStorage.setItem('pltDevice', device);
      draw();
      $(`[data-plt-device="${device}"]`, S.root)?.focus({ preventScroll: true });
    });
  }
  const bidIndex = new WeakMap();
  function lastBid(t, key, dev) {
    let index = bidIndex.get(t.bids);
    if (!index) {
      index = new Map(); bidIndex.set(t.bids, index);
      for (const b of t.bids) for (const d of b.dev === 'both' ? ['pc', 'mo'] : [b.dev]) index.set(b.key + '|' + d, b);
    }
    return index.get(key + '|' + dev) || null;
  }
  function spark(sp, dev) {
    // 1분 단위 시각 → 5초마다 줄을 새로 만들지 않게
    const nowM = Math.floor(Date.now() / 60000) * 60000;
    const pts = (sp || []).filter((p) => p[0] > nowM - 3 * 3600000);
    if (!pts.length) return '<span class="muted">—</span>';
    const w = 96, h = 24, t0 = nowM - 3 * 3600000, span = 3 * 3600000;
    const mx = Math.max(MAXN[dev], ...pts.map((p) => p[1] || 0));
    let d = '', pen = false, dots = '', lx = null, ly = null;
    for (const [t, r] of pts) {
      const x = Math.min(w - 2, ((t - t0) / span) * w);
      if (r == null) { pen = false; dots += `<circle cx="${x.toFixed(1)}" cy="${h - 1.5}" r="1.4" class="plt-miss"/>`; continue; }
      const y = 2 + ((r - 1) / Math.max(1, mx - 1)) * (h - 6);
      d += (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1); pen = true; lx = x; ly = y;
    }
    return `<svg class="plt-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${d}"/>${dots}${lx != null ? `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="2.2" class="plt-sp-last"/>` : ''}</svg>`;
  }
  // 목표 순위 입력: ▲ = 한 순위 위(1위 쪽), ▼ = 한 순위 아래. 키보드 ↑↓도 같음
  const stepHTML = (val, attrs, start) => `<span class="plt-step"><input class="plt-tgi" inputmode="numeric" autocomplete="off" placeholder="-" value="${val ?? ''}" data-start="${start ?? ''}" ${attrs} title="목표 순위 · ▲(↑)는 1위 쪽, ▼(↓)는 아래 순위 쪽 · 비우면 목표 없음"><span class="plt-stb"><button type="button" data-st="-1" tabindex="-1" title="한 순위 위로 (1위 쪽)">▲</button><button type="button" data-st="1" tabindex="-1" title="한 순위 아래로">▼</button></span></span>`;
  const posName = (t) => t.posErr ? `<span class="plt-warn">${e2(t.posErr)}</span>` : t.posBusy ? '순위별 평균 입찰가 받는 중…' : t.posAt ? `순위별 평균 입찰가: ${dayClock(t.posAt)} 받음 (네이버 최근 4주 기준)` : '순위별 평균 입찰가 아직 없음';
  function bulkHTML(t, rows) {
    const picks = pickedIn(rows), n = picks.length;
    const hidden = S.pick.size - n;
    const held = hidden ? `<span class="muted plt-kept">다른 기기 ${n0(hidden)}개 선택 유지</span>` : '';
    const devices = t.devices.filter(d => picks.some(r => r.dev === d));
    const pos = `<span>${posName(t)}</span> <button type="button" class="btn sm" id="pltPosRe" ${t.posBusy ? 'disabled' : ''}>새로 받기</button>`;
    if (!n) return `<div class="plt-bulk-hint muted"><span>키워드의 PC·모바일 행을 각각 골라 <b>목표 순위 · 입찰가 기록 · 추적 켜기/끄기</b>를 적용할 수 있어요</span>${held}<span class="plt-sep">·</span>${pos}</div>`;
    const ranks = Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}">${i + 1}위</option>`).join('');
    return `<div class="plt-bulk" id="pltBulk"><b>보이는 행 ${n0(n)}개 선택</b>${held}
      <span class="plt-bk-g"><span class="plt-bk-l">목표 순위</span>${devices.map((d) => `${t.devices.length > 1 ? DEVN[d] + ' ' : ''}${stepHTML('', `data-bk="${d}"`, d === 'pc' ? 3 : 2)}`).join(' ')}<button type="button" class="btn sm" id="pbkT">일괄 적용</button></span>
      <span class="plt-bk-g"><span class="plt-bk-l" title="네이버 광고관리에서 입찰가를 바꾼 뒤 눌러 기록해요. 실제 입찰가는 바뀌지 않아요">목표 입찰가</span><select class="inp" id="pbkMode"><option value="target">각 키워드 목표 순위의 평균 입찰가</option><option value="rank">정한 순위의 평균 입찰가</option><option value="fixed">직접 입력</option></select><select class="inp hidden" id="pbkRank">${ranks}</select><input class="inp hidden" id="pbkWon" inputmode="numeric" placeholder="예: 1200" style="width:90px"><button type="button" class="btn sm pri" id="pbkB">일괄 적용</button></span>
      <span class="plt-bk-g"><span class="plt-bk-l">추적</span><button type="button" class="btn sm" id="pbkOn">켜기</button><button type="button" class="btn sm" id="pbkOff">끄기</button></span>
      <button type="button" class="btn sm" id="pbkRemove" title="선택한 키워드를 모든 기기의 추적 목록에서 빼기">선택 키워드 빼기</button>
      <button type="button" class="btn sm" id="pbkClr" title="보이는 행만 선택 해제">선택 해제</button>
      <div class="plt-bk-pos muted">${pos}</div></div>`;
  }
  function posCell(t, r) {
    const n = S.posN === 't' ? r.target : +S.posN;
    if (!n) return '<span class="muted" title="목표 순위를 정하면 그 순위의 평균 입찰가가 보여요">목표 없음</span>';
    if (n > MAXN[r.dev]) return `<span class="muted" title="${DEVN[r.dev]} 평균 입찰가는 ${MAXN[r.dev]}위까지 있어요">${n}위 -</span>`;
    const v = r.pos?.[n - 1];
    if (v == null) return `<span class="muted" title="${e2(r.posErr || t.posErr || '아직 못 받았어요')}">${n}위 -</span>`;
    const base = lastBid(t, r.key, r.dev)?.bid ?? r.bid0;
    const diff = base != null && v !== base ? `<div class="muted" style="font-size:11px" title="${lastBid(t, r.key, r.dev)?.bid != null ? '마지막 입찰가 기록' : '기존 입찰가'} ${n0(base)}원 대비">${v > base ? '+' : '−'}${n0(Math.abs(v - base))}원</div>` : '';
    return `<span class="muted" style="font-size:11px">${n}위</span> ${n0(v)}원${diff}`;
  }
  // 보기 전환 때 같은 키워드의 기기 행을 우선 표시. 숨은 선택은 남기고 삭제된 행만 정리.
  function fixRow(t, rows) {
    if (!rows.some(r => rowId(r) === S.row)) {
      const old = t.rows.find(r => rowId(r) === S.row);
      const next = (old && rows.find(r => r.key === old.key)) || rows[0];
      S.row = next ? rowId(next) : '';
    }
    if (S.pick.size) {
      const keys = new Set(t.rows.map(rowId));
      for (const k of S.pick) if (!keys.has(k)) S.pick.delete(k);
    }
  }
  const sigOf = rows => rows.map(rowId).join('\n');
  function theadHTML(rows) {
    const n = pickedIn(rows).length, allOn = n > 0 && n === rows.length;
    const posHead = `<select id="pltPosN" class="plt-posn" title="네이버 검색광고 API 순위별 평균 입찰가 (최근 4주) · 어느 순위를 볼지">${[['t', '목표 순위'], ...Array.from({ length: 10 }, (_, i) => [String(i + 1), i + 1 + '위'])].map(([v, nm]) => `<option value="${v}" ${S.posN === v ? 'selected' : ''}>${nm}</option>`).join('')}</select> 평균 입찰가`;
    return `<thead><tr><th class="plt-pin"><span class="plt-grip-sp"></span><input type="checkbox" id="pltAll" ${allOn ? 'checked' : ''} data-partial="${n > 0 && !allOn}" aria-label="보이는 행 전체 선택" title="보이는 행만 전체 선택 · 다시 누르면 해제"></th><th class="l plt-pin2">키워드</th><th class="l">기기</th><th title="이 키워드의 이 기기만 추적 켜기/끄기">추적</th><th>최근 결과</th><th>직전 대비</th><th>목표</th><th>${posHead}</th><th class="l">최근 3시간</th><th>확인</th><th title="해당 기기의 RAW에서 읽은 입찰가 또는 키워드 칸에 입력한 공통 금액">기존 입찰가</th><th class="l">입찰가 기록</th></tr></thead>`;
  }
  function rowHTML(t, r) {
    const k = rowId(r), lock = switchId(t, k), hit = r.r != null && r.target && r.r <= r.target;
    let ch = '<span class="muted">—</span>';
    const uncertain = r.failure || r.ambiguous || r.partial || r.legacyMiss || r.blank;
    if (r.on && r.at && r.prevAt && !uncertain) {
      if (r.r != null && r.prev != null) ch = r.r < r.prev ? `<span class="plt-up">▲${r.prev - r.r}</span>` : r.r > r.prev ? `<span class="plt-down">▼${r.r - r.prev}</span>` : '<span class="muted">그대로</span>';
      else if (r.r == null && r.prev != null) ch = '<span class="plt-down">사라짐</span>';
      else if (r.r != null && r.prev == null) ch = '<span class="plt-up">다시 보임</span>';
    }
    const b = lastBid(t, r.key, r.dev);
    const how = r.partial ? '읽은 광고 '+r.partial.checked+'개'+(r.partial.listed!=null?' / 전체 '+r.partial.listed+'개':'')+'. '+(r.partial.reason||'') : '이전 방식은 첫 목록만 확인했어요. 다음 확인에서 다시 판단해요.';
    const last = r.at ? `마지막 정상: ${rankText(r.r, r.dev)} · ${dayClock(r.at)}` : '';
    const withLast = (text, why = '') => `<span class="plt-observation" title="${e2(why)}">${text}</span>${last ? `<div class="plt-last-good muted">${last}</div>` : ''}`;
    const now = r.reviewExcluded ? `<span class="plt-st wait" title="${e2(r.reviewExcluded)} · 설정에서 RAW를 다시 확인해 주세요">검수 제외</span>` : !r.on ? `<span class="muted" title="${e2(last)}">꺼짐</span>`
      : r.failure ? withLast('최근 조회 실패', r.failure.reason)
      : r.ambiguous ? withLast('매칭 미확인', r.ambiguous.reason)
      : r.blank ? withLast('확인 불가', '광고가 하나도 안 읽혀 순위로 기록하지 않았어요.')
      : r.partial || r.legacyMiss ? withLast('확인 범위에서 못 찾음', how)
      : r.at ? `<span class="plt-rk ${r.r == null || r.r > MAXN[r.dev] ? 'dim' : hit ? 'ok' : ''}"${r.creativeId?` title="확인한 소재 ID: ${e2(r.creativeId)}"`:''}>${rankText(r.r, r.dev)}</span>`
      : '<span class="muted">아직</span>';
    const at = r.failure?.at || r.ambiguous?.at || r.partial?.at || r.at;
    return `<tr data-row="${e2(k)}" data-key="${e2(r.key)}" class="${k === S.row ? 'sel' : ''} ${r.on ? '' : 'plt-off'}">
          <td class="plt-pin"><span class="plt-grip" title="끌어서 키워드 순서 바꾸기 (PC·모바일 공통 순서) · 보이는 선택만 같이 옮겨요">⠿</span><input type="checkbox" data-pick="${e2(k)}" ${S.pick.has(k) ? 'checked' : ''} aria-label="${e2(r.kw)} · ${DEVN[r.dev]} 선택" title="이 행만 일괄 적용 대상으로 선택"></td>
          <td class="l plt-pin2"><button type="button" class="plt-kw-copy" title="클릭해서 키워드 복사" aria-label="${e2(r.kw)} 복사">${e2(r.kw)}</button>${r.focus ? ' <span class="plt-tag" title="입찰가 기록 뒤 20분 동안 1분마다 확인">집중 확인</span>' : ''}</td>
          <td class="l muted">${DEVN[r.dev]}</td>
          <td class="plt-swc"><input type="checkbox" class="sw" data-onkey="${e2(r.key)}" data-dev="${r.dev}" ${(S.switches.get(lock) ?? r.on) ? 'checked' : ''} ${S.switches.has(lock)||r.reviewExcluded ? 'disabled' : ''} title="${r.reviewExcluded ? '다시 추적하려면 설정에서 소재 ID와 기존 입찰가를 검증해 주세요' : e2(r.kw)+' · '+DEVN[r.dev]+' 추적 '+(r.on?'끄기':'켜기')}"></td>
          <td>${now}</td><td>${ch}</td>
          <td class="plt-tg">${stepHTML(r.target, `data-tg="${e2(r.key)}" data-dev="${r.dev}"`, !uncertain && r.r != null && r.r <= 25 ? r.r : 3)}위 ${r.target ? `<span class="${hit ? 'plt-up' : 'muted'}" style="font-size:12px">${uncertain ? '' : hit ? '달성' : r.at && r.on ? '미달' : ''}</span>` : ''}</td>
          <td>${posCell(t, r)}</td>
          <td class="l">${spark(r.sp, r.dev)}</td>
          <td class="muted" title="${r.at ? '확인 ' + r.n + '번' : ''}">${at ? dayClock(at) : ''}</td>
          <td>${bidBaseHTML(r)}</td>
          <td class="l">${b ? `<span class="plt-bid" title="${e2(b.note || '')}">${dayClock(b.at)} · ${b.bid == null ? '메모' : n0(b.bid) + '원'}${b.bid != null && r.bid0 != null && b.bid !== r.bid0 ? ` <span class="${b.bid > r.bid0 ? 'plt-up' : 'plt-down'}">(${b.bid > r.bid0 ? '+' : '−'}${n0(Math.abs(b.bid - r.bid0))})</span>` : ''}</span> ` : ''}<button class="btn sm" data-bid="${e2(r.key)}" data-dev="${r.dev}">+ 기록</button></td></tr>`;
  }

  // ---------------------------------------------------------------- 그래프 (고른 줄)
  async function chart(t) {
    if (!t || !visible() || !S.row) return;
    const box = $('#pltChart', S.root);
    if (!box) return;
    const row = S.row, range = S.range;
    const r = t.rows.find(x => rowId(x) === row);
    if (!r) return;
    const { key, dev } = r;
    if (box._row !== row) {
      box._row = row; box._ck = '';
      box.innerHTML = `<div class="muted">${e2(r.kw)} · ${DEVN[dev]} 기록을 불러오는 중…</div>`;
    }
    const want = `${t.id}|${row}|${range}|${r.at || 0}|${r.scopeId || ''}|${t.bids.length}`;
    let fresh = false;
    if (S.ptsKey !== want) {
      if (S.pointRequest?.want === want && S.pointRequest.box === box) return;
      const controller = new AbortController(), request = { want, box, controller };
      S.pointRequest?.controller.abort(); S.pointRequest = request; S.ptsKey = '';
      const current = () => S.pointRequest === request && visible() && box.isConnected && S.sel === t.id && S.row === row && S.range === range;
      try {
        const j = await api(`/api/pl/track/points?id=${encodeURIComponent(t.id)}&key=${encodeURIComponent(key)}&dev=${dev}&range=${range}`, null, controller.signal);
        if (!current()) return;
        S.pts = j; S.ptsKey = want; fresh = true;
      } catch (e) { if (current()) box.innerHTML = `<div class="muted">${e2(e.message)}</div>`; return; }
      finally { if (S.pointRequest === request) S.pointRequest = null; }
    }
    if (!box.isConnected) return;
    // 같은 기록 · 같은 너비면 다시 그리지 않음 (1분마다는 새로: 시간축)
    const ck = [want, box.clientWidth, r.target || '', Math.floor(Date.now() / 60000), document.documentElement.className, document.documentElement.dataset.theme || '', document.body.className.replace('plt-dragging-on', '')].join('|');
    if (!fresh && box._ck === ck) return;
    box._ck = ck;
    const P = S.pts, pts = P.pts || [];
    const seen = pts.filter((p) => p[1] != null).map((p) => p[1]);
    const miss = pts.length - seen.length;
    const stat = pts.length ? `${seen.length ? `${Math.min(...seen)}~${Math.max(...seen)}위 · 평균 ${(seen.reduce((a, b) => a + b, 0) / seen.length).toFixed(1)}위 · ` : ''}확인 ${pts.length}번${miss ? ` · 미노출 ${miss}번` : ''}` : '이 기간에 확인 기록이 없어요';
    box.innerHTML = `<div class="plt-ch-h"><b>${e2(r.kw)} · ${DEVN[dev]}</b><span class="muted">${stat}</span>
      <div class="seg plt-seg">${RANGES.map(([v, n]) => `<button type="button" data-rg="${v}" class="${S.range === v ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="plt-svgw"><svg class="plt-svg" height="240"></svg><div class="plt-tip hidden"></div></div>
      <div class="muted plt-foot">로그아웃 화면 기준 · 확인할 때마다 1번 검색한 값이라 조금씩 흔들려요 · 아래 회색 점 = 미노출 · 세로선 = 입찰가 기록${P.previousCount ? `<br>이전 추적 기준의 순위 ${n0(P.previousCount)}건은 ‘확인 기록’ 내려받기에서 볼 수 있어요.` : ''}</div>`;
    $$('[data-rg]', box).forEach((b) => (b.onclick = () => { S.range = b.dataset.rg; localStorage.setItem('pltRange', S.range); chart(cur()); }));
    paint(box, r, dev, P, t);
  }
  function paint(box, r, dev, P, t) {
    const svg = $('.plt-svg', box), tip = $('.plt-tip', box);
    const W = svg.clientWidth || 800, H = 240, L = 44, R = 12, TP = 12, B = 24;
    const pts = P.pts || [], bids = P.bids || [];
    if (!pts.length) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="plt-ax">확인 기록이 쌓이면 여기에 순위 흐름이 그려져요</text>`; return; }
    const now = Date.now();
    let a = P.from, z = Math.max(now, pts.at(-1)[0]);
    if (S.range !== '1h' && S.range !== '3h') a = Math.max(P.from, Math.min(pts[0][0], ...bids.map((b) => b.at)) - 5 * 60000);
    if (z - a < 10 * 60000) a = z - 10 * 60000;
    const maxR = Math.max(...pts.map((p) => p[1] || 0));
    const top = Math.max(MAXN[dev], maxR) + (maxR > MAXN[dev] ? 1 : 0);
    const x = (tm) => L + ((tm - a) / (z - a)) * (W - L - R), y = (v) => TP + ((v - 1) / Math.max(1, top - 1)) * (H - TP - B - 10);
    let g = '';
    if (top > MAXN[dev]) g += `<rect x="${L}" y="${y(MAXN[dev] + 0.5)}" width="${W - L - R}" height="${y(top) - y(MAXN[dev] + 0.5) + 4}" class="plt-out"/><text x="${W - R - 4}" y="${y(MAXN[dev] + 0.5) + 13}" text-anchor="end" class="plt-ax">통합검색 밖 (광고 더보기)</text>`;
    const ticks = [...new Set([1, Math.round(MAXN[dev] / 2), MAXN[dev], top > MAXN[dev] + 1 ? top : null].filter(Boolean))];
    for (const v of ticks) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="plt-grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="plt-ax">${v}위</text>`;
    // 시간 눈금
    const span = z - a, steps = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080].map((m) => m * 60000);
    const step = steps.find((s) => span / s <= 7) || steps.at(-1);
    const off = new Date().getTimezoneOffset() * 60000;
    for (let tm = Math.ceil((a - off) / step) * step + off; tm <= z; tm += step) {
      const d = new Date(tm), lab = step >= 86400000 || (d.getHours() === 0 && d.getMinutes() === 0 && span > 86400000) ? `${d.getMonth() + 1}/${d.getDate()}` : clock(tm);
      g += `<text x="${x(tm)}" y="${H - 6}" text-anchor="middle" class="plt-ax">${lab}</text>`;
    }
    if (r.target) g += `<line x1="${L}" x2="${W - R}" y1="${y(r.target)}" y2="${y(r.target)}" class="plt-target"/><text x="${L + 4}" y="${y(r.target) - 4}" class="plt-target-t">목표 ${r.target}위</text>`;
    for (const b of bids) {
      const bx = x(b.at);
      g += `<line x1="${bx}" x2="${bx}" y1="${TP}" y2="${H - B}" class="plt-bidl"/><text x="${Math.min(bx + 5, W - 120)}" y="${H - B - 8}" class="plt-bidt">입찰 ${b.bid == null ? '' : n0(b.bid) + '원'}${b.note ? ' · ' + e2(b.note.slice(0, 16)) : ''}</text>`;
      if (r.target) { const hitP = pts.find((p) => p[0] >= b.at && p[1] != null && p[1] <= r.target); if (hitP) g += `<text x="${Math.min(bx + 5, W - 120)}" y="${H - B - 22}" class="plt-bidt2">${dur(hitP[0] - b.at)} 뒤 목표 도달</text>`; }
    }
    // 선: 미노출이거나 기록이 오래 비면 끊음
    const brk = Math.max(3, (t.interval || 5) * 2.5) * 60000;
    let d = '', pen = false, prevT = 0, dots = '';
    for (const [tm, v] of pts) {
      if (v == null) { pen = false; dots += `<circle cx="${x(tm)}" cy="${H - B - 3}" r="2.2" class="plt-miss"/>`; prevT = tm; continue; }
      if (pen && tm - prevT > brk) pen = false;
      d += (pen ? 'L' : 'M') + x(tm).toFixed(1) + ' ' + y(v).toFixed(1); pen = true; prevT = tm;
    }
    g += `<path d="${d}" class="plt-line"/>${dots}`;
    const lastP = [...pts].reverse().find((p) => p[1] != null);
    if (lastP) g += `<circle cx="${x(lastP[0])}" cy="${y(lastP[1])}" r="3.5" class="plt-last"/>`;
    if (pts.length < 200) for (const [tm, v] of pts) if (v != null) g += `<circle cx="${x(tm)}" cy="${y(v)}" r="1.8" class="plt-pt"/>`;
    g += `<line class="plt-cx" y1="${TP}" y2="${H - B}" visibility="hidden"/><rect class="plt-hit" x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"/>`;
    svg.innerHTML = g;
    const cx = $('.plt-cx', svg);
    $('.plt-hit', svg).onmousemove = (e) => {
      const bx = svg.getBoundingClientRect(), tm = a + ((e.clientX - bx.left - L) / (W - L - R)) * (z - a);
      let best = pts[0]; for (const p of pts) if (Math.abs(p[0] - tm) < Math.abs(best[0] - tm)) best = p;
      cx.setAttribute('x1', x(best[0])); cx.setAttribute('x2', x(best[0])); cx.setAttribute('visibility', 'visible');
      tip.classList.remove('hidden'); tip.innerHTML = `${dayClock(best[0])} · <b>${rankText(best[1], dev)}</b>`;
      tip.style.left = Math.min(W - 150, x(best[0]) + 10) + 'px'; tip.style.top = (best[1] == null ? H - B - 30 : y(best[1]) + 8) + 'px';
    };
    $('.plt-hit', svg).onmouseleave = () => { tip.classList.add('hidden'); cx.setAttribute('visibility', 'hidden'); };
  }

  // ---------------------------------------------------------------- 동작
  async function removeTracker(t) {
    if (!S.list.some(item=>item.id===t.id))return;
    if (!(await uiConfirm('‘'+t.name+'’ 추적을 지울까요?\n확인 기록과 입찰가 기록도 같이 지워져요.'))) return;
    if (!S.list.some(item=>item.id===t.id))return;
    try { await api('/api/pl/track/delete', { id: t.id }); toast('지웠어요', 'ok'); if (S.sel === t.id) { select(''); draw(); } } catch (e) { toast(e.message, 'warn'); }
    refresh(true);
  }
  window.ContextActions?.register('.plt-chips [data-tid]',el=>{
    const t=S.list.find(x=>x.id===el.dataset.tid);
    return t ? [{label:'이 순위 추적 삭제',run:()=>removeTracker(t)}] : [];
  });
  function paintTabPicks() {
    const all = $('#pltTabAll', S.root), count = $('#pltTabCount', S.root);
    if (!all || !count) return;
    const picked = S.list.filter(t => S.tabPick.has(t.id));
    all.checked = !!picked.length && picked.length === S.list.length;
    all.indeterminate = !!picked.length && !all.checked; all.disabled = S.tabBusy;
    const message = S.tabBusy ? '처리 중…' : picked.length ? '선택 ' + picked.length + '개' : '';
    if (count.textContent !== message) count.textContent = message;
    for (const input of $$('[data-tab-pick]', S.root)) {
      input.checked = S.tabPick.has(input.dataset.tabPick); input.disabled = S.tabBusy;
      input.closest('.plt-tab').classList.toggle('picked', input.checked);
    }
    for (const b of $$('[data-tab-action]', S.root)) {
      b.disabled = S.tabBusy || !picked.some(t => b.dataset.tabAction === 'delete' || t.on !== (b.dataset.tabAction === 'start'));
    }
  }
  async function manageTabs(action) {
    const allPicked = S.list.filter(t => S.tabPick.has(t.id));
    const picked = action==='start' ? allPicked.filter(t=>!t.groupOnly) : allPicked;
    if (S.tabBusy || !allPicked.length) return;
    if (!picked.length) return toast('저장된 그룹은 [그룹으로 빠른 추적]에서 키워드를 넣어 시작해 주세요.','warn');
    S.tabBusy = true; paintTabPicks();
    try {
      if (action === 'delete' && !(await uiConfirm(
        '선택한 추적 ' + picked.length + '개를 삭제할까요?\n순위 확인과 입찰가 기록도 같이 지워져요.\n\n' + picked.map(t => '• ' + t.name).join('\n'),
        { ok: '선택한 추적 삭제' }
      ))) return;
      if (action === 'start') {
        const p = await api('/api/pl/track/load', { ids: picked.map(t => t.id) });
        const { active, added, combined, gapMs } = p;
        if (!added.trackers) return toast('선택한 추적은 이미 켜져 있어요.', 'ok');
        if (p.protected) return toast('검색 보호로 쉬고 있어요. 대기가 끝나거나 [검색 재개]로 확인한 뒤 시작해 주세요.', 'warn');
        const n = combined.pc + combined.mo, extra = added.pc + added.mo;
        const one = dur(n * gapMs), more = dur((combined.pc + combined.mo * 4) * gapMs);
        const warning = combined.perMinute > 60000 / gapMs ? '\n\n이대로 동시에 돌리면 설정 간격을 지키기 어려워요. 확인 간격을 늘리거나 지금 시작할 추적을 줄이는 게 좋아요.' : '';
        const span = n ? `\n한 바퀴 약 ${one}${combined.mo ? ' (모바일에서 4페이지씩 읽는 경우 ' + more + ')' : ''}. 응답 지연과 재시도는 제외한 값이에요.` : '';
        if (!(await uiConfirm(
          `추적 ${added.trackers}개를 시작할까요?\n이미 켜진 추적 ${active.trackers}개 + 새로 시작 ${added.trackers}개(${n0(extra)}개 행)\n추적 시간이 겹칠 때 PC ${n0(combined.pc)}개 · 모바일 ${n0(combined.mo)}개 = 총 ${n0(n)}개 행${span}${warning}\n\n이 안내는 네이버가 공개한 허용량이 아니에요.`,
          { ok: '일괄 시작', danger: false, focusCancel: true }
        ))) return;
      }
      const j = await api('/api/pl/track/batch', { action, ids: picked.map(t => t.id) });
      const word = { start: '시작', stop: '멈춤', delete: '삭제' }[action];
      if (action === 'delete') {
        for (const id of j.changed) S.tabPick.delete(id);
        if (j.changed.includes(S.sel)) select('');
      }
      toast(word + ' ' + j.changed.length + '개' + (j.unchanged.length ? ' · 이미 같은 상태 ' + j.unchanged.length + '개' : '') +
        (j.failed.length ? ' · 실패 ' + j.failed.length + '개 (' + j.failed.map(f => picked.find(t => t.id === f.id)?.name).join(', ') + ')' : ''), j.failed.length ? 'warn' : 'ok');
      await refresh(true);
    } catch (e) { toast(e.message, 'warn'); await refresh(true); }
    finally { S.tabBusy = false; if (S.root) paintTabPicks(); }
  }
  function bindChips() {
    const checks = $$('[data-tab-pick]', S.root);
    const checkOf = id => checks.find(c => c.dataset.tabPick === id);
    for (const c of checks) c.onchange = () => {
      if (c.checked) S.tabPick.add(c.dataset.tabPick); else S.tabPick.delete(c.dataset.tabPick);
      paintTabPicks();
    };
    const all = $('#pltTabAll', S.root);
    if (all) all.onchange = () => {
      if (all.checked) for (const t of S.list) S.tabPick.add(t.id); else S.tabPick.clear();
      window.__SHIFTCHECK?.reset(); paintTabPicks();
    };
    for (const b of $$('[data-tab-action]', S.root)) b.onclick = () => manageTabs(b.dataset.tabAction);
    for (const b of $$('[data-tid]', S.root)) b.onclick = e => {
      const id = b.dataset.tid, c = checkOf(id), shift = window.__SHIFTCHECK;
      if (e?.shiftKey || e?.ctrlKey || e?.metaKey) {
        if (S.tabBusy || !c) return;
        if (e.shiftKey && !shift?.matches(c)) shift?.anchor(checkOf(S.sel));
        if (shift) shift.toggle(c, e.shiftKey); else c.click();
        return;
      }
      shift?.anchor(c);
      if (S.sel === id && cur()) return;
      select(id); draw(); refresh(true);
    };
    const nb = $('#pltNew', S.root); if (nb) nb.onclick = () => openForm();
    paintTabPicks();
  }
  function bindHead() {
    const t = cur(); if (!t || !S.root) return;
    const find = $('#pltFind', S.root); if (find) find.onclick = S.openFinder;
    const on = $('#pltOn', S.root);
    if (on) on.onclick = async () => {
      try { await api('/api/pl/track/' + (t.on ? 'stop' : 'start'), { id: t.id }); toast(t.on ? '추적을 멈췄어요' : '추적을 시작했어요. 첫 확인을 바로 해요', 'ok'); } catch (e) { toast(e.message, 'warn'); }
      refresh(true);
    };
    const now = $('#pltNow', S.root);
    if (now) now.onclick = async () => { try { const j = await api('/api/pl/track/now', { id: t.id }); toast(j.inRound ? '지금 확인 중이에요' : '지금 확인할게요', 'ok'); } catch (e) { toast(e.message, 'warn'); } setTimeout(() => refresh(true), 1500); };
    const add = $('#pltAdd', S.root); if (add) add.onclick = () => addKeywordsDialog(t);
    const quick = $('#pltQuick', S.root); if (quick) quick.onclick = () => quickTrackDialog(t);
    const quickSource = $('#pltQuickSource', S.root);
    if (quickSource) quickSource.onclick = () => { select(t.quickFrom); S.row=''; S.ptsKey=''; refresh(true); };
    const ed = $('#pltEdit', S.root); if (ed) ed.onclick = () => openForm(t);
    const xl = $('#pltXlsx', S.root); if (xl) xl.onclick = () => xlsxDialog(t);
    const draft = $('#pltBidDraft', S.root); if (draft) draft.onclick = () => bidDraftDialog(t);
    const del = $('#pltDel', S.root);
    if (del) del.onclick = () => removeTracker(t);
    const nf = $('#pltNotify', S.root);
    if (nf) nf.onchange = async () => {
      if (nf.checked) await askPermission();
      try { await api('/api/pl/track/notify', { id: t.id, on: nf.checked }); t.notify = nf.checked; } catch (e) { toast(e.message, 'warn'); }
    };
  }
  // ▲▼ 버튼 · ↑↓ 키 (▲/↑ = 1위 쪽)
  function bindSteps(root, onStep) {
    $$('.plt-step', root).forEach((sp) => {
      const inp = sp.querySelector('input');
      const bump = (d) => {
        const c = parseInt(inp.value, 10);
        const v = Math.max(1, Math.min(25, Number.isNaN(c) ? (+inp.dataset.start || 3) : c + d));
        inp.value = v; S.hold = Date.now() + 2500;
        onStep?.(inp);
      };
      sp.querySelectorAll('[data-st]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); bump(+b.dataset.st); }));
      inp.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp') { e.preventDefault(); bump(-1); } else if (e.key === 'ArrowDown') { e.preventDefault(); bump(1); } else if (e.key === 'Enter') inp.blur(); });
      inp.addEventListener('input', () => { inp.value = inp.value.replace(/[^\d]/g, '').slice(0, 2); });
    });
  }
  async function bulk(t, rows, body, msg) {
    if (!t || !rows.length) return;
    try {
      const j = await api('/api/pl/track/bulk', { id: t.id, rows: rows.map(({ key, dev }) => ({ key, dev })), ...body });
      toast(j.warning || msg(j), j.warning || (j.skipped?.length && !j.bids) ? 'warn' : 'ok', 7000);
      if (S.sel === t.id) { S.ptsKey = ''; await refresh(true); }
      return j;
    } catch (e) { toast(e.message, 'warn'); if (S.sel === t.id) await refresh(true); }
  }
  async function removePickedKeywords(t,rows) {
    const selected=new Map(rows.map(r=>[r.key,r.kw]));
    if(!selected.size||S.removingKeys)return;
    S.removingKeys=true;
    try{
      const words=[...selected.values()], label=words.slice(0,8).join(', ')+(words.length>8?' 외 '+(words.length-8)+'개':'');
      const last=selected.size===t.items.length;
      if(!(await uiConfirm(`선택한 키워드 ${words.length}개를 이 추적에서 뺄까요?\n${label}\nPC와 모바일에서 모두 빠지고 기존 기록은 남아요.${last?' 마지막 키워드를 빼면 추적을 멈춰요.':''}`,{ok:'키워드 빼기',focusCancel:true})))return;
      if(S.sel!==t.id)return;
      const j=await api('/api/pl/track/remove-keywords',{id:t.id,keys:[...selected.keys()],baseCreative:t.creativeRevision,baseRawVersion:t.creativeRawVersion});
      toast(`키워드 ${j.removed}개를 뺐어요. 기존 기록은 그대로예요.${j.stopped?' 이 추적을 멈췄어요.':''}`,'ok');
      if(S.sel===t.id){S.ptsKey='';await refresh(true);}
    }catch(e){toast(e.message,'warn');if(S.sel===t.id)await refresh(true);}
    finally{S.removingKeys=false;}
  }
  // 표 동작: 줄을 바꿔 끼워도 다시 붙일 수 있게 나눔 · 누를 때의 추적(cur)을 씀
  // 목표 순위 (줄마다): 화살표는 멈춘 뒤 0.7초에 저장, 직접 쓰면 칸을 벗어날 때 저장
  async function saveTarget(inp, id) {
    clearTimeout(inp._t);
    const v = inp.value.trim();
    if (!id || v === (inp.dataset.saved ?? inp.defaultValue)) return;
    inp.dataset.saved = v;
    try { await api('/api/pl/track/target', { id, key: inp.dataset.tg, dev: inp.dataset.dev, value: v }); toast(v ? `목표 ${v}위로 정했어요` : '목표를 지웠어요', 'ok'); if (S.sel === id) S.ptsKey = ''; }
    catch (e) { toast(e.message, 'warn'); }
    if (S.sel === id) { S.hold = Date.now() + 600; setTimeout(() => refresh(true), 700); }
  }
  function bindThead() {
    // 보이는 행만 전체 선택·해제. 다른 보기의 선택은 보존.
    const all = $('#pltAll', S.root);
    if (all) {
      all.indeterminate = all.dataset.partial === 'true';
      all.onchange = () => {
        for (const r of tableRows(cur())) all.checked ? S.pick.add(rowId(r)) : S.pick.delete(rowId(r));
        draw();
      };
    }
    // 평균 입찰가 볼 순위
    const pn = $('#pltPosN', S.root);
    if (pn) { pn.onclick = (e) => e.stopPropagation(); pn.onchange = () => { S.posN = pn.value; localStorage.setItem('pltPosN', S.posN); pn.blur(); draw(); }; }
  }
  function bindBulk() {
    const pr = $('#pltPosRe', S.root);
    if (pr) pr.onclick = async () => { const t = cur(); pr.disabled = true; try { await api('/api/pl/track/posbids', { id: t.id }); toast('순위별 평균 입찰가를 새로 받았어요', 'ok'); } catch (e) { toast(e.message, 'warn'); } refresh(true); };
    // 일괄 적용 줄
    const bar = $('#pltBulk', S.root);
    if (!bar) return;
    bindSteps(bar);
    const mode = $('#pbkMode', bar);
    const showMode = () => { $('#pbkRank', bar).classList.toggle('hidden', mode.value !== 'rank'); $('#pbkWon', bar).classList.toggle('hidden', mode.value !== 'fixed'); };
    mode.onchange = showMode; showMode();
    $('#pbkClr', bar).onclick = () => { for (const r of pickedRows(cur())) S.pick.delete(rowId(r)); draw(); };
    $('#pbkRemove', bar).onclick = () => {const t=cur();if(t)removePickedKeywords(t,pickedRows(t));};
    $('#pbkT', bar).onclick = () => {
      const t = cur(), rows = pickedRows(t), target = {};
      $$('[data-bk]', bar).forEach((inp) => { if (inp.value.trim()) target[inp.dataset.bk] = inp.value.trim(); });
      if (!Object.keys(target).length) return toast('목표 순위를 넣어 주세요 (▲▼ 또는 숫자)', 'warn');
      bulk(t, rows, { target }, (j) => `선택한 ${j.target}개 행의 목표 순위를 바꿨어요`);
    };
    $('#pbkB', bar).onclick = async () => {
      const t = cur(), rows = pickedRows(t), m = mode.value, rank = $('#pbkRank', bar).value, value = $('#pbkWon', bar).value.trim();
      if (!rows.length) return;
      if (m === 'fixed' && !value) return toast('입찰가를 넣어 주세요', 'warn');
      const what = m === 'target' ? '각 행 목표 순위의 평균 입찰가' : m === 'rank' ? rank + '위 평균 입찰가' : n0(value) + '원';
      const counts = t.devices.map(d => [DEVN[d], rows.filter(r => r.dev === d).length]).filter(([,n]) => n).map(([nm,n]) => nm + ' ' + n + '개').join(' · ');
      if (!(await uiConfirm(`${t.name} · 선택한 ${counts}에 ${what}를 입찰가 기록으로 남길까요?\n이 화면은 네이버 광고 계정의 실제 입찰가를 바꾸지 않아요.`, { ok: '기록', danger: false }))) return;
      bulk(t, rows, { bid: { mode: m, rank, value, focus: true } }, (j) => `${j.bids}개 기록했어요${j.skipped.length ? ` · ${j.skipped.length}개 건너뜀 (${j.skipped.slice(0, 3).join(', ')}${j.skipped.length > 3 ? ' …' : ''})` : ''}${j.focus === 'focus' ? ' · 선택한 기기만 20분 동안 1분마다 확인해요' : j.focus === 'once' ? ' · 선택한 기기만 한 번 더 확인해요' : ''}`);
    };
    const set = on => { const t = cur(); return bulk(t, pickedRows(t), { on }, j => j.skipped.length ? (j.on ? '추적을 켰어요: '+j.on+'행 · ' : '')+'검수 제외 '+j.skipped.length+'행은 설정에서 다시 검증해 주세요.' : j.on ? '선택한 '+j.on+'개 행의 추적을 '+(on?'켰어요':'껐어요') : '이미 같은 상태예요'); };
    $('#pbkOn', bar).onclick = () => set(true);
    $('#pbkOff', bar).onclick = () => set(false);
  }
  async function copyKeyword(button) {
    const keyword = button.textContent;
    try {
      await navigator.clipboard.writeText(keyword);
      toast('‘'+keyword+'’ 복사했어요', 'ok', 1800);
    } catch { toast('복사하지 못했어요. 브라우저의 클립보드 권한을 확인해 주세요.', 'warn'); }
  }
  function bindRows(trs) {
    const id = cur()?.id;
    for (const tr of trs) {
      const kw = tr.querySelector('.plt-kw-copy');
      if (kw) kw.onclick = () => copyKeyword(kw);
      // 키워드 버튼 외의 줄을 누르면 아래 그래프
      tr.onclick = (e) => {
        if (e.target.closest('input,button,select,label,.plt-grip') || Date.now() - (S.dragEnd || 0) < 300) return;
        S.row = tr.dataset.row; S.ptsKey = '';
        $$('tr[data-row]', S.root).forEach((x) => x.classList.toggle('sel', x.dataset.row === S.row));
        chart(cur());
      };
      bindSteps(tr, (inp) => { clearTimeout(inp._t); inp._t = setTimeout(() => saveTarget(inp, id), 700); });
      const tg = tr.querySelector('[data-tg]');
      if (tg) tg.onchange = () => saveTarget(tg, id);
      // 체크: Shift로 여러 줄을 한 번에 체크해도 한 번만 다시 그림
      const pk = tr.querySelector('[data-pick]');
      if (pk) pk.onchange = () => { if (pk.checked) S.pick.add(pk.dataset.pick); else S.pick.delete(pk.dataset.pick); clearTimeout(S.pickT); S.pickT = setTimeout(() => draw(), 0); };
      // 행의 기기만 추적 켜기/끄기. 이 행을 저장하는 동안만 스위치를 잠금.
      const sw = tr.querySelector('[data-onkey]');
      if (sw) sw.onchange = async () => {
        const t = cur(), { onkey: key, dev } = sw.dataset, on = sw.checked;
        if (!t || t.id !== id) return;
        const lock = switchId(t, tr.dataset.row);
        if (S.switches.has(lock)) return;
        S.switches.set(lock, on); sw.disabled = true;
        try {
          await api('/api/pl/track/bulk', { id, rows: [{ key, dev }], on });
          toast(`'${kw?.textContent || key}' · ${DEVN[dev]} 추적을 ${on ? '켰어요' : '껐어요'}`, 'ok');
        } catch (e) { sw.checked = !on; toast(e.message, 'warn'); }
        finally {
          S.switches.delete(lock); sw.disabled = false;
          if (S.sel === id) await refresh(true);
        }
      };
      const bd = tr.querySelector('[data-bid]');
      if (bd) bd.onclick = () => bidDialog(cur(), bd.dataset.bid, bd.dataset.dev);
      const gr = tr.querySelector('.plt-grip');
      if (gr) gr.onpointerdown = (e) => startDrag(e, tr);
    }
  }
  function bindTable() {
    bindThead(); bindBulk();
    bindRows($$('table.plt tbody tr', S.root));
  }
  // ⠿ 끌어서 줄 순서 바꾸기 (키워드 단위 · PC·모바일 줄은 같이). 체크한 키워드를 끌면 체크한 것 모두 같이
  function startDrag(e, tr) {
    if (e.button !== 0 || !tr.isConnected || S.drag) return;
    e.preventDefault(); e.stopPropagation();
    const t = cur(), tbody = tr.parentElement, wrap = tbody.closest('.plt-tbl'), head = wrap.querySelector('thead');
    const all = () => [...tbody.rows];
    const order = [...new Set(all().map((x) => x.dataset.key))];
    const key = tr.dataset.key;
    const pickedKeys = new Set(pickedRows(t).map(r => r.key));
    const moving = pickedKeys.has(key) && pickedKeys.size > 1 ? order.filter(k => pickedKeys.has(k)) : [key];
    const mv = new Set(moving);
    S.drag = true;
    document.body.classList.add('plt-dragging-on');
    all().forEach((x) => x.classList.toggle('plt-mv', mv.has(x.dataset.key)));
    let drop = null, y = e.clientY, raf = 0;
    const clear = () => all().forEach((x) => x.classList.remove('plt-drop-b', 'plt-drop-a'));
    const mark = () => {
      clear(); drop = null;
      const wb = wrap.getBoundingClientRect(), top = head.getBoundingClientRect().bottom;
      const yy = Math.max(top + 1, Math.min(wb.bottom - 1, y));
      const groups = [];
      for (const x of all()) {
        const rc = x.getBoundingClientRect(), g = groups.at(-1);
        if (g && g.key === x.dataset.key) { g.bottom = rc.bottom; g.rows.push(x); } else groups.push({ key: x.dataset.key, top: rc.top, bottom: rc.bottom, rows: [x] });
      }
      let g = groups.find((q) => yy >= q.top && yy <= q.bottom), after = false;
      if (g) after = yy > (g.top + g.bottom) / 2;
      else if (groups.length && yy > groups.at(-1).bottom) { g = groups.at(-1); after = true; }
      if (!g || mv.has(g.key)) return;
      drop = { key: g.key, after };
      (after ? g.rows.at(-1) : g.rows[0]).classList.add(after ? 'plt-drop-a' : 'plt-drop-b');
    };
    // 표 위·아래 끝에 가까우면 저절로 넘김
    const loop = () => {
      const wb = wrap.getBoundingClientRect(), top = head.getBoundingClientRect().bottom, edge = 28;
      let d = 0;
      if (y < top + edge) d = -Math.min(18, Math.ceil((top + edge - y) / 3));
      else if (y > wb.bottom - edge) d = Math.min(18, Math.ceil((y - (wb.bottom - edge)) / 3));
      if (d) { const was = wrap.scrollTop; wrap.scrollTop += d; if (wrap.scrollTop !== was) mark(); }
      raf = requestAnimationFrame(loop);
    };
    const move = (ev) => { y = ev.clientY; mark(); };
    const end = (ev) => {
      cancelAnimationFrame(raf);
      removeEventListener('pointermove', move, true); removeEventListener('pointerup', end, true); removeEventListener('pointercancel', end, true); removeEventListener('keydown', esc, true);
      document.body.classList.remove('plt-dragging-on');
      clear(); all().forEach((x) => x.classList.remove('plt-mv'));
      S.drag = false; S.dragEnd = Date.now();
      if (!drop || ev === 'cancel' || ev?.type === 'pointercancel') return;
      const rest = order.filter((k) => !mv.has(k));
      const at = rest.indexOf(drop.key) + (drop.after ? 1 : 0);
      const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
      if (next.join('\n') !== order.join('\n')) {
        // 서버 순서는 공통이지만 보이지 않는 키워드가 있다면 그 자리는 유지.
        const shown = new Set(order); let i = 0;
        reorder(t, t.items.map(it => shown.has(it.key) ? next[i++] : it.key));
      }
    };
    const esc = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); drop = null; end('cancel'); } };
    addEventListener('pointermove', move, true); addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true); addEventListener('keydown', esc, true);
    raf = requestAnimationFrame(loop);
    mark();
  }
  // 화면에서 먼저 옮기고 서버에 순서 저장 (그사이 받은 예전 순서 응답은 버림)
  async function reorder(t, keys) {
    S.ver = (S.ver || 0) + 1;
    const pos = new Map(keys.map((k, i) => [k, i])), by = (k) => pos.get(k) ?? 1e9;
    const tb = S.root?.querySelector('table.plt tbody');
    if (tb) [...tb.rows].sort((a, b) => by(a.dataset.key) - by(b.dataset.key)).forEach((x) => tb.appendChild(x));
    t.items.sort((a, b) => by(a.key) - by(b.key));
    t.rows.sort((a, b) => by(a.key) - by(b.key));
    if (tb) tb._sig = sigOf(tableRows(t));
    try { await api('/api/pl/track/order', { id: t.id, keys }); toast('순서를 바꿨어요', 'ok', 1800); }
    catch (e) { toast(e.message, 'warn'); S.ver++; }
    refresh(true);
  }
  // 엑셀 내려받기: 입찰 조정 현황(사용자 양식) / 확인 기록 전체
  function quickTrackDialog(t) { keywordDialog(t,true); }
  function addKeywordsDialog(t) { keywordDialog(t,false); }
  function keywordDialog(t,start) {
    const picker=t.matchMode==='creative'&&!!t.creativeRawVersion;
    const title=start?'그룹으로 빠른 추적':'키워드 추가', action=start?'추적 시작':'추가';
    const dlg=document.createElement('dialog');
    dlg.className='pl-modal plt-add-dialog';
    dlg.setAttribute('aria-labelledby','pltKeyTitle');
    dlg.innerHTML=`<form class="cfm">
      <h2 id="pltKeyTitle">${title}</h2>
      <p><b>${e2(t.name)}</b><br><span class="muted">${t.devices.map(d=>DEVN[d]).join(' / ')} / ${t.interval}분 간격</span></p>
      <label class="plt-f">${start?'추적할 키워드':'추가할 키워드'}
        <textarea class="inp" data-key-text rows="4" aria-describedby="pltKeyHelp" placeholder="한 줄에 키워드 하나씩" required autofocus></textarea>
      </label>
      ${picker?`<details data-key-picker class="plt-key-picker"><summary>저장된 RAW 목록에서 선택</summary><label class="plt-f">RAW 키워드 검색 <input type="search" class="inp" data-key-filter placeholder="키워드 검색" autocomplete="off"></label><p class="muted" role="status" data-key-list-status></p><div data-key-list class="plt-key-list" role="group" aria-label="RAW 키워드 선택"></div><div class="plt-key-pages"><button type="button" class="btn sm" data-key-prev disabled>이전</button><button type="button" class="btn sm" data-key-next disabled>다음</button></div></details>`:''}
      <p id="pltKeyHelp" class="muted">${start?'선택하거나 입력한 키워드만 새 탭에서 추적해요. 기존 추적과 기록은 그대로예요.':'추적 중이면 다음 확인 회차부터 반영돼요. 기존 설정과 기록은 그대로예요.'}${picker?' 저장된 RAW에서 소재와 키워드를 확인해요.':t.matchMode==='creative'?' 먼저 설정에서 소재 ID와 RAW를 저장해 주세요.':''}</p>
      <div class="plt-est" data-key-est role="status" hidden></div>
      <p class="plt-add-error" role="alert" hidden></p>
      <div class="cfm-btns"><button type="button" class="btn" data-cancel>취소</button><button type="submit" class="btn pri">${action}</button></div>
    </form>`;
    document.body.appendChild(dlg);
    const form=$('form',dlg), text=$('[data-key-text]',dlg), error=$('[role=alert]',dlg), estimate=$('[data-key-est]',dlg);
    const cancel=$('[data-cancel]',dlg), submit=$('button[type=submit]',dlg), expected={baseCreative:t.creativeRevision,baseRawVersion:t.creativeRawVersion};
    const existing=new Set(start?[]:t.items.map(i=>i.key)), active=start?0:t.rows.filter(r=>r.on).length;
    const entries=()=>text.value.split(/[,\r\n]+/).map(kw=>kw.trim()).filter(Boolean);
    let pending=false, syncPicker=()=>{}, cleanup=()=>{};
    text.addEventListener('input',()=>{
      const keys=new Set(entries().map(keyOf).filter(k=>k&&!existing.has(k)));
      const pairs=active+keys.size*t.devices.length, load=roundEstimate(pairs,t.interval,t.sched);
      estimate.hidden=!keys.size;
      estimate.innerHTML=keys.size+'개 '+(start?'추적':'추가')+' / 한 바퀴 '+pairs.toLocaleString('ko-KR')+'번 검색 (약 '+dur(load.ms)+')'+warningHTML(load.warnings);
      syncPicker();
    });
    if(picker){
      const panel=$('[data-key-picker]',dlg), filter=$('[data-key-filter]',dlg), region=$('[data-key-list]',dlg), status=$('[data-key-list-status]',dlg);
      const prev=$('[data-key-prev]',dlg), next=$('[data-key-next]',dlg);
      let timer, controller, page=0, pages=0, loading=false;
      const buttons=()=>{prev.disabled=pending||loading||page<=0;next.disabled=pending||loading||page+1>=pages;};
      syncPicker=()=>{
        const keys=new Set(entries().map(keyOf));
        for(const box of $$('input[type=checkbox]',region)){box.checked=keys.has(keyOf(box.value));box.disabled=pending;}
        buttons();
      };
      async function load(to){
        if(pending||!panel.open)return;
        controller?.abort();const run=new AbortController();controller=run;loading=true;buttons();
        status.textContent='저장된 RAW를 확인하는 중…';region.replaceChildren();
        const q=new URLSearchParams({id:t.id,mode:start?'start':'add',q:filter.value.trim(),page:to,...expected});
        try{
          const j=await api('/api/pl/track/keyword-options?'+q,null,run.signal);
          if(!dlg.isConnected||controller!==run)return;
          page=j.page;pages=j.pages;
          status.textContent=j.total?j.total.toLocaleString('ko-KR')+'개 / '+(page+1)+'쪽 / '+pages+'쪽. 선택한 키워드는 위 입력칸에 들어가요.':'선택할 키워드가 없어요.';
          for(const r of j.rows){
            const label=document.createElement('label');label.className='plt-key-option';
            if(r.reason){const info=document.createElement('span');info.className='muted';info.textContent=r.kw+' / '+r.reason;label.append(info);}
            else {const box=document.createElement('input');box.type='checkbox';box.value=r.kw;label.append(box,document.createTextNode(r.kw));
              box.onchange=()=>{const current=entries(), k=keyOf(r.kw);text.value=(box.checked?[...current.filter(w=>keyOf(w)!==k),r.kw]:current.filter(w=>keyOf(w)!==k)).join(String.fromCharCode(10));text.dispatchEvent(new Event('input'));};}
            region.append(label);
          }
        }catch(e){if(!run.signal.aborted)status.textContent=e.message;}
        finally{if(controller===run){loading=false;syncPicker();}}
      }
      prev.onclick=()=>load(page-1);next.onclick=()=>load(page+1);
      filter.addEventListener('input',()=>{controller?.abort();clearTimeout(timer);timer=setTimeout(()=>load(0),220);});
      panel.addEventListener('toggle',()=>{if(panel.open)load(0);else {controller?.abort();clearTimeout(timer);}});
      cleanup=()=>{clearTimeout(timer);controller?.abort();};
    }
    dlg.addEventListener('close',()=>{cleanup();dlg.remove();},{once:true});
    dlg.addEventListener('cancel',e=>{if(pending)e.preventDefault();});
    cancel.onclick=()=>dlg.close();
    form.onsubmit=async e=>{
      e.preventDefault();if(pending)return;
      pending=cancel.disabled=submit.disabled=text.readOnly=true;syncPicker();
      submit.textContent=picker?'RAW 확인 중…':'저장 중…';error.hidden=true;
      try{
        const j=await api('/api/pl/track/'+(start?'quick-start':'add-keywords'),{id:t.id,...expected,keywords:text.value});
        dlg.close();
        if(start){select(j.id);toast('키워드 '+j.keywords+'개 추적을 시작했어요.','ok');}
        else {toast(j.added?'키워드 '+j.added+'개를 추가했어요.'+(j.skipped?' 중복 '+j.skipped+'개는 기존 목록을 유지했어요.':''):'이미 있는 키워드예요.','ok');}
        if(start||S.sel===t.id){S.ptsKey='';await refresh(true);}
      }catch(e){error.textContent=e.message;error.hidden=false;text.focus();}
      finally{pending=cancel.disabled=submit.disabled=text.readOnly=false;syncPicker();submit.textContent=action;}
    };
    dlg.showModal();
  }

  function xlsxDialog(t) {
    let O = {}; try { O = JSON.parse(localStorage.getItem('pltRep') || '{}') || {}; } catch {}
    const kind0 = ['keys', 'cycles', 'raw'].includes(O.kind) ? O.kind : 'keys';
    const ymdL = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const today = ymdL(Date.now()), many = S.list.length > 1;
    const device = deviceView(t), scope = device === 'all' ? t.devices.map(d => DEVN[d]).join('·') : DEVN[device] + '만 (현재 보기)';
    const firstOf = who => ymdL(Math.min(...(who === 'all' ? S.list : [t]).map(x => x.createdAt || Date.now())));
    const rangeName = (RANGES.find(r => r[0] === S.range) || [0, '오늘'])[1];
    const dlg = document.createElement('dialog');
    dlg.className = 'pl-modal plt-download-dialog';
    dlg.setAttribute('aria-labelledby', 'pltDownloadTitle');
    const choices = [
      ['keys', '키워드만', '선택 기간 전체에서 중복 제거 · 한 줄에 키워드 하나'],
      ['cycles', '입찰 조정 현황 · 회차별 상세', '날짜·조정 회차, 입찰가와 순위 · 엑셀은 회차 시작에 색상 표시'],
      ['raw', '확인 기록', `확인할 때마다 한 줄 · ${e2(rangeName)} 범위 · 새 순위 기록에는 확인 회차 표시`],
    ];
    dlg.innerHTML = `<div class="cfm">
      <div class="cfm-msg"><b id="pltDownloadTitle">추적 기록 내려받기</b><div class="muted plt-download-scope">기기: ${e2(scope)}</div></div>
      <fieldset class="plt-download-kind"><legend>내려받을 내용</legend>${choices.map(([value, name, desc]) => `<label class="plt-rp"><input type="radio" name="prKind" value="${value}" ${kind0 === value ? 'checked autofocus' : ''}><span><b>${name}</b><br><span class="muted">${desc}</span></span></label>`).join('')}</fieldset>
      <div id="prOpts" class="plt-rp-opts">
        ${many ? `<label class="plt-f">추적 <select class="inp" id="prWho"><option value="one">이 추적만 (${e2(t.name)})</option><option value="all" ${O.who === 'all' ? 'selected' : ''}>모든 추적${device === 'all' ? ' ' + S.list.length + '개' : '에서 ' + DEVN[device] + '만'}</option></select></label>` : ''}
        <div class="plt-f">기간 <div class="plt-rp-d"><input type="date" class="inp" id="prFrom" aria-label="시작일" max="${today}"> ~ <input type="date" class="inp" id="prTo" aria-label="종료일" value="${today}" max="${today}">
          <button type="button" class="btn sm" data-q="today">오늘</button><button type="button" class="btn sm" data-q="7">최근 7일</button><button type="button" class="btn sm" data-q="all">처음부터</button></div></div>
        <label class="inl"><input type="checkbox" id="prAll" ${O.all === false ? '' : 'checked'}> 바꾸지 않은 키워드도 넣기</label>
        <p class="muted plt-rp-note" id="prNote"></p>
      </div>
      <p class="muted plt-rp-note" id="prRawNote" hidden>순위 기록이 남아 있는 기간만 받을 수 있어요 (최대 30일). 예전 기록의 확인 회차는 ‘미기록’으로 표시해요.</p>
      <p class="plt-download-status" id="prStatus" role="status" hidden></p>
      <div class="cfm-btns"><button type="button" class="btn" data-cancel>취소</button><button type="button" class="btn" data-format="txt">TXT</button><button type="button" class="btn pri" data-format="xlsx">엑셀</button></div>
    </div>`;
    document.body.appendChild(dlg);
    const who = () => $('#prWho', dlg)?.value || 'one';
    const kind = () => $('input[name=prKind]:checked', dlg).value;
    const from = $('#prFrom', dlg), to = $('#prTo', dlg), status = $('#prStatus', dlg);
    from.value = firstOf(who());
    const sync = () => {
      const mode = kind();
      $('.plt-download-scope', dlg).textContent = '기기: ' + (mode !== 'raw' && who() === 'all' && device === 'all' ? '전체 기기 (여러 추적)' : scope);
      $('#prOpts', dlg).hidden = mode === 'raw'; $('#prRawNote', dlg).hidden = mode !== 'raw';
      $('#prNote', dlg).textContent = mode === 'keys'
        ? '입찰가 기록이 있는 키워드를 넣어요. 위 옵션을 켜면 같은 기간에 순위를 확인한 미조정 키워드도 넣어요. 여러 추적을 골라도 같은 키워드는 한 번만 나와요.'
        : '날짜 회차는 기록이 있는 날의 순서, 조정 회차는 같은 입찰가 저장 작업의 순서예요. 예전 기록은 저장 시각이 같은 행을 묶고, 변경이 없는 행은 ‘확인만’으로 표시해요.';
      status.hidden = true;
    };
    $$('input[name=prKind]', dlg).forEach(r => r.onchange = sync); sync();
    const w = $('#prWho', dlg); if (w) w.onchange = () => { from.value = firstOf(who()); sync(); };
    $$('[data-q]', dlg).forEach(b => b.onclick = () => {
      const q = b.dataset.q; to.value = today;
      from.value = q === 'today' ? today : q === '7' ? ymdL(Date.now() - 6 * 86400000) : firstOf(who());
    });
    let pending;
    dlg.addEventListener('close', () => { pending?.abort(); dlg.remove(); }, { once: true });
    $('[data-cancel]', dlg).onclick = () => dlg.close();
    const ok = async format => {
      if (pending) return;
      const mode = kind(), all = $('#prAll', dlg).checked, prefs = { kind: mode, who: who(), all };
      const q = new URLSearchParams({ id: t.id, layout: mode === 'raw' ? 'rounds' : mode });
      if (device !== 'all') q.set('dev', device);
      if (format === 'txt') q.set('format', 'txt');
      if (mode === 'raw') q.set('range', S.range);
      else {
        if (!from.checkValidity() || !to.checkValidity()) return toast('오늘 이전의 날짜를 선택해 주세요.', 'warn');
        if (from.value && to.value && from.value > to.value) return toast('기간 시작이 끝보다 늦어요', 'warn');
        q.set('id', who() === 'all' ? 'all' : t.id);
        q.set('from', from.value); q.set('to', to.value); q.set('all', all ? '1' : '0');
      }
      const controller = pending = new AbortController();
      const controls = $$('input,select,button:not([data-cancel])', dlg), lock = controls.map(c => c.disabled);
      controls.forEach(c => c.disabled = true);
      status.hidden = false; status.classList.remove('fail'); status.textContent = '파일을 만드는 중이에요…';
      try {
        const r = await fetch(`/api/pl/track/${mode === 'raw' ? 'xlsx' : 'report'}?${q}`, { signal: controller.signal, cache: 'no-store' });
        if (!r.ok) { const j = await r.json().catch(() => null); throw new Error(j?.error || '파일을 만들지 못했어요.'); }
        const file = await r.blob();
        if (controller.signal.aborted || !dlg.open) return;
        if (mode === 'keys' && format === 'txt' && !file.size) throw new Error('선택한 범위에 내려받을 키워드가 없어요. 날짜나 포함 옵션을 확인해 주세요.');
        const a = document.createElement('a'), url = URL.createObjectURL(file);
        const named = /filename\*=UTF-8''([^;]+)/i.exec(r.headers.get('Content-Disposition') || '')?.[1];
        let name = `순위추적.${format}`;
        try { if (named) name = decodeURIComponent(named); } catch {}
        a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        localStorage.setItem('pltRep', JSON.stringify(prefs));
        dlg.close();
      } catch (e) {
        if (!controller.signal.aborted && dlg.open) { status.classList.add('fail'); status.textContent = e.message; }
      } finally { pending = null; controls.forEach((c,i) => c.disabled = lock[i]); }
    };
    $$('[data-format]', dlg).forEach(b => b.onclick = () => ok(b.dataset.format));
    dlg.showModal();
  }
  function bidDraftDialog(t) {
    const dlg = document.createElement('dialog');
    dlg.className = 'pl-modal plt-download-dialog'; dlg.setAttribute('aria-labelledby','pltBidDraftTitle');
    dlg.innerHTML = `<div class="cfm">
      <div class="cfm-msg"><b id="pltBidDraftTitle">입찰가 CSV 초안</b><div class="muted">${e2(t.name)}</div></div>
      <p class="muted">${t.groupOnly?'저장된 그룹에서 검증한 RAW 키워드':'이 추적에 저장된 키워드'}를 내보내요. 같은 키워드 ID는 한 번만 넣어요. 변경 입찰가는 전부 빈칸이며, 금액을 직접 넣기 전에는 업로드할 수 없어요.</p>
      <label class="plt-f">기기 범위 <select class="inp" data-draft-device>${t.devices.length>1?'<option value="">전체 기기</option>':''}${t.devices.map(d=>`<option value="${d}">${DEVN[d]}</option>`).join('')}</select></label>
      <div class="plt-download-status" data-draft-status role="status" style="white-space:pre-line"></div><div class="cfm-btns" data-draft-files></div>
      <div class="cfm-btns"><button type="button" class="btn" data-draft-close>닫기</button></div></div>`;
    document.body.appendChild(dlg);
    const scope = $('[data-draft-device]',dlg), status = $('[data-draft-status]',dlg), files = $('[data-draft-files]',dlg);
    scope.value = deviceView(t)==='all' ? (t.devices.length===1 ? t.devices[0] : '') : deviceView(t);
    let controller;
    const show = (message,fail=false) => { status.textContent=message; status.classList.toggle('fail',fail); };
    function dlButton(label,part,format,version) {
      const b = document.createElement('button'); b.type = 'button'; b.className = `btn ${format==='csv'?'pri':''}`; b.textContent = label;
      b.onclick = async () => {
        const current = controller;
        const q = new URLSearchParams({id:t.id,dev:scope.value,part,format,version});
        b.disabled = true;
        try {
          const r = await fetch('/api/pl/track/bid-draft?'+q,{cache:'no-store',signal:current.signal});
          if (!r.ok) { const j=await r.json().catch(()=>({})); if(r.status===409 && !current.signal.aborted)files.replaceChildren(); throw Error(j.error||'초안 파일을 만들지 못했어요.'); }
          const blob=await r.blob();
          if (current.signal.aborted || !dlg.open) return;
          const header = /filename\*=UTF-8''([^;]+)/i.exec(r.headers.get('Content-Disposition')||'')?.[1];
          const name = header?decodeURIComponent(header):`입찰가_빈초안.${format}`;
          const url=URL.createObjectURL(blob), a=document.createElement('a');
          a.href=url; a.download=name;
          document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),30000);
        } catch(e) { if (!current.signal.aborted && dlg.open) show(e.message,true); }
        finally { b.disabled = false; }
      };
      return b;
    }
    async function preview() {
      controller?.abort(); const current=controller=new AbortController();
      files.replaceChildren(); show('저장된 키워드 ID를 확인 중이에요…');
      const q = new URLSearchParams({id:t.id,dev:scope.value});
      try {
        const j = await api('/api/pl/track/bid-draft?'+q,null,current.signal);
        if (current.signal.aborted || !dlg.open) return;
        if (!Number.isInteger(j.count)) throw Error('새로고침하거나 서버를 다시 시작한 뒤 열어 주세요.');
        const n = v => v.toLocaleString('ko-KR');
        const lines = [j.count?`내려받을 키워드 ID ${n(j.count)}개`:'내려받을 키워드 ID가 없어요. 추적 설정의 키워드 RAW를 확인해 주세요.'];
        if(j.noGroup)lines.push(`광고그룹 ID가 없는 ${n(j.noGroup)}개는 그룹 칸을 비워요.`);
        if(j.manual)lines.push(`${n(j.manual)}개에 설정에서 직접 입력한 광고그룹 ID를 사용해요.`);
        if(j.manualMismatch)lines.push('직접 입력한 그룹 ID와 검증된 그룹이 달라, 직접 입력값은 쓰지 않아요.');
        for (const r of j.skipped) lines.push(`제외: ${r.reason} (${n(r.count)})`);
        show(lines.join('\n'),!j.count);
        for (let p=1;p<=j.parts;p++) {
          const suffix=j.parts>1?` ${p}/${j.parts}`:'';
          files.append(dlButton('CSV'+suffix,p,'csv',j.version),dlButton('TXT'+suffix,p,'txt',j.version));
        }
      } catch(e){if(!current.signal.aborted&&dlg.open)show(e.message,true);}
    }
    scope.onchange=preview;
    $('[data-draft-close]',dlg).onclick=()=>dlg.close();
    dlg.addEventListener('close',()=>{controller?.abort();dlg.remove();},{once:true});
    dlg.showModal(); void preview();
  }
  function bidBaseHTML(r) {
    const issue = window.PlCreativeRules?.bidIssues[r?.bid0Issue];
    if (r?.bid0 == null) return issue ? `<span class="muted plt-bid-src" title="${e2(issue)}">미확인</span>` : '<span class="muted">—</span>';
    const source = r.bid0Kind === 'group-display' ? 'RAW · 그룹 기본' : r.bid0Kind === 'raw' ? 'RAW' : '';
    return `${n0(r.bid0)}원${source ? `<span class="muted plt-bid-src">${source}</span>` : ''}`;
  }
  function bidDialog(t, key, dev) {
    const it = t.items.find((i) => i.key === key);
    const bg = document.createElement('div');
    bg.className = 'cfm-bg';
    bg.innerHTML = `<div class="cfm" role="dialog" aria-modal="true" style="width:min(440px,92vw)">
      <div class="cfm-msg"><b>${e2(it?.kw || key)}</b> 입찰가 기록</div>
      <div class="muted" style="font-size:13px;margin:6px 0 10px">네이버 광고관리에서 입찰가를 바꾼 뒤 여기에 적으면 그래프에 세로선이 생겨요. 실제 입찰가는 바뀌지 않아요.</div>
      <label class="plt-f">새 입찰가 <span><input class="inp" id="pbBid" inputmode="numeric" placeholder="예: 1200" style="width:140px"> 원</span></label>
      <div class="muted" id="pbBase" aria-live="polite" style="font-size:12px"></div>
      <label class="plt-f">기기 <select class="inp" id="pbDev" style="width:auto">${t.devices.length > 1 ? '<option value="both">PC·모바일 둘 다</option>' : ''}${t.devices.map((d) => `<option value="${d}" ${d === dev ? 'selected' : ''}>${DEVN[d]}</option>`).join('')}</select></label>
      <label class="plt-f">메모 <input class="inp" id="pbNote" maxlength="100" placeholder="선택 (예: 3위 목표로 올림)"></label>
      <label class="inl" style="margin-top:6px"><input type="checkbox" id="pbFocus" ${t.on ? 'checked' : 'disabled'}> 20분 동안 선택한 기기만 1분마다 확인 <span id="pbFocusNote" class="muted"></span></label>
      <div class="cfm-btns"><button type="button" class="btn" data-v="0">취소</button><button type="button" class="btn pri" data-v="1">기록</button></div></div>`;
    document.body.appendChild(bg);
    const close = () => { document.removeEventListener('keydown', onKey, true); bg.remove(); };
    const selectDev = $('#pbDev', bg), focus = $('#pbFocus', bg);
    const syncFocus = () => {
      const rows = t.rows.filter(r => r.key === key && (selectDev.value === 'both' || r.dev === selectDev.value));
      focus.disabled = !t.on || !rows.some(r => r.on);
      $('#pbFocusNote', bg).textContent = focus.disabled ? '· 이 기기의 추적을 켜야 돼요' : '';
      const r = rows.length === 1 ? rows[0] : null, prev = r ? lastBid(t, key, r.dev) : null;
      $('#pbBid', bg).placeholder = prev?.bid != null ? '지난 기록 ' + n0(prev.bid) + '원' : r?.bid0 != null ? '기존 ' + n0(r.bid0) + '원' : '예: 1200';
      $('#pbBase', bg).innerHTML = rows.length ? '기존 입찰가 · ' + rows.map(x => DEVN[x.dev] + ' ' + bidBaseHTML(x)).join(' / ') : '';
    };
    selectDev.onchange = syncFocus; syncFocus();
    let pending = false;
    const record = bg.querySelector('[data-v="1"]');
    const ok = async () => {
      if (pending || !bg.isConnected) return;
      const bid = $('#pbBid', bg).value.trim(), note = $('#pbNote', bg).value.trim();
      if (!bid && !note) { toast('입찰가나 메모를 적어 주세요', 'warn'); return; }
      pending = true; record.disabled = true;
      try {
        const j = await api('/api/pl/track/bid', { id: t.id, key, dev: selectDev.value, bid, note, focus: !focus.disabled && focus.checked });
        close(); toast(j.warning || (j.focus ? '기록했어요. 20분 동안 1분마다 확인해요' : '기록했어요'), j.warning ? 'warn' : 'ok'); S.ptsKey = ''; refresh(true);
      } catch (e) { toast(e.message, 'warn'); }
      finally { pending = false; record.disabled = false; }
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } if (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT') { e.preventDefault(); ok(); } };
    document.addEventListener('keydown', onKey, true);
    bg.querySelector('[data-v="0"]').onclick = close;
    bg.querySelector('[data-v="1"]').onclick = ok;
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    $('#pbBid', bg).focus();
  }

  // ---------------------------------------------------------------- 새 추적 · 설정
  function openForm(t) {
    const f = t ? {
      id: t.id, groupOnly:t.groupOnly===true, baseKeys: t.items.map(i => i.key), baseCreative: t.creativeRevision, baseRawVersion:t.creativeRawVersion||'', matchMode: t.matchMode || 'url',
      creativeExisting: {matchMode:t.matchMode,creativeGroup:t.creativeGroup,creativeGroups:t.creativeGroups,creativeManual:t.creativeManual,items:t.items},
      name: t.name, bidGroupId:t.bidGroupId||'', baseBidGroupId:t.bidGroupId||'', urls: t.urls.join('\n'), deviceUrls: { pc: (t.deviceUrls?.pc || []).join('\n'), mo: (t.deviceUrls?.mo || []).join('\n') }, devices: [...t.devices], interval: t.interval, byKey: new Map(t.items.map(it => [it.key, it])),
      kws: t.items.map((i) => fmtLine({ kw: i.kw, pc: i.target?.pc ?? '', mo: i.target?.mo ?? '', bid: i.bid0 ?? null })).join('\n'),
      sched: { ...t.sched }, notify: t.notify, on: t.on, bid0: Object.fromEntries(t.items.filter((i) => i.bid0 != null).map((i) => [i.key, i.bid0])),
    } : { bid0: {}, id: '', matchMode:'creative', name: '', urls: '', deviceUrls: { pc: '', mo: '' }, devices: ['pc', 'mo'], interval: 5, kws: '', sched: { mode: 'always', from: '09:00', to: '24:00', minutes: 60 }, notify: true, on: false };
    if(f.baseRawVersion)f.rawLoading=true;
    S.edit = f; draw();
    if(!f.rawLoading)return;
    const query=new URLSearchParams({id:f.id,version:f.baseRawVersion});
    api('/api/pl/track/raw?'+query).then(j=>{
      if(S.edit!==f)return;
      if(j.version!==f.baseRawVersion||!Array.isArray(j.sources)||!j.sources.length)throw Error('저장한 RAW 목록을 확인하지 못했어요.');
      Object.assign(f.creativeExisting,{rawSources:j.sources,rawFileUrl:id=>'/api/pl/track/raw-file?'+new URLSearchParams({id:f.id,source:id,version:f.baseRawVersion})});
    }).catch(e=>{if(S.edit===f)f.rawError=e.message;}).finally(()=>{if(S.edit===f){f.rawLoading=false;draw();}});
  }
  // 키워드 칸 한 줄 = "키워드, PC목표, 모바일목표, 1200원" (목표 하나면 PC·모바일 같게, 없으면 -). '원'이 붙거나 70 이상인 수는 기존 입찰가
  const keyOf = (s) => window.KwKey.k1u(s); // K1U (kw-key.js): 예전부터 대문자로 저장된 추적 키와 맞춤
  const won0 = (v) => { if (v == null || v === '') return null; const s = String(v).trim(); if (!/^\d[\d,]*(\.\d+)?\s*원?$/.test(s)) return null; const n = Math.round(Number(s.replace(/[^\d.]/g, ''))); return n >= 0 && n <= 100000 ? n : null; };
  function lineOf(l) {
    const p = String(l || '').replace(/(\d{1,3}(?:,\d{3})+)\s*원/g, (m, d) => d.replace(/,/g, '') + '원').split(/[,\t]/).map((s) => s.trim());
    const kw = p.shift() || '', tg = [];
    let bid = null;
    for (const v of p) {
      if (!v) continue;
      if (/원$/.test(v)) { const b = won0(v); if (b != null) bid = b; continue; }
      if (v === '-') { tg.push(''); continue; }
      if (/^\d+$/.test(v)) { const n = +v; if (n >= 1 && n <= 25) tg.push(n); else if (n >= 70 && n <= 100000) bid = n; }
    }
    return { kw, pc: tg.length ? tg[0] : '', mo: tg.length > 1 ? tg[1] : tg.length ? tg[0] : '', bid };
  }
  function fmtLine({ kw, pc, mo, bid }) {
    const a = pc ?? '', b = mo ?? '', out = [kw];
    if (a !== '' || b !== '') { if (a === b) out.push(a); else out.push(a === '' ? '-' : a, b === '' ? '-' : b); }
    if (bid != null) out.push(bid + '원');
    return out.join(', ');
  }
  function parseKws(txt) {
    const keys = new Set(), out = [];
    for (const line of String(txt || '').split('\n')) {
      const x = lineOf(line), kw = x.kw, k = keyOf(kw);
      if (!k || keys.has(k)) continue;
      keys.add(k); out.push({ kw, targetPc: x.pc, targetMo: x.mo, bid0: x.bid });
    }
    return out;
  }
  // 붙여넣은 표 · 파일 시트 → 줄마다 { kw, bid, on }. 머리글 이름에 덜 기대고 줄 단위로 맞춤
  // - 머리글이 있으면: 키워드 열 + 입찰가가 들어간 열 (변경·현재·최종 → 그냥 입찰가 → 기존·최초 순, 비어 있거나 '-'면 다음 열) + 상태 열('노출가능'만) + 일자 열(같은 키워드면 최근 날짜)
  // - 머리글이 없으면: 글자가 가장 많고 서로 다른 값이 많은 열 = 키워드, 줄의 70원 이상 금액 중 마지막 = 입찰가
  // - 같은 키워드가 여러 줄이면 아래(또는 최근 날짜) 줄
  function keywordError(txt) {
    const line = String(txt || '').split('\n').findIndex(line => lineOf(line).kw.length > 60);
    return line < 0 ? '' : (line + 1).toLocaleString('ko-KR') + '번째 줄의 키워드가 60자를 넘어요. 자동으로 자르지 않으니 줄인 뒤 저장해 주세요.';
  }
  const KW_HEAD = /^(키워드|키워드명|등록키워드|검색어|연관키워드|KEYWORDS?|KEYWORDNAME)$/;
  const BID_HEAD = /입찰가|입찰금액|BID|최대클릭비용/, NOT_BID = /평균|예상|추천|최소|최저|1위|순위별/;
  const DATE_HEAD = /^(일자|날짜|DATE|기록일|변경일|조정일)$/;
  const STATE_W = /^(노출가능|노출제한|노출중|비노출|중지|일시중지|사용|사용중지|검토중|ON|OFF)$/;
  const isDate = (c) => /^\d{4}\s*[-./년]\s*\d{1,2}\s*[-./월]\s*\d{1,2}/.test(c) || /^\d{1,2}[-./]\d{1,2}$/.test(c);
  const bidOrder = (h) => (/변경|현재|최종|새|조정후|NEW/.test(h) ? 0 : /기존|최초|이전|조정전|OLD/.test(h) ? 2 : 1);
  function readTable(rows0) {
    const C = window.PowerlinkColumns, cl = (v) => (C ? C.clean(v) : String(v ?? '').replace(/\s+/g, '').toUpperCase());
    const rows = (rows0 || []).map((r) => (Array.isArray(r) ? r : []).map((c) => String(c ?? '').trim())).filter((r) => r.some((c) => c !== ''));
    let at = -1, iK = -1, iS = -1, iD = -1, bids = [];
    for (let i = 0; i < Math.min(rows.length, 10) && at < 0; i++) {
      const h = rows[i].map(cl), k = h.findIndex((x) => KW_HEAD.test(x));
      if (k < 0) continue;
      at = i; iK = k;
      iS = h.findIndex((x) => /^(키워드|광고)?상태$|^STATUS$/.test(x));
      iD = h.findIndex((x) => DATE_HEAD.test(x));
      bids = h.map((x, j) => [x, j]).filter(([x]) => BID_HEAD.test(x) && !NOT_BID.test(x)).sort((a, b) => bidOrder(a[0]) - bidOrder(b[0])).map(([, j]) => j);
    }
    const isText = (c) => !!c && c !== '-' && !/^[-+]?[\d,.]+\s*(%|원|회|위|개)?$/.test(c) && !isDate(c) && !STATE_W.test(cl(c));
    if (at < 0) { // 머리글 없음 → 키워드 열 고르기
      const w = Math.max(0, ...rows.map((r) => r.length));
      let best = -1;
      for (let j = 0; j < w; j++) { const v = rows.map((r) => r[j]).filter(isText), sc = v.length * 1000 + new Set(v).size; if (v.length && sc > best) { best = sc; iK = j; } }
      if (iK < 0) return { rows: [], head: false, bidCol: '' };
    }
    const out = new Map();
    let n = 0;
    for (const r of at >= 0 ? rows.slice(at + 1) : rows) {
      const kw = r[iK] || '';
      if (!isText(kw) || KW_HEAD.test(cl(kw)) || /^(합계|총계|소계|전체|총합계|전체합계|TOTALS?|키워드[\d,]+개결과)$/i.test(keyOf(kw))) continue;
      let bid = null, on = true;
      if (at >= 0) {
        for (const j of bids) { const v = won0(r[j]); if (v != null) { bid = v; break; } }
        if (iS >= 0 && r[iS]) on = cl(r[iS]) === '노출가능';
      } else {
        const m = r.map((c, j) => (j !== iK && !isDate(c) ? won0(c) : null)).filter((v) => v != null && v >= 70);
        if (m.length) bid = m[m.length - 1];
        const st = r.find((c, j) => j !== iK && STATE_W.test(cl(c)));
        if (st) on = /^(노출가능|노출중|사용|ON)$/.test(cl(st));
      }
      const k = keyOf(kw), day = iD >= 0 ? r[iD] || '' : '', prev = out.get(k);
      if (prev && day && prev.day && day < prev.day) continue; // 더 이른 날짜 줄
      out.set(k, { kw, bid: bid ?? prev?.bid ?? null, on, day, n: prev ? prev.n : n++ });
    }
    const label = (j) => `'${rows[at][j]}'`;
    return { rows: [...out.values()].sort((a, b) => a.n - b.n), head: at >= 0,
      bidCol: at >= 0 && bids.length ? `${label(bids[0])} 열${bids.length > 1 ? `, 비어 있으면 ${label(bids[1])}` : ''}` : '' };
  }
  // 키워드 파일·붙여넣은 표 → 키워드 칸 (줄마다 "키워드, 목표, 입찰가원", 노출가능만). 이미 있는 키워드는 그 줄의 입찰가만 바꿈
  function takeRows(res, from, box = $('#pfKws', S.root)) {
    if (!box?.isConnected || box.readOnly || box.disabled) return;
    const on = (res.rows || []).filter((x) => x.on !== false && x.kw);
    if (!on.length) { toast(from + ': 노출가능 키워드를 찾지 못했어요', 'warn'); return; }
    const lines = box.value.split(/\n/).map((l) => l.trim()).filter(Boolean);
    const at = new Map(lines.map((l, i) => [keyOf(lineOf(l).kw), i]));
    let add = 0, withBid = 0, upd = 0;
    for (const x of on) {
      const k = keyOf(x.kw), bid = won0(x.bid);
      if (bid != null) withBid++;
      if (at.has(k)) { if (bid != null) { const i = at.get(k); lines[i] = fmtLine({ ...lineOf(lines[i]), bid }); upd++; } continue; }
      at.set(k, lines.length); lines.push(fmtLine({ kw: x.kw, pc: '', mo: '', bid })); add++;
    }
    box.value = lines.join('\n');
    const how = res.head === false ? ' (머리글이 없어 줄마다 마지막 금액)' : res.bidCol ? ` (${res.bidCol})` : withBid ? '' : ' (입찰가 열 없음)';
    toast(`${from}: 키워드 ${add}개 추가${upd ? ` · ${upd}개는 입찰가만 바꿈` : ''} · 입찰가 ${withBid}개${how}`, 'ok', 8000);
    box.dispatchEvent(new Event('input',{bubbles:true}));
  }
  async function takeFile(f, box, creative = false) {
    if (f.size > 12 * 1024 * 1024) throw new Error('파일이 12MB를 넘어요. 나눠서 넣어 주세요.');
    const strictExcel = creative && /\.(xlsx|xlsm)$/i.test(f.name);
    const sheets = await window.XlsxLite.readFile(f, {raw:true, rejectFormulas:strictExcel, csvHeader: row => window.PowerlinkColumns.find([row])?.col.kw >= 0});
    if (!box.isConnected || box.disabled) return;
    const read = sheets.map((s) => ({ name: s.name, ...readTable(s.rows) })).filter((x) => x.rows.length);
    if (!read.length) throw new Error('키워드를 찾지 못했어요');
    let pick = read.some((x) => x.head) ? read.filter((x) => x.head) : read.slice(0, 1);
    if (pick.length > 1) {
      const v = await uiChoice(`키워드가 있는 시트가 ${pick.length}개예요. 어느 시트를 읽을까요?`, [...pick.map((x, i) => [String(i), `${x.name} (키워드 ${x.rows.length}개)`]), ['all', '모두']], '0');
      if (v == null) return;
      if (v !== 'all') pick = [pick[+v]];
    }
    takeRows({ rows: pick.flatMap((x) => x.rows), head: pick.every((x) => x.head), bidCol: pick[0].bidCol }, sheets.length > 1 && pick.length === 1 ? `${f.name} · ${pick[0].name}` : f.name, box);
  }
  function formHTML() {
    const f = S.edit, s = f.sched;
    if(f.rawLoading||f.rawError)return `<div class="card" id="pltForm"><h3>추적 설정</h3><p role="status">${f.rawLoading?'저장한 RAW 불러오는 중…':e2(f.rawError)}</p><button type="button" class="btn" id="pfCancel">닫기</button></div>`;
    const hours = (v) => Array.from({ length: 25 }, (_, h) => `<option value="${pad(h)}:00" ${v === pad(h) + ':00' ? 'selected' : ''}>${h}시</option>`).join('');
    const durCustom = !DURS.some(([m]) => m === s.minutes);
    return `<div class="card" id="pltForm">
      <h3>${f.groupOnly ? '그룹 설정' : f.id ? '추적 설정' : '새 추적'}<span class="muted" style="font-size:12px">${f.id && f.on ? '저장하면 바로 다시 확인해요' : ''}</span></h3>
      <label class="plt-f plt-form-name">이름 <input class="inp" id="pfName" maxlength="60" placeholder="비우면 날짜와 시간으로 지정 (예: 1202 11:49)" value="${e2(f.name)}"></label>
      <label class="plt-f plt-form-name">광고그룹 ID (선택)<input class="inp" id="pfBidGroupId" maxlength="80" autocomplete="off" spellcheck="false" placeholder="grp-a001-01-…" value="${e2(f.bidGroupId||'')}"><span class="muted">입찰가 CSV 초안용이에요. RAW에서 그룹이 확인되면 확인된 값을 먼저 쓰며, 비워도 추적할 수 있어요.</span></label>
      <div class="grid g2 plt-fgrid">
        <div ${f.groupOnly?'hidden':''}>
          <div class="plt-f fd-box" data-file-drop>키워드 파일 <span class="muted" style="font-size:12px">파일을 이 칸에 놓거나 선택하면 RAW가 아니라 <b>추적 키워드</b>에 추가해요. 광고관리 키워드 다운로드나 입찰 조정 현황 같은 엑셀에서 키워드와 <b>공통 기존 입찰가</b>를 읽어요 ('노출가능'만). DRM으로 못 열면 아래 키워드 칸에 표를 붙여넣으세요 (머리글 없어도 돼요).</span>
            <div style="margin-top:4px"><label class="btn sm" style="cursor:pointer">파일 선택<input type="file" id="pfFile" accept=".xlsx,.xlsm,.csv,.tsv,.txt" hidden multiple></label> <span class="muted" id="pfBidN" style="font-size:12px"></span></div></div>
          <label class="plt-f">키워드 <span class="muted" style="font-size:12px">그룹만 저장하려면 비워 두세요. 한 줄에 하나 · 목표 "키워드, 3" (PC·모바일 같게) 또는 "키워드, 3, 2" (PC, 모바일 · 없으면 -) · 공통 기존 입찰가 "키워드, 1200원"</span><textarea class="inp" id="pfKws" rows="7" aria-describedby="pfEst" placeholder="비씨카드발급, 3, 1200원&#10;비씨바로카드신청, 3, 2&#10;BC카드캐시백이벤트, -, 2, 800원&#10;비씨카드온라인발급">${e2(f.kws)}</textarea></label>
        </div>
        <div>
          <div class="plt-f">기기 <span><label class="inl"><input type="checkbox" class="no-sw" data-pfdev="pc" ${f.devices.includes('pc') ? 'checked' : ''}> PC</label> <label class="inl"><input type="checkbox" class="no-sw" data-pfdev="mo" ${f.devices.includes('mo') ? 'checked' : ''}> 모바일</label></span></div>
          <div class="plt-f">확인 간격 <select class="inp" id="pfInt" style="width:auto">${INTERVALS.map((m) => `<option value="${m}" ${f.interval === m ? 'selected' : ''}>${m}분마다${m === 5 ? ' (기본)' : ''}</option>`).join('')}</select></div>
          <div class="plt-f">추적 시간
            <div class="plt-radio">
              <label><input type="radio" name="pfMode" value="always" ${s.mode === 'always' ? 'checked' : ''}> 24시간 계속 (멈출 때까지)</label>
              <label><input type="radio" name="pfMode" value="hours" ${s.mode === 'hours' ? 'checked' : ''}> 매일 정한 시간에만 <select class="inp" id="pfFrom" style="width:auto">${hours(s.from)}</select> ~ <select class="inp" id="pfTo" style="width:auto">${hours(s.to)}</select></label>
              <label><input type="radio" name="pfMode" value="for" ${s.mode === 'for' ? 'checked' : ''}> 시작부터 <select class="inp" id="pfDur" style="width:auto">${DURS.map(([m, n]) => `<option value="${m}" ${!durCustom && s.minutes === m ? 'selected' : ''}>${n}</option>`).join('')}<option value="custom" ${durCustom ? 'selected' : ''}>직접 입력</option></select>
                <span id="pfCustomW" class="${durCustom ? '' : 'hidden'}"><input class="inp" id="pfMin" type="number" min="10" max="1440" value="${s.minutes}" style="width:80px"> 분</span> 뒤 자동으로 멈춤</label>
            </div></div>
          <label class="inl plt-f"><input type="checkbox" id="pfNotify" ${f.notify ? 'checked' : ''}> 알림 (목표 순위 도달·이탈, 광고가 안 보일 때, 추적 시간이 끝났을 때)</label>
          <div class="plt-est" id="pfEst" role="status"></div>
        </div>
      </div>
      <div id="pfCreative"></div>
      <div class="plt-f plt-url-fields${f.matchMode==='creative'&&window.PlCreativeUI?' hidden':''}" id="pfUrlFields" role="group" aria-labelledby="pfUrlTitle" aria-describedby="pfUrlHint">
        <b id="pfUrlTitle">내 파워링크 URL</b>
        <span class="muted" id="pfUrlHint">같은 주소는 공통 URL에 넣으세요. 기기 전용 URL을 넣으면 그 기기에는 전용 주소만 써요. 여러 주소는 한 줄에 하나씩 넣으세요.</span>
        ${[
          ['pfUrls', '공통 URL', f.urls, '두 기기에서 같은 URL을 쓰면 여기에 입력'],
          ['pfUrlsPc', 'PC 전용 URL', f.deviceUrls.pc, 'https://www.example.com/event'],
          ['pfUrlsMo', '모바일 전용 URL', f.deviceUrls.mo, 'https://m.example.com/event'],
        ].map(([id, label, value, example]) => `<div class="plt-url-row"><label for="${id}">${label}</label><div class="plt-url-input"><textarea class="inp" id="${id}" rows="2" wrap="off" placeholder="${example}">${e2(value)}</textarea></div></div>`).join('')}
        <div id="pfUrlLibrary" class="plt-url-library"></div>
      </div>
      <div class="pl-bar" style="margin-top:12px;justify-content:flex-end"><button class="btn" id="pfCancel">취소</button><button class="btn" id="pfSave">저장</button><button class="btn pri" id="pfStart">${f.id && f.on ? '저장 (추적 계속)' : '저장하고 시작'}</button></div>
    </div>`;
  }
  const formDevices = r => $$('[data-pfdev]:checked', r).map(c => c.dataset.pfdev);
  function readForm() {
    const f = S.edit, r = S.root;
    f.name = $('#pfName', r).value; f.bidGroupId = $('#pfBidGroupId',r).value.trim(); f.urls = $('#pfUrls', r).value; f.kws = $('#pfKws', r).value;
    f.deviceUrls = { pc: $('#pfUrlsPc', r).value, mo: $('#pfUrlsMo', r).value };
    f.devices = formDevices(r);
    f.interval = +$('#pfInt', r).value;
    const mode = $('input[name=pfMode]:checked', r)?.value || 'always';
    const dv = $('#pfDur', r).value;
    f.sched = { mode, from: $('#pfFrom', r).value, to: $('#pfTo', r).value, minutes: dv === 'custom' ? Math.round(+$('#pfMin', r).value || 60) : +dv };
    f.notify = $('#pfNotify', r).checked;
    return f;
  }
  function estimate() {
    const f = readForm(), kws = parseKws(f.kws);
    const group = (!f.id||f.groupOnly)&&!kws.length&&$('#pfCreativeMode',S.root)?.value==='creative';
    $('#pfSave',S.root).textContent=group?'그룹만 저장':'저장';
    $('#pfStart',S.root).disabled=group;
    const pairs = kws.reduce((n, x) => n + f.devices.filter(d => deviceEnabled(f.byKey?.get(keyOf(x.kw.trim())), d)).length, 0);
    const el = $('#pfEst', S.root); if (!el) return;
    const problem = keywordError(f.kws), box = $('#pfKws', S.root);
    box.setAttribute('aria-invalid', problem ? 'true' : 'false');
    if (problem) { el.innerHTML = warningHTML([problem]); return; }
    const { ms, volume, warnings } = roundEstimate(pairs, f.interval, f.sched);
    const bn = $('#pfBidN', S.root); if (bn) { const c = kws.filter((x) => x.bid0 != null).length; bn.textContent = c ? `기존 입찰가 ${c.toLocaleString('ko-KR')}개 읽음` : ''; }
    el.innerHTML = group ? '<span class="muted">소재 ID와 RAW를 넣고 그룹만 저장하세요. 추적은 시작하지 않아요.</span>' : pairs ? `키워드 ${kws.length.toLocaleString('ko-KR')}개 · 한 바퀴 <b>${pairs.toLocaleString('ko-KR')}번</b> 검색 · 약 ${dur(ms)} · ${f.sched.mode === 'for' ? '설정 시간 동안' : '하루'} 약 ${volume.toLocaleString('ko-KR')}번
      ${warningHTML(warnings)}` : kws.length ? '확인할 기기 행이 없어요. 기기 또는 키워드별 추적 상태를 확인해 주세요.' : '<span class="muted">키워드를 넣으면 한 바퀴 걸리는 시간을 계산해 드려요</span>';
  }
  function bindForm() {
    const r = S.root, form = $('#pltForm', r), session = S.edit, kwInput = $('#pfKws', r);
    const current = () => S.edit === session && form.isConnected;
    if(session.rawLoading||session.rawError){$('#pfCancel',form).onclick=()=>{if(current()){S.edit=null;draw();refresh(true);}};return;}
    let pending = false;
    const creative = window.PlCreativeUI?.mount($('#pfCreative',r),{getItems:()=>parseKws(kwInput.value),getDevices:()=>formDevices(r),initialMode:session.matchMode,existing:session.creativeExisting,urlFields:$('#pfUrlFields',r),canSaveGroup:()=>!session.id||session.groupOnly,groupLocked:session.groupOnly,canEdit:()=>current()&&!pending,canStartPartial:()=>S.reviewRemainder,onPartialStart:()=>save(true,true)});
    const signature = () => { const f = readForm(); return JSON.stringify([f.name, f.bidGroupId, f.urls, f.deviceUrls, f.kws, f.devices, f.interval, f.sched, f.notify,creative?.draftKey()]); };
    const original = session.original ??= signature();
    kwInput.addEventListener('input',()=>creative?.keywordsChanged());
    $$('[data-pfdev]',r).forEach(c=>c.addEventListener('change',()=>creative?.devicesChanged()));
    $$('input,select,textarea', r).forEach((el) => el.addEventListener('input', estimate));
    $$('input[type=radio],input[type=checkbox],select', r).forEach((el) => el.addEventListener('change', estimate));
    $('#pfDur', r).addEventListener('change', () => { $('#pfCustomW', r).classList.toggle('hidden', $('#pfDur', r).value !== 'custom'); const fr = $('input[name=pfMode][value=for]', r); fr.checked = true; estimate(); });
    $('#pfFrom', r).addEventListener('change', () => { $('input[name=pfMode][value=hours]', r).checked = true; estimate(); });
    $('#pfTo', r).addEventListener('change', () => { $('input[name=pfMode][value=hours]', r).checked = true; estimate(); });
    $('#pfNotify', r).addEventListener('change', (e) => { if (e.target.checked) askPermission(); });
    window.UrlBook?.mountTracker($('#pfUrlLibrary', r), [$('#pfUrls', r), $('#pfUrlsPc', r), $('#pfUrlsMo', r)], () => current() && !pending);
    const fileIn = $('#pfFile', r);
    if (fileIn) fileIn.onchange = async () => {
      if (!window.XlsxLite) return toast('새로고침한 뒤 다시 해 주세요', 'warn');
      for (const f of fileIn.files) { try { await takeFile(f, kwInput, creative?.mode()==='creative'); } catch (e) { if (current()) toast(f.name + ': ' + e.message, 'warn'); } }
      fileIn.value = '';
    };
    $('#pfKws', r).addEventListener('paste', (e) => {
      const rows = window.XlsxLite?.clipRows(e.clipboardData);
      if (!rows || !rows.length) return; // 엑셀 표가 아닌 글(한 줄에 키워드 하나 등)은 그대로 붙여넣기
      const res = readTable(rows);
      if (!res.rows.length || (!res.head && !rows.some((x) => x.filter((c) => c !== '').length > 1))) return;
      e.preventDefault(); takeRows(res, '붙여넣은 표');
    });
    $('#pfCancel', r).onclick = async () => {
      if (pending) return;
      if (signature() !== original && !(await uiConfirm('아직 저장하지 않은 추적 설정이 있어요. 변경을 취소할까요?', { ok: '변경 취소', danger: false, focusCancel: true }))) return;
      if (current() && !pending) { S.edit = null; draw(); }
    };
    const numReview=n=>n.toLocaleString('ko-KR');
    const save = async (start,partial=false) => {
      if (pending || !current()) return;
      const f = readForm(), problem = keywordError(f.kws);
      if (problem && !partial) { estimate(); kwInput.focus(); return toast(problem, 'warn'); }
      if (f.bidGroupId && !window.PlCreativeRules?.validGid(f.bidGroupId)) { $('#pfBidGroupId',r).focus(); return toast('광고그룹 ID 형식을 확인해 주세요. 비워도 저장할 수 있어요.', 'warn'); }
      const items = parseKws(f.kws);
      let fields, plan;
      try { if (partial) ({fields,plan}=creative.saveFields(true)); else fields=creative?.saveFields() || {}; } catch (e) { toast(e.message, 'warn'); $('#pfCreative',r)?.scrollIntoView({block:'nearest'}); return; }
      const {creativeUploads=[],...saveFields}=fields;
      if((saveFields.creativeSources||saveFields.creativeUseArchive)&&!S.rawArchive)return toast('서버를 다시 시작한 뒤 RAW를 저장할 수 있어요.', 'warn');
      const body = { id: f.id || undefined, baseKeys: f.baseKeys, baseCreative: f.baseCreative, baseRawVersion:f.baseRawVersion, baseBidGroupId:f.baseBidGroupId, name: f.name, bidGroupId:f.bidGroupId, urls: f.urls, deviceUrls: { ...f.deviceUrls }, devices: [...f.devices], interval: f.interval, items, sched: { ...f.sched }, notify: f.notify, start, ...saveFields };
      pending = true;
      const controls = $$('button,textarea,input,select', form), prior = controls.map(x => x.disabled);
      controls.forEach(x => x.disabled = true);
      try {
        if (plan) {
          const lines=[`확인 필요한 ${numReview(plan.skip)}행 (${plan.skipText})만 빼고, 정상 ${numReview(plan.run)}행 (${plan.runText})으로 ${f.on?'추적을 계속할까요?':'시작할까요?'}`,f.id?'이전에 저장한 검수 제외 행과 기록은 남겨요. 제외 행은 다시 검증해야 켤 수 있어요.':'한 기기만 검수가 필요하면 같은 키워드의 다른 기기는 그대로 추적해요.'];
          if (f.id && fields.matchMode!==f.matchMode) lines.push('추적 기준도 바뀌어요. 이전 순위·입찰 기록은 보존해요.');
          if (!(await uiConfirm(lines.join('\n'),{ok:f.on?'제외하고 계속':'제외하고 시작',cancel:'돌아가기',danger:false,focusCancel:true}))) return;
        } else if (f.id && fields.matchMode && fields.matchMode!==f.matchMode && !(await uiConfirm('순위 추적 기준을 바꿀까요? 이전 순위·입찰 기록은 보존하고, 다음 확인부터 새 기준으로 순위를 기록해요.',{ok:'기준 변경',danger:false,focusCancel:true}))) return;
        if (body.notify && !body.groupOnly) await askPermission();
        if (!current()) return;
        let payload=body;
        if(creativeUploads.length){
          payload=new FormData();payload.append('settings',JSON.stringify(body));
          for(const [key,file] of creativeUploads)payload.append(key,file);
        }
        const j = await api(partial?'/api/pl/track/save-reviewed':'/api/pl/track/save', payload);
        if (body.urls.trim()) localStorage.setItem('plUrls', body.urls.trim());
        if (!current()) return;
        S.edit = null; select(j.id); S.row = ''; S.ptsKey = '';
        toast(plan ? `검수 필요 ${numReview(plan.skip)}행 제외 · ${numReview(plan.run)}행 추적 ${f.on?'계속':'시작'}` : body.groupOnly ? '그룹만 저장했어요. 키워드는 빠른 추적에서 입력해 주세요.' : start && !f.on ? '추적을 시작했어요. 첫 확인을 바로 해요' : '저장했어요', 'ok');
        await refresh(true); draw();
      } catch (e) { if (current()) toast(e.message, 'warn'); }
      finally { pending = false; controls.forEach((x, i) => x.disabled = prior[i]); }
    };
    $('#pfSave', r).onclick = () => save(false);
    $('#pfStart', r).onclick = () => save(true);
    estimate();
  }

  // ---------------------------------------------------------------- 알림 (어느 메뉴에 있든)
  async function askPermission() {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') { toast('브라우저에서 이 사이트 알림이 막혀 있어요. 주소창 왼쪽 자물쇠 › 알림 › 허용으로 바꾸면 윈도 알림도 떠요 (화면 알림은 그대로 나와요)', 'warn', 8000); return false; }
    try { return (await Notification.requestPermission()) === 'granted'; } catch { return false; }
  }
  let since = +localStorage.getItem('pltSince') || Date.now();
  localStorage.setItem('pltSince', String(since));
  async function pollEvents() {
    try {
      const j = await api('/api/pl/track?lite=1&since=' + since);
      applyStatus(j);
      for (const e of j.events || []) {
        since = Math.max(since, e.at);
        if (!e.notify) continue;
        const kind = e.type === 'hit' || e.type === 'back' ? 'ok' : 'warn';
        toast('순위 추적 · ' + e.text, kind, 8000);
        if ('Notification' in window && Notification.permission === 'granted') {
          try { const n = new Notification('파워링크 순위 추적', { body: e.text, tag: 'plt' + e.id + e.at, silent: false }); n.onclick = () => { window.focus(); open(e.id); n.close(); }; } catch {}
        }
      }
      localStorage.setItem('pltSince', String(since));
      if (j.events?.length && visible()) refresh(true);
    } catch {}
  }
  setInterval(pollEvents, 15000);
  setTimeout(pollEvents, 3000);

  // 왼쪽 메뉴 '순위 추적'에 추적 중 개수 표시
  function sideBadge() {
    const b = document.querySelector('.as-item[data-view="plt"]');
    if (!b) return;
    let m = b.querySelector('.plt-live');
    if (S.onCount) {
      if (!m) { m = document.createElement('em'); m.className = 'plt-live'; b.appendChild(m); }
      m.textContent = '추적 중 ' + S.onCount;
      b.title = `순위 추적 · 추적 중 ${S.onCount}개`;
    } else { m?.remove(); b.title = '순위 추적'; }
  }

  // 화면이 보이는 동안만 5초마다 상태, 1초마다 남은 시간. 별도 lite 알림은 계속 받음.
  let statusTimer, countdownTimer, observer;
  function countdown() {
    if (!visible()) return;
    const now = Date.now();
    const timer = $('#plSearchGuard [data-guard-until]');
    if (timer) timer.textContent = +timer.dataset.guardUntil > now ? dur(+timer.dataset.guardUntil - now) : '상태 갱신 중';
    $$('[data-next]', S.root).forEach((b) => { const t = +b.dataset.next; b.textContent = t > now ? dur(t - now) + ' 뒤' : '곧'; });
    $$('[data-left]', S.root).forEach((b) => { b.textContent = dur(+b.dataset.left - now); });
  }
  function syncRefresh(remounted = false) {
    if (!visible()) {
      clearInterval(statusTimer); clearInterval(countdownTimer); statusTimer = countdownTimer = null;
      S.request?.abort(); S.request = null;
      S.pointRequest?.controller.abort(); S.pointRequest = null;
      return;
    }
    if (!statusTimer) {
      statusTimer = setInterval(() => refresh(), 5000);
      countdownTimer = setInterval(countdown, 1000);
      countdown(); refresh(remounted);
    } else if (remounted) refresh(true);
  }
  document.addEventListener('visibilitychange', () => syncRefresh());
  let rz = 0;
  addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (visible() && S.pts && !S.edit) chart(cur()); }, 200); });

  function open(id) {
    if (id) select(id);
    window.__LAYOUT?.go('plt');
  }
  window.__PLT = {
    mount(el, openFinder) {
      S.root = el; S.openFinder = openFinder; S.redraw = true; draw();
      if (!observer) {
        observer = new MutationObserver(() => syncRefresh());
        const pane = $('#rankTrackView'), body = $('#rankTrackBody');
        if (pane) observer.observe(pane, { attributes: true, attributeFilter: ['class'] });
        if (body) observer.observe(body, { childList: true });
      }
      syncRefresh(true);
    },
    summary: () => ({ on: S.onCount }),
    findScope,
    searchGuard: paintSearchGuard,
    open,
    _rows: { lineOf, fmtLine, parseKws, keywordError, readTable },
  };
})();
