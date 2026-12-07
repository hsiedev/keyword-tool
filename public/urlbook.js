// 저장한 URL: URL 칸 아래 [저장한 URL ▾] → 저장해 둔 URL을 골라 넣거나, 지금 칸의 URL을 이름 붙여 저장
// - 붙는 곳: 파워링크 분석기 · 순위 추적 (여러 줄) / AI 키워드 생성기 브리프의 공식·랜딩 URL (https 주소) / AI 카피 생성기 홈페이지 · 광고 목업 표시 URL (도메인만)
// - 저장은 서버 data/url-book.json 하나 → 모든 화면이 같은 목록을 씀 (GitHub에는 안 올림)
// - '최근 쓴 URL' = 파워링크 분석 · 순위 추적에 넣었던 URL (저장 안 한 것만)
// - 새 칸은 [data-urlbook="multi|full|host"]만 붙이면 됨
(function () {
  const FIELDS = [
    ['#plUrls', 'multi'], ['#pfUrls', 'multi'],
    ['input[data-ab-field="official"]', 'full'], ['input[data-ab-field="landing"]', 'full'],
    ['input[data-b="url"]', 'host'], ['input[data-f="dispUrl"]', 'host'],
    ['[data-urlbook]', ''],
  ];
  const SEL = FIELDS.map((f) => f[0]).join(',');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const say = (m, t = 'ok', ms) => window.toast?.(m, t, ms);
  let items = null, pop = null;

  async function api(body) {
    const r = await fetch('/api/url-book', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    let j; try { j = await r.json(); } catch { throw new Error('서버를 다시 시작해야 URL 저장을 쓸 수 있어요 (상단 [서버 다시 시작])'); }
    if (!r.ok || j.error) throw new Error(j.error || '서버 오류 ' + r.status);
    return j;
  }
  const modeOf = (el) => el.dataset.urlbook || FIELDS.find(([s, m]) => m && el.matches(s))?.[1] || 'full';
  const split = (v) => String(v || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const host = (u) => String(u).replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0];
  const full = (u) => (/^https?:\/\//i.test(u) ? u : 'https://' + String(u).replace(/^\/+/, ''));
  const keyOf = (urls) => urls.map((x) => x.replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase()).sort().join('\n');
  const order = (list) => [...list].sort((a, b) => (b.usedAt || b.at || 0) - (a.usedAt || a.at || 0));

  // 칸 아래에 버튼 하나
  function enhance(el) {
    if (el._ub || !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return;
    el._ub = true;
    const bar = document.createElement('div');
    bar.className = 'ub-bar';
    bar.innerHTML = '<button type="button" class="ub-btn" title="URL을 이름 붙여 저장해 두고, 다른 화면에서도 골라 넣어요">저장한 URL ▾</button>';
    const btn = bar.firstChild;
    el._ubBtn = btn;
    btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); if (pop && pop._el === el) close(); else open(el, btn); };
    el.insertAdjacentElement('afterend', bar);
  }
  function scan() { for (const el of document.querySelectorAll(SEL)) if (!el._ub) enhance(el); }
  let raf = 0;
  new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; scan(); if (pop) place(); }); }).observe(document.body, { childList: true, subtree: true });
  scan();

  // ---------------------------------------------------------------- 고르기 창
  function close() {
    if (!pop) return;
    pop._btn?.classList.remove('on');
    pop.remove(); pop = null;
  }
  // 화면이 다시 그려져 칸이 새로 생겼으면 새 칸에 다시 붙임
  function anchor() {
    if (pop._el.isConnected && pop._btn.isConnected) return true;
    const el = document.querySelector(pop._sel);
    if (el && !el._ub) enhance(el);
    if (!el?._ubBtn) return false;
    pop._el = el; pop._btn = el._ubBtn; pop._btn.classList.add('on');
    return true;
  }
  function place() {
    if (!pop) return;
    if (!anchor()) return close();
    const r = pop._btn.getBoundingClientRect();
    if (!r.width && !r.height) return close();
    const W = pop.offsetWidth, H = pop.offsetHeight;
    const left = Math.max(12, Math.min(innerWidth - W - 12, r.right - W));
    let top = r.bottom + 4;
    if (top + H > innerHeight - 8 && r.top - H - 4 > 8) top = r.top - H - 4;
    pop.style.left = left + 'px'; pop.style.top = Math.max(8, top) + 'px';
  }
  function selOf(el) {
    if (el.id) return '#' + CSS.escape(el.id);
    const f = FIELDS.find(([s, m]) => m && el.matches(s));
    return f ? f[0] : '[data-urlbook]';
  }
  async function open(el, btn) {
    close();
    pop = document.createElement('div');
    pop.className = 'ub-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '저장한 URL');
    Object.assign(pop, { _el: el, _btn: btn, _sel: selOf(el), _recent: [] });
    btn.classList.add('on');
    pop.innerHTML = '<div class="ub-empty muted">불러오는 중…</div>';
    document.body.appendChild(pop);
    place();
    const me = pop;
    try { items = (await api()).items || []; }
    catch (e) { if (pop === me) { pop.innerHTML = `<div class="ub-empty muted">${esc(e.message)}</div>`; place(); } return; }
    if (pop !== me) return;
    draw();
    me._recent = await recent().catch(() => []);
    if (pop === me) draw();
  }
  // 최근 쓴 URL: 파워링크 분석 · 순위 추적 (저장한 것과 같은 묶음은 뺌)
  async function recent() {
    const [jobs, trk] = await Promise.all([
      fetch('/api/pl/jobs', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
      fetch('/api/pl/track?lite=1&urls=1', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
    ]);
    const out = [], seen = new Set((items || []).map((x) => keyOf(x.urls)));
    const add = (name, urls, at) => {
      urls = (urls || []).filter(Boolean);
      const k = keyOf(urls);
      if (!urls.length || seen.has(k)) return;
      seen.add(k); out.push({ name, urls, at: at || 0 });
    };
    const list = [...(jobs.jobs || []).map((j) => ['분석 · ' + j.name, j.urls, j.updatedAt || j.createdAt]), ...(trk.urlSets || []).map((t) => ['추적 · ' + t.name, t.urls, t.at])];
    list.sort((a, b) => (b[2] || 0) - (a[2] || 0)).forEach(([n, u, a]) => add(n, u, a));
    return out.slice(0, 6);
  }
  function draw() {
    if (!pop) return;
    const mode = modeOf(pop._el), list = order(items || []), rec = pop._recent || [];
    const row = (it, i, kind) => `<div class="ub-item">
        <button type="button" class="ub-use" data-ub="${kind === 'rec' ? 'userec' : 'use'}" data-i="${i}" title="이 칸에 넣기${mode === 'multi' ? ' (지금 칸 내용을 바꿔요)' : ''}"><b>${esc(it.name)}</b><span>${esc(it.urls.join(' · '))}</span></button>
        ${mode === 'multi' ? `<button type="button" class="ub-mini" data-ub="${kind === 'rec' ? 'addrec' : 'add'}" data-i="${i}" title="지금 칸 내용 뒤에 더하기">더하기</button>` : ''}
        ${kind === 'rec' ? `<button type="button" class="ub-mini" data-ub="saverec" data-i="${i}" title="이름 붙여 저장">저장</button>`
          : `<button type="button" class="ub-mini" data-ub="ren" data-i="${i}" title="이름 바꾸기">이름</button><button type="button" class="ub-mini" data-ub="del" data-i="${i}" title="지우기" aria-label="${esc(it.name)} 지우기">×</button>`}
      </div>`;
    pop.innerHTML = `<div class="ub-head"><b>저장한 URL</b><button type="button" class="btn sm pri" data-ub="save">+ 지금 칸의 URL 저장</button></div>
      ${list.length ? `<div class="ub-list">${list.map((it, i) => row(it, i, 'saved')).join('')}</div>`
        : '<div class="ub-empty muted">아직 저장한 URL이 없어요. 칸에 URL을 넣고 [+ 지금 칸의 URL 저장]을 누르거나, 아래 최근 쓴 URL에서 [저장]을 누르세요.</div>'}
      ${rec.length ? `<div class="ub-sub muted">최근 쓴 URL (파워링크 분석 · 순위 추적)</div><div class="ub-list">${rec.map((it, i) => row(it, i, 'rec')).join('')}</div>` : ''}
      <div class="ub-foot muted">${mode === 'host' ? '이 칸에는 도메인만 넣어요 (예: www.example.com)' : mode === 'full' ? '이 칸에는 첫 번째 URL 하나를 https 주소로 넣어요' : '누르면 칸 내용을 바꾸고, [더하기]는 지금 칸 뒤에 붙여요'}</div>`;
    pop.querySelectorAll('[data-ub]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); act(b.dataset.ub, +b.dataset.i, list, rec); }));
    place();
  }
  const fieldUrls = el => el.hasAttribute('data-urlbook-lines') ? String(el.value || '').split(/\r?\n|\r/).map(x => x.trim()).filter(Boolean) : split(el.value);
  function fill(el, urls, add) {
    if (el.disabled || el.readOnly) { say('이 칸은 지금 바꿀 수 없어요', 'warn'); return false; }
    const mode = modeOf(el);
    const v = mode === 'multi' ? [...new Set([...(add ? fieldUrls(el) : []), ...urls])].join('\n') : mode === 'host' ? host(urls[0]) : full(urls[0]);
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.focus();
    return true;
  }
  const defName = (el, urls) => {
    const t = (document.querySelector('#plName')?.value || '').trim();
    if (el.id === 'plUrls' && t) return t.slice(0, 40);
    const h = host(urls[0]), p = String(urls[0]).replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[?#]/)[0].split('/')[1];
    return (h + (p ? '/' + p : '')).slice(0, 40);
  };
  async function save(urls, name0) {
    const name = await window.uiPrompt('어떤 이름으로 저장할까요?\n(예: 카카오페이 카드 이벤트)', { value: name0, max: 40, ok: '저장', placeholder: '이름' });
    if (!name) return;
    if ((items || []).some((x) => x.name.toLowerCase() === name.toLowerCase()) && !(await window.uiConfirm(`'${name}'이(가) 이미 있어요. 이 URL로 바꿀까요?`, { ok: '바꾸기', danger: false }))) return;
    try {
      const j = await api({ op: 'save', name, urls });
      items = j.items || [];
      say(j.dup ? `이미 '${j.dup}'(으)로 저장돼 있어요` : j.updated ? `'${name}'의 URL을 바꿨어요` : `'${name}'(으)로 저장했어요. 다른 화면에서도 골라 쓸 수 있어요`, j.dup ? 'warn' : 'ok', 4000);
      if (pop) { pop._recent = (pop._recent || []).filter((r) => keyOf(r.urls) !== keyOf(urls)); draw(); }
    } catch (e) { say(e.message, 'warn'); }
  }
  async function act(a, i, list, rec) {
    const el = pop._el;
    if (a === 'save') {
      const urls = modeOf(el) === 'multi' ? fieldUrls(el) : fieldUrls(el).slice(0, 1);
      if (!urls.length) return say('칸에 URL을 먼저 넣어 주세요', 'warn');
      return save(urls, defName(el, urls));
    }
    if (a === 'use' || a === 'add') {
      const it = list[i]; if (!it) return;
      if (!fill(el, it.urls, a === 'add')) return;
      close();
      say(`'${it.name}' URL을 ${a === 'add' ? '더했어요' : '넣었어요'}`, 'ok', 2000);
      api({ op: 'use', id: it.id }).then((j) => (items = j.items || items)).catch(() => {});
      return;
    }
    if (a === 'userec' || a === 'addrec') {
      const it = rec[i]; if (!it) return;
      if (fill(el, it.urls, a === 'addrec')) close();
      return;
    }
    if (a === 'saverec') { const it = rec[i]; if (it) save(it.urls, it.name.replace(/^(분석|추적) · /, '').slice(0, 40)); return; }
    const it = list[i]; if (!it) return;
    if (a === 'ren') {
      const name = await window.uiPrompt('새 이름', { value: it.name, max: 40, ok: '바꾸기' });
      if (!name || name === it.name) return;
      try { items = (await api({ op: 'rename', id: it.id, name })).items || []; draw(); } catch (e) { say(e.message, 'warn'); }
      return;
    }
    if (a === 'del') {
      if (!(await window.uiConfirm(`'${it.name}' 저장한 URL을 지울까요?\n(이미 넣은 칸과 분석·추적은 그대로예요)`, { ok: '지우기' }))) return;
      try { items = (await api({ op: 'del', id: it.id })).items || []; say('지웠어요', 'ok', 1500); if (pop) { pop._recent = await recent().catch(() => []); draw(); } } catch (e) { say(e.message, 'warn'); }
    }
  }
  document.addEventListener('mousedown', (e) => {
    if (!pop || pop.contains(e.target) || pop._btn.contains(e.target) || e.target.closest?.('.cfm-bg')) return;
    close();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop && !document.querySelector('.cfm-bg')) { e.preventDefault(); const b = pop._btn; close(); b?.focus(); } });
  addEventListener('resize', () => pop && place());
  addEventListener('scroll', () => { if (pop) requestAnimationFrame(place); }, true);

  window.UrlBook = { list: async () => (items = (await api()).items || []), scan };
})();
