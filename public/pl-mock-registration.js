// 2026-12-09 실계정의 빈 파워링크 소재/확장 소재 양식. 계정과 통신하지 않는다.
(function () {
  const S = window.CopySpec;
  if (!S) return;
  const title = S.FORMATS.pl_ad.fields.find(f => f.key === 'title');
  const desc = S.FORMATS.pl_ad.fields.find(f => f.key === 'desc');
  const LIMIT = { single: 5, resp: 3, total: 8 };
  const DEV = { pc: 'PC', mo: '모바일' };
  const EXT = {
    web:      { name: '웹사이트정보', limit: 1, connected: true, note: '구조화 데이터 · 활용 동의 필요' },
    shopping: { name: '쇼핑정보', limit: 1, connected: true, note: '쇼핑몰형 비즈채널 연동' },
    phone:    { name: '전화번호', limit: 1, connected: true, action: '전화하기', note: '모바일 · 비즈채널 전화번호' },
    reserve:  { name: '네이버 예약', limit: 1, connected: true, action: '예약하기', note: '모바일 · 예약 비즈채널' },
    talk:     { name: '톡톡 상담', limit: 1, connected: true, action: '톡톡 상담', note: '상담요청서 연동' },
    calc:     { name: '계산', limit: 2, url: true, action: '계산하기', note: '모바일 · 연결 URL' },
    addtitle: { name: '추가제목', max: title.max, limit: 15, note: '단일형 · 노출 위치 지정' },
    adddesc:  { name: '추가설명', max: desc.max, limit: 4, note: '단일형 · 1~45자' },
    promo:    { name: '홍보문구', max: S.FORMATS.pl_promo.fields.find(f => f.key === 'text').max, limit: 2, note: '홍보종류 + 추가설명' },
    sublink:  { name: '서브링크', max: S.FORMATS.pl_sublink.fields[0].max, limit: 2, links: [3, 4], note: '링크 3~4개 · 각각 연결 URL' },
    plimg:    { name: '파워링크 이미지', limit: 2, note: '이미지형 서브링크와 따로 노출' },
    imgsub:   { name: '이미지형 서브링크', max: S.FORMATS.pl_sublink.fields[0].max, limit: 2, links: [3, 3], note: '이미지 3개 · 링크이름과 각각 연결 URL' },
    place:    { name: '플레이스 정보', limit: 1, connected: true, note: '스마트플레이스 업체 정보 연동' },
    blog:     { name: '블로그 리뷰', limit: 5, connected: true, note: '모바일 · 네이버 포스트 선택 필요' },
  };
  const POS = { all: '모든 위치에 노출 가능', p1: '위치 1에만 노출 가능', p2: '위치 2에만 노출 가능' };
  const text = v => String(v ?? '');
  const HTTP = /^https?:\/\//i;
  function parsedUrl(v) {
    const raw = text(v);
    if (!HTTP.test(raw) || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return null;
    try {
      const u = new URL(raw);
      return u.hostname && !u.username && !u.password ? u : null;
    } catch { return null; }
  }
  function urlParts(v, scheme = 'https://') {
    const raw = text(v), m = raw.match(HTTP);
    return m ? [m[0].toLowerCase(), raw.slice(m[0].length)] : [scheme, raw];
  }
  function stitchUrl(scheme, raw) {
    raw = text(raw);
    if (!raw) return '';
    if (HTTP.test(raw) || /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return raw;
    return scheme + raw;
  }
  function profile(g, a) {
    const c = g?.plChannel;
    if (c && typeof c === 'object') return { site: text(c.site), pc: text(c.pc), mo: text(c.mo || c.pc), group: true };
    const legacy = a || g?.ads?.find(item => item.site || item.dispUrl) || {};
    return { site: text(legacy.site), pc: text(legacy.dispUrl), mo: text(legacy.dispUrl), group: false };
  }
  function landing(g, a, dev) {
    const picked = a?.landing?.[dev];
    if (typeof picked === 'string') return picked;
    const p = profile(g, a);
    return p.group ? p[dev] : '';
  }
  function cap(g, type, exceptId) {
    const all = (g?.ads || []).filter(a => a.id !== exceptId || exceptId == null);
    if (all.length >= LIMIT.total) return `광고그룹당 소재는 최대 ${LIMIT.total}개예요.`;
    if (all.filter(a => a.type === type).length >= LIMIT[type]) return `${type === 'resp' ? '반응형' : '단일형'} 소재는 광고그룹당 최대 ${LIMIT[type]}개예요.`;
    return '';
  }
  const tokens = () => /\{키워드:([^{}]*)\}/g;
  const fallback = v => text(v).replace(tokens(), (_, k) => k);
  function assetText(v, keyword, spec) {
    const raw = text(v), sub = raw.replace(tokens(), (_, k) => text(keyword).trim() || k);
    const n = S.len(sub);
    return n >= spec.min && n <= spec.max ? sub : fallback(raw);
  }
  function assetIssues(raw, key, label, spec, ctx, required) {
    const val = text(raw), m = [...val.matchAll(tokens())];
    const issue = msg => ({ level: 'err', msg: label + ': ' + msg });
    if (!val.trim() && !required) return [];
    const out = S.checkText(fallback(val), { ...spec, key, label }, ctx).filter(i => i.level !== 'info');
    if (m.length > (key === 'title' ? 1 : 2)) out.push(issue(`키워드삽입은 ${key === 'title' ? '1회' : '2회'}까지 가능해요`));
    if (m.some(x => !x[1].trim()) || /\{키워드(?=[:}\s]|$)/.test(val.replace(tokens(), ''))) out.push(issue('키워드삽입에는 대체 키워드가 필요해요'));
    return out;
  }
  function pickAssets(values, pins, max, shuffle = a => a) {
    const items = (values || []).map((v, i) => ({ v: text(v), pin: Number(pins?.[i]) || 0 })).filter(it => it.v.trim());
    const pinned = new Map();
    const flexible = [];
    for (const it of items) {
      if (it.pin >= 1 && it.pin <= max) {
        if (!pinned.has(it.pin)) pinned.set(it.pin, []);
        pinned.get(it.pin).push(it.v);
      } else flexible.push(it.v);
    }
    const candidates = [...shuffle(flexible)];
    return Array.from({ length: max }, (_, i) => pinned.has(i + 1) ? shuffle(pinned.get(i + 1))[0] : candidates.shift()).filter(Boolean);
  }
  const emptySchedule = () => ({ mode: 'all', days: {}, period: 'all', start: '', end: '' });
  function scheduleIssues(v) {
    if (!v) return [];
    const issues = [], msg = msg => issues.push({ level: 'err', msg });
    if (v.mode === 'custom') {
      const chosen = Object.entries(v.days || {}).filter(([k, d]) => /^[1-7]$/.test(k) && d?.on);
      if (!chosen.length) msg('노출할 요일을 1개 이상 선택하세요');
      for (const [k, d] of chosen) {
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(d.start) || !/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(d.end) || d.start >= d.end) msg(`${'월화수목금토일'[Number(k) - 1]}요일: 종료 시각이 시작보다 늦어야 해요`);
      }
    }
    if (v.period === 'custom' && (!/^\d{4}-\d{2}-\d{2}$/.test(v.start) || !/^\d{4}-\d{2}-\d{2}$/.test(v.end) || v.start > v.end)) msg('시작일과 종료일을 올바른 순서로 입력하세요');
    return issues;
  }
  window.PLMockRegistration = { title, desc, LIMIT, DEV, EXT, POS, parsedUrl, urlParts, stitchUrl, profile, landing, cap, fallback, assetText, assetIssues, pickAssets, emptySchedule, scheduleIssues };
})();

// 로컬 편집 창: 확인된 등록 항목과 네이버 서비스에만 있는 기능을 분리한다.
(function () {
  const R = window.PLMockRegistration, S = window.CopySpec;
  if (!R) return;
  const copy = o => JSON.parse(JSON.stringify(o));
  const x = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const sel = (value, label, current) => `<option value="${x(value)}" ${String(value) === String(current) ? 'selected' : ''}>${x(label)}</option>`;
  const radio = (name, value, label, current, disabled = false) => `<label class="reg-radio"><input type="radio" name="${name}" value="${x(value)}" ${value === current ? 'checked' : ''} ${disabled ? 'disabled' : ''}>${x(label)}</label>`;
  const btn = (name, content) => `<button type="button" class="btn sm" data-reg-act="${name}">${x(content)}</button>`;
  const capLabel = (label, req = true) => `<span class="reg-label">${req ? '<b class="reg-required">*</b> ' : ''}${x(label)}</span>`;
  const inp = (key, label, val, limit = 256, max = 0) => `<label class="reg-field">${capLabel(label)}<input class="inp" data-reg-field="${key}" maxlength="${limit}" value="${x(val)}">${max?`<span data-reg-count="${max}" class="reg-count">${S.len(val)}/${max}</span>`:''}</label>`;
  const css = `
.pl-reg-dialog{width:min(1340px,calc(100% - 36px));max-width:none;max-height:min(880px,92dvh);border:1px solid var(--line,#dce2ec);border-radius:12px;padding:0;background:var(--card,#fff);color:var(--fg,#182230);box-shadow:0 18px 70px #0e1a3440;overflow:auto;text-align:left}
html.dark .pl-reg-dialog{background:var(--card,#171e2e);color:var(--fg,#e0e7fb)}
.pl-reg-dialog::backdrop{background:#0d173066}.pl-reg-dialog.ext{width:min(740px,calc(100% - 28px))}
.pl-reg-dialog *{box-sizing:border-box}.pl-reg-dialog h2,.pl-reg-dialog h3,.pl-reg-dialog h4{margin:0;color:inherit}
.pl-reg-head,.pl-reg-foot{display:flex;align-items:center;gap:9px;padding:14px 21px;background:inherit;position:sticky;z-index:2}.pl-reg-head{top:0;border-bottom:1px solid var(--line,#dce2ec)}.pl-reg-head h2{font-size:19px;flex:1}.pl-reg-foot{bottom:0;border-top:1px solid var(--line,#dce2ec);justify-content:flex-end;flex-wrap:wrap}.pl-reg-foot .muted{margin-right:auto}
.pl-reg-grid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);min-height:280px}.pl-reg-form,.pl-reg-pv,.pl-reg-extbody{padding:17px 21px;min-width:0}.pl-reg-form,.pl-reg-pv,.pl-reg-extbody{max-height:calc(min(880px,92dvh) - 116px);overflow:auto;overscroll-behavior:contain}.pl-reg-pv{border-left:1px solid var(--line,#dce2ec);background:var(--surface,#f6f8fb)}html.dark .pl-reg-pv{background:#131827}
.pl-reg-dialog .muted{font-size:12px;line-height:1.6}.pl-reg-req-note{margin:0 0 12px}.pl-reg-dialog .reg-label,.pl-reg-dialog legend{font-weight:650;font-size:13px}.reg-required{color:#d23249}.reg-field{display:grid;gap:5px;margin:9px 0}.reg-field input,.reg-field textarea,.reg-url input{width:100%;min-width:0}.reg-field input[readonly]{opacity:.86;background:var(--surface,#f5f7fa)}html.dark .reg-field input[readonly]{background:#202638}
.reg-url{display:grid;grid-template-columns:95px minmax(0,1fr);gap:7px}.reg-url input,.reg-url select,.reg-field .inp,.reg-field textarea,.reg-asset .inp{padding:7px 9px;font:inherit;min-height:34px}.reg-field .reg-labrow,.reg-row{display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap}.reg-labrow .muted{margin-left:auto}.reg-radio{display:flex;gap:7px;align-items:center;line-height:1.45}.reg-radio input,.reg-check{accent-color:#2168ec}.reg-types{display:grid;gap:6px;margin:8px 0 13px}.reg-type{display:grid;grid-template-columns:auto 1fr;align-items:start;gap:8px;border:1px solid var(--line,#dce2ec);border-radius:7px;padding:8px 10px;font-size:13px}.reg-type:has(:checked){border-color:#4f87ef;background:#2168ec0b}.reg-type input{margin-top:4px;accent-color:#2168ec}.reg-type .muted{display:block}.reg-section{margin:14px 0 8px;padding-top:12px;border-top:1px solid var(--line,#dce2ec)}.reg-section h3,.reg-section h4{font-size:14px}.reg-asset{display:grid;gap:4px;margin:7px 0}.reg-asset-line{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:5px;align-items:start}.reg-asset-line .inp{width:100%;min-width:0}.reg-asset-line textarea{min-height:38px;resize:vertical}.reg-asset-line .btn,.reg-pin{white-space:nowrap;font-size:11px}.reg-pin{max-width:88px;min-height:32px}.reg-count{margin-left:auto;font-size:11px;color:#6c7586}.reg-count.bad{color:#c93245}.reg-kw-pop{padding:8px;border:1px solid var(--line,#dce2ec);border-radius:6px}.reg-kw-pop[hidden],.reg-pin[hidden],.reg-pin-tip[hidden]{display:none}.reg-kw-pop input{min-width:0;flex:1}.reg-link-card,.reg-pv-card,.reg-note{padding:10px 12px;border:1px solid var(--line,#dce2ec);border-radius:7px;margin:9px 0}.reg-pv-card{background:var(--card,#fff)}html.dark .reg-pv-card{background:#171e2e}.reg-pv-card h4{font-size:13px;margin-bottom:6px}.reg-pv-card .nvm{max-width:100%;margin:0}.reg-pv-card .mk-stage{max-width:100%;overflow:auto}.reg-pv-pair{display:grid;gap:4px}.reg-issues{margin-top:10px}.reg-issues .cp-iss{max-height:150px;overflow:auto}.reg-issue-ok{color:#2168ec;font-size:12px}.reg-details{border:1px solid var(--line,#dce2ec);padding:8px 10px;border-radius:7px;margin:10px 0}.reg-details>summary{cursor:pointer;font-weight:650;font-size:13px}.reg-day-row{display:grid;grid-template-columns:72px auto 12px auto;gap:7px;align-items:center;margin:5px 0}.reg-day-row select{width:95%}.reg-close-status{min-height:17px;color:#a35b11}
@media(max-width:860px){.pl-reg-dialog{width:calc(100% - 20px)}.pl-reg-grid{grid-template-columns:1fr}.pl-reg-form,.pl-reg-pv,.pl-reg-extbody{max-height:none;overflow:visible;padding:12px}.pl-reg-pv{border-left:0;border-top:1px solid var(--line,#dce2ec)}.pl-reg-head,.pl-reg-foot{padding:9px 12px}}
`;
  function frame(title, ext = false) {
    if (!document.getElementById('plMockRegStyle')) {
      const style = document.createElement('style'); style.id = 'plMockRegStyle'; style.textContent = css; document.head.append(style);
    }
    const dlg = document.createElement('dialog'); dlg.className = 'pl-reg-dialog' + (ext ? ' ext' : '');
    dlg.setAttribute('aria-label', title);
    dlg.innerHTML = `<header class="pl-reg-head"><h2>${x(title)}</h2>${btn('close','닫기')}</header><div data-reg-body></div><footer class="pl-reg-foot"><span class="muted" data-reg-status role="status">로컬 목업에만 저장돼요. 네이버에는 보내지 않아요.</span>${btn('cancel','취소')}${btn('draft','초안 저장')}<button type="button" class="btn sm pri" data-reg-act="save">로컬 저장</button></footer>`;
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove(), { once: true });
    dlg.addEventListener('cancel', ev => { if (dlg.dataset.busy) ev.preventDefault(); });
    for (const b of dlg.querySelectorAll('[data-reg-act="cancel"],[data-reg-act="close"]')) b.onclick = () => { if (!dlg.dataset.busy) dlg.close(); };
    return dlg;
  }
  const set = (root, key, fn) => root.querySelectorAll(`[data-reg-act="${key}"]`).forEach(b => b.onclick = fn);
  const issuePanel = (issues, format) => issues.length ? format(issues) : '<div class="reg-issue-ok">로컬 입력 검사 충족 · 실제 심사 결과가 아니에요.</div>';
  function attachSave(dlg, current, validate, commit) {
    const status = dlg.querySelector('[data-reg-status]');
    async function run(keepDraft) {
      if (dlg.dataset.busy || dlg.querySelector('[data-mk-image-busy]') || validate().some(i => i.blocksDraft || (!keepDraft && i.level === 'err'))) return;
      dlg.dataset.busy = '1';
      for (const el of dlg.querySelectorAll('button,input,select,textarea')) if (!el.disabled) { el.dataset.regBusy = '1'; el.disabled = true; }
      status.textContent = '로컬 저장 중…';
      try {
        const d = copy(current()); d.localDraft = keepDraft;
        if (await commit(d)) return dlg.close();
        status.textContent = '로컬 저장에 실패했어요. 입력은 이 창에 남아 있어요.';
      } catch { status.textContent = '로컬 저장에 실패했어요. 입력은 이 창에 남아 있어요.'; }
      finally {
        delete dlg.dataset.busy;
        dlg.querySelectorAll('[data-reg-busy]').forEach(el => { delete el.dataset.regBusy; el.disabled = false; });
        update();
      }
    }
    set(dlg,'draft',() => void run(true));
    set(dlg,'save',() => void run(false));
    const update = () => {
      const issues = validate();
      dlg.querySelector('[data-reg-act="save"]').disabled = !!dlg.dataset.busy || !!dlg.querySelector('[data-mk-image-busy]') || issues.some(i => i.level === 'err');
      dlg.querySelector('[data-reg-act="draft"]').disabled = !!dlg.dataset.busy || !!dlg.querySelector('[data-mk-image-busy]') || issues.some(i => i.blocksDraft);
    };
    dlg.addEventListener('mk-image-state', update);
    return update;
  }
  function urlInput(key, label, value, fallbackScheme = 'https://') {
    const [scheme, raw] = R.urlParts(value, fallbackScheme);
    return `<label class="reg-field">${capLabel(label)}<span class="reg-url"><select class="hsel" aria-label="${x(label)} 프로토콜" data-reg-scheme="${key}">${sel('http://','http://',scheme)}${sel('https://','https://',scheme)}</select><input class="inp" data-reg-url="${key}" aria-label="${x(label)}" inputmode="url" autocomplete="off" maxlength="4096" value="${x(raw)}"></span></label>`;
  }
  function bindUrls(root, fn, update) {
    for (const input of root.querySelectorAll('[data-reg-url]')) {
      const scheme = input.parentElement.querySelector('[data-reg-scheme]');
      const changed = () => {
        const v = R.stitchUrl(scheme.value, input.value);
        const [next, raw] = R.urlParts(v, scheme.value);
        if (input.value !== raw && /^https?:\/\//i.test(input.value)) { scheme.value = next; input.value = raw; }
        fn(input.dataset.regUrl, v); update();
      };
      input.oninput = changed; scheme.onchange = changed;
    }
  }
  function openCreative({ draft, group, existing = [], validate, preview, commit, format }) {
    let a = copy(draft);
    const body = frame('소재 만들기'), view = body.querySelector('[data-reg-body]');
    const normalize = () => {
      a.titles = Array.isArray(a.titles) && a.titles.length ? a.titles : [''];
      a.descs = Array.isArray(a.descs) && a.descs.length ? a.descs : [''];
      a.landing = a.landing || {}; a.pins = { titles: [], descs: [], ...a.pins };
    };
    normalize();
    let titleRows = Math.max(7, a.titles.length), combo = 0;
    const check = () => validate(a);
    const saveState = attachSave(body, () => a, check, commit);
    const render = (stay = false) => {
      const scroll = stay ? view.querySelector('.pl-reg-form')?.scrollTop || 0 : 0;
      const resp = a.type === 'resp', p = R.profile(group,a);
      const readonly = (label, value) => `<label class="reg-field">${capLabel(label)}<input class="inp" readonly disabled value="${x(value)}" placeholder="광고그룹 비즈채널 정보에서 설정">${label==='사이트 이름' ? `<span class="reg-count">${S.len(value)}/10</span>` : ''}</label>`;
      const makeAsset = (key, i) => {
        const ist = key === 'titles', label = (ist ? '제목' : '설명') + (resp ? ` ${i + 1}` : ''), spec = ist ? R.title : R.desc, id = `${key}-${i}`;
        const value = a[key][i] ?? '', n = S.len(R.fallback(value));
        const attrs = `class="inp" data-reg-asset="${id}" aria-label="${label}" placeholder="${label}" maxlength="${ist ? 100 : 200}"`;
        return `<div class="reg-asset" data-reg-row="${id}"><div class="reg-asset-line">${ist ? `<input ${attrs} value="${x(value)}">` : `<textarea ${attrs} rows="1">${x(value)}</textarea>`}
          <button type="button" class="btn sm" data-reg-kw="${id}">키워드삽입</button>${resp ? `<select class="hsel reg-pin" data-reg-pin="${id}" aria-label="${label} 핀 위치" ${value.trim() ? '' : 'hidden'}>${sel(0,'고정 안 함',a.pins[key][i] || 0)}${Array.from({length:ist?3:2},(_,j)=>sel(j+1,`위치 ${j+1}`,a.pins[key][i])).join('')}</select>` : ''}</div>
          <div class="reg-row"><span class="muted">${i < (resp ? (ist ? 3 : 2) : 1) ? `${spec.min}자 이상 입력하세요.` : ''}</span><span class="reg-count${n > spec.max ? ' bad' : ''}">${n}/${spec.max}</span></div>
          <div class="reg-kw-pop reg-row" hidden><label>대체 키워드 <input class="inp" data-reg-fallback maxlength="45"></label>${btn('insert-keyword','넣기')}<div class="muted">검색 키워드를 넣기 어려울 때 대신 표시할 문구예요.</div></div></div>`;
      };
      view.innerHTML = `<div class="pl-reg-grid"><div class="pl-reg-form"><p class="muted pl-reg-req-note">* 표기는 필수 입력 항목입니다. 검색에 보일 광고 문안과 클릭 시 이동할 연결 URL을 입력하세요.</p>
        ${existing.length ? `<details class="reg-details"><summary>기존 소재 불러오기</summary><div class="reg-field"><select class="hsel" aria-label="기존 소재" data-reg-existing>${existing.map((e,i)=>sel(i,`${i+1}. ${e.titles?.[0] || '(제목 없음)'}`,0)).join('')}</select>${btn('import','이 창에 불러오기')}<span class="muted">같은 광고그룹의 목업만 불러와요. 현재 창의 입력을 덮어쓰고 원본은 유지해요.</span></div></details>` : '<div class="muted">기존 소재 불러오기 · 이 그룹에 불러올 목업이 없어요.</div>'}
        <div class="reg-section"><h3>${capLabel('소재 유형')}</h3><div class="reg-types">
        ${[['resp','반응형 소재','여러 개의 제목과 설명이 노출되는 광고. 최대 제목 15개와 설명 4개를 등록할 수 있어요.'],['single','단일형 소재','제목 1개와 설명 1개가 노출되는 광고.']].map(([k,t,help])=>`<label class="reg-type"><input type="radio" name="reg-type" value="${k}" ${a.type===k?'checked':''}><span><b>${t}</b><span class="muted">${help}</span></span></label>`).join('')}
        </div></div>${readonly('사이트 이름',p.site)}${readonly('표시 URL (PC)',p.pc)}${urlInput('pc','연결 URL (PC)',R.landing(group,a,'pc'))}${readonly('표시 URL (모바일)',p.mo)}${urlInput('mo','연결 URL (모바일)',R.landing(group,a,'mo'))}
        <div class="reg-row">${p.group ? btn('inherit','비즈채널 기본 URL 사용') : '<span class="muted">표시값은 기존 작업에서 가져와요. 연결 URL이 없으면 임의로 채우지 않아요.</span>'}</div>
        ${resp ? '<p class="muted">제목 3개 이상, 설명 2개 이상이 필요해요. 이 양식은 일반 업종 기준이에요.</p>' : ''}
        <div class="reg-section reg-row"><h3>${capLabel('제목')}</h3>${resp ? `<span class="muted" data-reg-total="titles"></span>` : ''}</div>
        ${Array.from({length:resp ? Math.min(15,titleRows) : 1},(_,i)=>makeAsset('titles',i)).join('')}
        ${resp && titleRows<15 ? `<div class="reg-row">${btn('more','추가')}${btn('all','15개 전체 보기')}</div>` : ''}
        <div class="reg-section reg-row"><h3>${capLabel('설명')}</h3>${resp ? `<span class="muted" data-reg-total="descs"></span>` : ''}</div>${Array.from({length:resp?4:1},(_,i)=>makeAsset('descs',i)).join('')}
        <div class="reg-section"><h3>검토 요청</h3><p class="muted">검토 담당자에게 전달할 내용이 있나요? 로컬 참고용이며 실제 제출하지 않아요.</p><div class="reg-row">${radio('reg-review','yes','네',a.review?.requested?'yes':'no')}${radio('reg-review','no','아니오',a.review?.requested?'yes':'no')}</div>
        ${a.review?.requested ? `<label class="reg-field"><span>검토 요청 내용 (로컬 기록)</span><textarea class="inp" data-reg-review maxlength="3000">${x(a.review.note)}</textarea></label><p class="muted">네이버에 서류를 첨부하거나 검토를 요청하지 않아요.</p>` : ''}</div>
        ${a.favicon || a.tags?.some(t=>t) ? '<p class="muted">이전 목업의 태그·파비콘은 삭제하지 않았어요. 이 계정의 등록 화면에는 입력칸이 없었습니다.</p>' : ''}
        </div><aside class="pl-reg-pv" aria-label="소재 미리보기">${resp ? '<div class="reg-note"><h3>아이디어 생성</h3><p class="muted">네이버의 계정 기반 생성은 연결하지 않아요. 로컬 AI 카피 생성기를 이용해 작업할 수 있어요.</p></div>' : ''}
        <div class="reg-row"><h3>소재 미리보기</h3>${resp ? btn('shuffle','미리보기 새로고침') : ''}</div><div class="reg-pv-pair" data-reg-preview></div>
        <p class="muted">입력한 문안과 조합을 확인하는 예시입니다. 지면·실제 노출·심사 결과를 보장하지 않아요.</p><div class="reg-issues" data-reg-issues></div></aside></div>`;
      const update = () => {
        const issues = check();
        view.querySelector('[data-reg-issues]').innerHTML = issuePanel(issues,format);
        view.querySelector('[data-reg-preview]').innerHTML = ['pc','mo'].map(dev=>`<div class="reg-pv-card"><h4>${R.DEV[dev]} 소재 미리보기</h4>${preview(a,dev,combo)}</div>`).join('');
        for (const key of ['titles','descs']) {
          const counter = view.querySelector(`[data-reg-total="${key}"]`), limit = key === 'titles' ? 15 : 4;
          if (counter) counter.textContent = `${a[key].filter(v=>String(v ?? '').trim()).length}/${limit}`;
        }
        saveState();
      };
      view.querySelectorAll('[name="reg-type"]').forEach(el => el.onchange = () => { a.type = el.value; render(true); });
      view.querySelectorAll('[name="reg-review"]').forEach(el => el.onchange = () => { a.review = { ...a.review, requested: el.value === 'yes' }; render(true); });
      const review = view.querySelector('[data-reg-review]'); if (review) review.oninput = () => { a.review.note = review.value; };
      bindUrls(view, (k,v)=>{ a.landing[k]=v; }, update);
      set(view,'inherit',()=>{ a.landing={}; render(true); });
      set(view,'more',()=>{titleRows=Math.min(15,titleRows+1);render(true);});
      set(view,'all',()=>{titleRows=15;render(true);});
      set(view,'shuffle',()=>{combo++;update();});
      set(view,'import',()=>{ const row=existing[Number(view.querySelector('[data-reg-existing]').value)]; if(!row)return; const {id,on}=a; a={...copy(row),id,on}; normalize(); titleRows=Math.max(7,a.titles.length); render(); });
      for (const row of view.querySelectorAll('[data-reg-row]')) {
        const [key, rawIndex] = row.dataset.regRow.split('-'), i = +rawIndex, field = row.querySelector('[data-reg-asset]'), pin = row.querySelector('[data-reg-pin]'), pop = row.querySelector('.reg-kw-pop');
        const max = (key === 'titles' ? R.title : R.desc).max;
        field.oninput = () => { while(a[key].length<=i) a[key].push(''); a[key][i]=field.value; if(pin) pin.hidden=!field.value.trim(); const c=row.querySelector('.reg-count'), n=S.len(R.fallback(field.value)); c.textContent=`${n}/${max}`; c.classList.toggle('bad',n>max); update(); };
        if (pin) pin.onchange = () => { a.pins[key][i] = +pin.value; update(); };
        const fallbackInput = pop.querySelector('[data-reg-fallback]');
        const kwButton=row.querySelector('[data-reg-kw]'); let cursor=[];
        kwButton.onclick=()=>{ pop.hidden=!pop.hidden; if(!pop.hidden){ cursor=[field.selectionStart ?? field.value.length,field.selectionEnd ?? field.value.length]; fallbackInput.focus(); } };
        const insert=()=>{ const val=fallbackInput.value.trim(); if(!val || /[{}]/.test(val)){fallbackInput.setCustomValidity('대체 키워드를 입력하세요. 중괄호는 입력할 수 없어요.'); fallbackInput.reportValidity();return;} const token=`{키워드:${val}}`; field.setRangeText(token,cursor[0],cursor[1],'end'); field.oninput(); pop.hidden=true; fallbackInput.value=''; field.focus(); };
        fallbackInput.oninput=()=>fallbackInput.setCustomValidity('');
        fallbackInput.onkeydown=e=>{ if(e.key==='Enter'&&!e.isComposing){e.preventDefault();insert();} };
        set(pop,'insert-keyword',insert);
      }
      update(); view.querySelector('.pl-reg-form').scrollTop=scroll;
    };
    render(); body.showModal(); return body;
  }

  const days = ['월','화','수','목','금','토','일'];
  const rangeTime = (val, end) => Array.from({length:end?25:24},(_,i)=>{const t=String(i).padStart(2,'0')+':00';return sel(t,t,val);}).join('');
  function scheduleForm(s, opened) {
    s = s || R.emptySchedule();
    return `<details class="reg-details" data-reg-schedule ${opened?'open':''}><summary>고급옵션 <span class="muted">확장 소재의 노출 일정과 노출 기간을 설정할 수 있습니다.</span></summary>
      <div class="reg-section"><h4>요일/시간</h4><p class="muted">광고를 노출할 요일/시간대를 설정하세요.</p><div class="reg-row">${radio('reg-days','all','모든 요일/시간대',s.mode)}${radio('reg-days','custom','노출 요일/시간대 설정',s.mode)}</div>
      ${s.mode==='custom' ? days.map((label,i)=>{const k=i+1,d=s.days?.[k],enabled=!!d?.on;return `<div class="reg-day-row"><label><input type="checkbox" class="reg-check" data-reg-day="${k}" ${enabled?'checked':''}> ${label}요일</label><select class="hsel" data-reg-time="${k}.start" aria-label="${label}요일 시작 시각" ${enabled?'':'disabled'}>${rangeTime(d?.start||'00:00',false)}</select><span>~</span><select class="hsel" data-reg-time="${k}.end" aria-label="${label}요일 종료 시각" ${enabled?'':'disabled'}>${rangeTime(d?.end||'24:00',true)}</select></div>`;}).join('') : ''}</div>
      <div class="reg-section"><h4>기간</h4><p class="muted">해당 확장 소재의 광고노출 기간을 설정합니다.</p><div class="reg-row">${radio('reg-period','all','오늘부터 종료일 없이 계속 노출',s.period)}${radio('reg-period','custom','시작 및 종료 날짜 설정',s.period)}</div>
      ${s.period==='custom' ? `<div class="reg-row"><label>시작일 <input type="date" class="inp" data-reg-date="start" value="${x(s.start)}"></label><label>종료일 <input type="date" class="inp" data-reg-date="end" value="${x(s.end)}"></label></div>` : ''}</div></details>`;
  }
  function openExtension({ draft, validate, commit, format, imgPick, bindImg, appearance }) {
    const e = copy(draft), sp = R.EXT[e.kind];
    e.links = Array.isArray(e.links) ? e.links : [];
    e.schedule = { ...R.emptySchedule(), ...e.schedule }; e.schedule.days ||= {};
    const dlg = frame('새 확장 소재 추가 ('+sp.name+')',true), body = dlg.querySelector('[data-reg-body]');
    const check = () => validate(e);
    const saveState = attachSave(dlg,()=>e,check,commit);
    const render = () => {
      const old = body.querySelector('.pl-reg-extbody'), scroll = old?.scrollTop || 0;
      const open = old?.querySelector('[data-reg-schedule]')?.open;
      const imageSpec = 'BMP, JPG, JPEG, PNG · 최대 2000×2000px · 로컬 이미지' + (e.kind==='imgsub'?' · 214×214px 이상':'');
      let f='';
      if (sp.max && !sp.links) f+=inp('text',e.kind === 'promo' ? '추가설명' : sp.name,e.text,Math.max(60,sp.max*2),sp.max);
      if (e.kind==='addtitle') f+=`<label class="reg-field">${capLabel('노출 가능 위치 지정',false)}<select class="hsel" data-reg-field="position">${Object.entries(R.POS).map(([k,t])=>sel(k,t,e.position||'all')).join('')}</select></label>`;
      if (e.kind==='promo') {
        const cur = !e.prefix || e.prefix === '없음' ? '선택 안 함' : e.prefix;
        const choices = [...new Set([...S.PL_PROMO_TYPES, cur])];
        f=`<label class="reg-field">${capLabel('홍보종류',false)}<select class="hsel" data-reg-field="prefix">${choices.map(v=>sel(v,v,cur)).join('')}</select></label>`+f;
      }
      if (sp.links) f=`${e.links.map((l,i)=>`<section class="reg-link-card"><div class="reg-row"><h4>${x(sp.name)}${i+1}</h4><button type="button" class="btn sm" data-reg-reset="${i}">초기화</button>${i >= sp.links[0] ? `<button type="button" class="btn sm" data-reg-remove="${i}">항목 빼기</button>` : ''}</div>${e.kind==='imgsub'?imgPick(l.img,'l'+i,imageSpec):''}${inp('link'+i,'링크이름',l.name,24,sp.max)}${urlInput('link'+i,'연결 URL',l.url)}</section>`).join('')}${e.links.length<sp.links[1]?btn('add-link','항목 설정 추가'):''}`;
      if (sp.url) f+=urlInput('main','URL',e.url);
      if (e.kind==='plimg') f+=`<div class="reg-section"><h3>이미지</h3>${imgPick(e.img,'main',imageSpec)}<p class="muted">네이버 이미지 라이브러리는 연결하지 않아요.</p></div>`;
      if (e.kind==='imgsub') f+='<p class="muted">네이버 이미지 라이브러리는 연결하지 않아요.</p>';
      if (e.kind==='web') f+=`<h3>웹사이트정보 활용 동의</h3><p class="muted">구조화 데이터 연동 여부는 네이버애즈에서 확인해야 해요. 아래 값은 메모일 뿐 네이버에 실제로 동의하지 않아요.</p><div class="reg-row">${radio('reg-consent','yes','동의함 (로컬 메모)',e.consent)}${radio('reg-consent','no','동의 안 함 (로컬 메모)',e.consent)}</div>`;
      if (e.kind==='blog') f+=`<h3>포스트 조회</h3><div class="reg-row">${radio('reg-query','url','URL로 조회',e.queryMode||'url')}${radio('reg-query','kw','키워드로 조회',e.queryMode||'url')}</div>${inp('query',e.queryMode==='kw'?'키워드 메모':'포스트 URL 메모',e.query,100)}<p class="muted">실제 포스트 검색과 선택은 네이버애즈에서 해야 해요.</p>`;
      if (sp.connected && !['web','blog'].includes(e.kind)) f+=`<div class="reg-note"><h3>${x(sp.name)}</h3><p class="muted">${x(sp.note)}. 목업은 계정에 연결되지 않아 등록된 값을 불러올 수 없어요.</p></div><label class="reg-field"><span>연동 대상 메모 (선택)</span><input class="inp" data-reg-field="channelMemo" maxlength="120" value="${x(e.channelMemo)}"></label>`;
      body.innerHTML = `<div class="pl-reg-extbody">${f}<div data-reg-appearance></div><div class="reg-note muted">${x(sp.note)}. 일정과 값은 로컬 목업에만 저장하고 실제 광고에는 적용하지 않아요.</div>${scheduleForm(e.schedule,open)}<div data-reg-issues class="reg-issues"></div></div>`;
      const update=()=>{body.querySelector('[data-reg-appearance]').innerHTML=appearance?.(e) || '';body.querySelector('[data-reg-issues]').innerHTML=issuePanel(check(),format);saveState();};
      for (const el of body.querySelectorAll('[data-reg-field]')) {
        const change=()=>{const k=el.dataset.regField;if(k.startsWith('link'))e.links[+k.slice(4)].name=el.value;else e[k]=el.value;const c=el.closest('label')?.querySelector('[data-reg-count]');if(c){const n=S.len(el.value), max=+c.dataset.regCount;c.textContent=`${n}/${max}`;c.classList.toggle('bad',n>max);}update();};
        if(el.tagName==='SELECT')el.onchange=change;else el.oninput=change;
      }
      bindUrls(body,(k,v)=>{if(k==='main')e.url=v;else e.links[+k.slice(4)].url=v;},update);
      const make=()=>({name:'',url:'',img:null});
      set(body,'add-link',()=>{e.links.push(make());render();});
      body.querySelectorAll('[data-reg-reset]').forEach(el=>el.onclick=()=>{e.links[+el.dataset.regReset]=make();render();});
      body.querySelectorAll('[data-reg-remove]').forEach(el=>el.onclick=()=>{e.links.splice(+el.dataset.regRemove,1);render();});
      body.querySelectorAll('[name="reg-consent"]').forEach(el=>el.onchange=()=>{e.consent=el.value;update();});
      body.querySelectorAll('[name="reg-query"]').forEach(el=>el.onchange=()=>{e.queryMode=el.value;render();});
      for(const [n,k] of [['reg-days','mode'],['reg-period','period']])body.querySelectorAll(`[name="${n}"]`).forEach(el=>el.onchange=()=>{e.schedule[k]=el.value;render();});
      const target=k=>(e.schedule.days[k]||={on:false,start:'00:00',end:'24:00'});
      body.querySelectorAll('[data-reg-day]').forEach(el=>el.onchange=()=>{target(el.dataset.regDay).on=el.checked;render();});
      body.querySelectorAll('[data-reg-time]').forEach(el=>el.onchange=()=>{const [k,part]=el.dataset.regTime.split('.');target(k)[part]=el.value;update();});
      body.querySelectorAll('[data-reg-date]').forEach(el=>el.onchange=()=>{e.schedule[el.dataset.regDate]=el.value;update();});
      bindImg(body,(k,v)=>{if(!dlg.open) return;if(k==='main')e.img=v;else if(e.links[+k.slice(1)])e.links[+k.slice(1)].img=v;render();});
      update();body.querySelector('.pl-reg-extbody').scrollTop=scroll;
    };
    render(); dlg.showModal(); return dlg;
  }
  Object.assign(R,{openCreative,openExtension});
})();
