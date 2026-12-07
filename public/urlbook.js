// 저장한 URL: URL 칸 아래 [저장한 URL ▾] → 저장해 둔 URL을 골라 넣거나, 지금 칸의 URL을 이름 붙여 저장
// - 파워링크 분석기 등은 입력 칸 아래 버튼, 순위 추적은 최근 URL·자주 쓰는 URL을 한 곳에 보여줘요.
// - 저장은 서버 data/url-book.json 하나 → 모든 화면이 같은 목록을 씀 (GitHub에는 안 올림)
// - '최근 쓴 URL' = 파워링크 분석 · 순위 추적에 넣었던 URL (저장 안 한 것만)
// - 새 칸은 [data-urlbook="multi|full|host"]만 붙이면 됨
(function () {
  const FIELDS = [
    ['#plUrls', 'multi'],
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

  // 순위 추적 폼: 분석 작업 전체가 아니라 주소만 넣고, 공용 URL 저장소를 사용해요.
  const urlLines = text => String(text || '').split(/\r\n|\n|\r/).map(v => v.trim()).filter(Boolean);
  const cleanAddress = v => {
    if (typeof v !== 'string') return '';
    const x = v.trim();
    if (!x || x.length > 4096 || /[\s\\\x00-\x1f\x7f]/.test(x) || /^(javascript|data|vbscript|file):/i.test(x)) return '';
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(x) ? x : 'https://' + x);
      return /^https?:$/.test(u.protocol) && u.hostname && !u.username && !u.password ? x : '';
    } catch { return ''; }
  };
  const timeOf = at => Number(at) || Date.parse(at) || 0;
  function collectRecentUrls(jobs, trackers, last = '') {
    const groups = [...jobs.map(j => [j?.urls, timeOf(j?.updatedAt || j?.createdAt)]), ...trackers.map(t => [t?.urls, timeOf(t?.at)])].sort((a,b) => b[1] - a[1]);
    groups.push([urlLines(last), 0]);
    const found = new Set();
    for (const [urls] of groups) for (const url of Array.isArray(urls) ? urls : []) {
      const value = cleanAddress(url); if (!value) continue;
      found.add(value); if (found.size === 8) return [...found];
    }
    return [...found];
  }
  function appendUrls(current, urls) {
    const checked = urls.map(cleanAddress);
    if (!checked.length || checked.some(x => !x)) throw Error('목록에 사용할 수 없는 URL이 있어요. 입력 칸은 그대로 뒀어요.');
    const existing = urlLines(current), seen = new Set(existing);
    const fresh = [...new Set(checked)].filter(x => !seen.has(x));
    if (existing.length + fresh.length > 20) throw Error('한 칸에 URL은 20개까지 넣을 수 있어요. 기존 입력은 그대로 뒀어요.');
    const prior = String(current || '').trimEnd();
    return { value: fresh.length ? [prior,...fresh].filter(Boolean).join('\n') : current, added: fresh.length };
  }
  async function readHistory(path, field) {
    const r = await fetch(path, {cache:'no-store'});
    if (!r.ok) throw Error('URL 내역을 읽지 못했어요.');
    const j = await r.json();
    if (!Array.isArray(j?.[field])) throw Error('URL 내역을 확인하지 못했어요.');
    return j[field];
  }
  function mountTracker(panel, fields, canEdit) {
    const names = ['공통 URL','PC 전용 URL','모바일 전용 URL'];
    panel.innerHTML = `<div class="plt-url-library-top"><label for="pfUrlTarget">넣을 URL 칸</label><select class="inp" id="pfUrlTarget">${names.map((x,i) => `<option value="${i}">${x}</option>`).join('')}</select><span class="muted">주소만 추가해요. 기존 입력은 덮어쓰지 않아요.</span></div>
      <div class="plt-url-library-grid">
        <section aria-labelledby="pfRecentUrlTitle"><h4 id="pfRecentUrlTitle">최근 URL</h4><div class="plt-url-library-list" id="pfRecentUrls"><p class="muted">최근 URL을 읽는 중…</p></div></section>
        <section aria-labelledby="pfFavoriteUrlTitle"><div class="plt-url-library-head"><h4 id="pfFavoriteUrlTitle">자주 쓰는 URL</h4><button type="button" class="btn sm" data-tu="register">입력한 URL 등록</button></div><div class="plt-url-library-list" id="pfFavoriteUrls"><p class="muted">저장 목록을 읽는 중…</p></div></section>
      </div><p class="muted plt-url-library-status" id="pfUrlLibraryStatus" role="status"></p>`;
    const $ = s => panel.querySelector(s), status = $('#pfUrlLibraryStatus'), destination = $('#pfUrlTarget');
    const notice = (message, warn = false) => { status.textContent = message; status.classList.toggle('plt-url-library-warn',warn); };
    const alive = () => panel.isConnected;
    let favorites = [], recentUrls = [], revision = 0, busy = false;
    const displayFavorites = (list) => {
      favorites = order(list.filter(x => x && typeof x.id === 'string' && typeof x.name === 'string' && Array.isArray(x.urls) && x.urls.length));
      $('#pfFavoriteUrls').innerHTML = favorites.length ? favorites.map((x,i) => `<div class="plt-url-library-row"><button class="plt-url-use" type="button" data-tu="favorite" data-index="${i}" title="${esc(x.urls.join('\n'))}" aria-label="${esc(x.name)} URL 넣기"><b>${esc(x.name)}</b><span>${esc(x.urls.join(' · '))}</span></button><button class="btn sm" type="button" data-tu="name" data-index="${i}" aria-label="${esc(x.name)} 이름 바꾸기">이름</button><button class="btn sm" type="button" data-tu="delete" data-index="${i}" aria-label="${esc(x.name)} 삭제">삭제</button></div>`).join('') : '<p class="muted">입력한 주소에 이름을 붙여 등록해 보세요.</p>';
    };
    const loadFavorites = async () => {
      const current = ++revision;
      try { const j = await api(); if (alive() && current === revision) displayFavorites(items = j.items || []); }
      catch(e) { if (alive() && current === revision) $('#pfFavoriteUrls').textContent = e.message; }
    };
    const loadRecent = async () => {
      const pairs = await Promise.allSettled([readHistory('/api/pl/jobs','jobs'),readHistory('/api/pl/track?lite=1&urls=1','urlSets')]);
      if (!alive()) return;
      let last = ''; try { last = localStorage.getItem('plUrls') || ''; } catch {}
      recentUrls = collectRecentUrls(pairs[0].value || [],pairs[1].value || [],last);
      const error = pairs.some(p => p.status === 'rejected');
      $('#pfRecentUrls').innerHTML = (recentUrls.length ? recentUrls.map((x,i) => `<div class="plt-url-library-row"><button type="button" class="plt-url-use" data-tu="recent" data-index="${i}">${esc(x)}</button><button type="button" class="btn sm" data-tu="pin" data-index="${i}" aria-label="${esc(x)} 등록">등록</button></div>`).join('') : '') + (!recentUrls.length || error ? `<p class="muted">${error ? '일부 또는 전체 주소 내역을 읽지 못했어요.' : '최근 사용한 URL이 없어요.'}</p>` : '');
    };
    function use(urls) {
      const i = Number(destination.value), el = fields[i];
      if (!el || el.disabled || el.readOnly) return false;
      const {value,added} = appendUrls(el.value,urls);
      if (!added) { notice(`${names[i]}에 이미 들어 있어요.`); return true; }
      el.value = value;
      el.dispatchEvent(new Event('input',{bubbles:true}));
      notice(`${names[i]}에 ${added}개를 추가했어요.`);
      return true;
    }
    async function write(body) {
      const j = await api(body);
      if (alive()) { revision++; displayFavorites(items = j.items || []); }
      return j;
    }
    async function register(urls) {
      if (!urls.length) { notice('선택한 URL 칸에 등록할 주소를 넣어 주세요.',true); return; }
      if (urls.length > 20 || urls.some(x => !cleanAddress(x))) { notice('올바른 URL을 한 줄에 하나씩, 20개까지 넣어 주세요.',true); return; }
      const name = await window.uiPrompt(`주소 ${urls.length}개를 어떤 이름으로 등록할까요?`,{max:40,ok:'등록',placeholder:'자주 쓰는 URL 이름'});
      if (!name?.trim() || !canEdit()) return;
      const j = await write({op:'register',name,urls});
      notice(j.dup ? `이미 ‘${j.dup}’ 이름으로 등록된 URL이에요.` : `‘${name.trim()}’에 등록했어요. 추적 저장과는 별개예요.`,!!j.dup);
    }
    panel.addEventListener('click', async e => {
      const btn = e.target.closest('[data-tu]'); if (!btn || !canEdit() || busy) return;
      const {tu,index} = btn.dataset, i = Number(index), it = favorites[i];
      if (tu === 'recent' || tu === 'favorite') {
        try {
          if (tu === 'recent' && recentUrls[i]) use([recentUrls[i]]);
          if (tu === 'favorite' && it && use(it.urls)) api({op:'use',id:it.id}).catch(() => {});
        } catch(e) { notice(e.message,true); }
        return;
      }
      busy = true;
      try {
        if (tu === 'register') await register(urlLines(fields[Number(destination.value)]?.value));
        else if (tu === 'pin' && recentUrls[i]) await register([recentUrls[i]]);
        else if (tu === 'name' && it) {
          const name = await window.uiPrompt('어떤 이름으로 바꿀까요?',{value:it.name,max:40,ok:'바꾸기'});
          if (name?.trim() && name.trim() !== it.name && canEdit()) { await write({op:'rename',id:it.id,name}); notice('이름을 바꿨어요.'); }
        } else if (tu === 'delete' && it && (await window.uiConfirm(`‘${it.name}’을(를) 저장 목록에서 지울까요?\n입력 칸과 기존 추적은 그대로예요.`,{ok:'지우기',focusCancel:true})) && canEdit()) {
          await write({op:'del',id:it.id}); notice('저장 목록에서 지웠어요.');
        }
      } catch(e) { if (alive()) notice(e.message,true); }
      finally { busy = false; }
    });
    loadFavorites(); loadRecent();
  }

  window.UrlBook = { list: async () => (items = (await api()).items || []), scan, mountTracker, collectRecentUrls, appendUrls };
})();
