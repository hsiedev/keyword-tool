// 로컬 작업 백업. 파일은 이 화면과 같은 주소의 로컬 분석기에서만 검증해요.
(() => {
  const ROUTE = '/api/local-backup', LIMIT = 20 * 1024 * 1024, KEY = 'aiSessions';
  const LOCK = 'keyword-tool:ai-sessions-active';
  const idOK = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
  const clean = (k,v) => k === '_sel' ? undefined : v;
  const canonical = v => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).filter(k => k !== '_sel').sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}' : JSON.stringify(v);
  const engine = () => window.__AI?.AI;
  const storageRaw = () => localStorage.getItem(KEY);
  const noEngine = 'AI 탭을 안전하게 읽을 수 없어요. 분석기를 새로 연 뒤 다시 시도해 주세요.';
  function parseExisting(raw) {
    let entries;
    try { entries = JSON.parse(raw ?? '[]'); } catch { throw new Error('이 브라우저의 기존 AI 탭 데이터가 손상됐어요. 원본은 그대로 두었어요.'); }
    if (!Array.isArray(entries) || entries.some(s => !idOK(s?.id)) || new Set(entries.map(s => s.id)).size !== entries.length) throw new Error('이 브라우저의 기존 AI 탭 형식과 ID를 확인해 주세요. 원본은 그대로 두었어요.');
    return entries;
  }
  function browserSnapshot() {
    const raw = storageRaw(), stored = parseExisting(raw), live = engine()?.sessions;
    if (!Array.isArray(live) || live.some(s => !idOK(s?.id)) || new Set(live.map(s => s.id)).size !== live.length) throw new Error(noEngine);
    return { raw, stored, live, signature: JSON.stringify(live,clean) };
  }
  function variants(stored,live) {
    const byId = new Map();
    for (const s of [...stored,...JSON.parse(JSON.stringify(live,clean))]) {
      if (!byId.has(s.id)) byId.set(s.id, new Set());
      byId.get(s.id).add(canonical(s));
    }
    return byId;
  }
  function planSessions(current,incoming) {
    const existing = variants(current.stored,current.live), seen = new Set();
    const result = { add:[], same:[], conflicts:[] };
    for (const s of incoming) {
      if (!idOK(s?.id) || seen.has(s.id)) throw new Error('백업의 AI 탭 ID를 확인해 주세요.');
      seen.add(s.id);
      const matches = existing.get(s.id);
      if (!matches) result.add.push(s);
      else result[matches.size === 1 && matches.has(canonical(s)) ? 'same' : 'conflicts'].push(s.id);
    }
    return result;
  }
  // A participating page holds a shared presence lock. An apply takes it exclusively, so another
  // already open page cannot later save its older in-memory AI array over the restored ones.
  let presence = null;
  function enterPresence() {
    if (!navigator.locks?.request) return;
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    const ctl = new AbortController();
    let initial;
    try { initial = storageRaw(); } catch {}
    const done = navigator.locks.request(LOCK,{ mode:'shared', signal:ctl.signal }, async () => {
      // A new page could have initialized while this lock was waiting for a restore to finish.
      try {
        const current = storageRaw(), a = engine(), ids = new Set(a?.sessions.map(s => s.id));
        if (initial !== current && a) for (const s of parseExisting(current)) if (!ids.has(s.id)) { a.sessions.push(s); ids.add(s.id); }
      } catch {}
      await wait;
    }).catch(() => {});
    presence = { stop() { ctl.abort(); release(); return done; } };
  }
  async function alone(fn) {
    if (!navigator.locks?.request) throw new Error('이 브라우저에서는 여러 탭을 안전하게 확인할 수 없어요. 최신 Chrome 또는 Edge에서 복원해 주세요.');
    await presence?.stop();
    presence = null;
    try {
      return await navigator.locks.request(LOCK,{ mode:'exclusive', ifAvailable:true }, lock => {
        if (!lock) throw new Error('이 주소의 다른 분석기 탭이 열려 있어요. 다른 창과 탭을 닫은 뒤 다시 눌러 주세요.');
        return fn();
      });
    } finally { enterPresence(); }
  }
  async function request(body) {
    const text = JSON.stringify(body);
    if (new Blob([text]).size > LIMIT + 1024) throw new Error('한 번에 처리할 수 있는 백업 크기는 20MB까지예요.');
    const response = await fetch(ROUTE,{ method:'POST', headers:{ 'Content-Type':'application/json' }, body:text, credentials:'same-origin', redirect:'error', cache:'no-store' });
    let data;
    try { data = await response.json(); } catch { throw new Error('로컬 백업 응답을 읽지 못했어요. 분석기 서버를 확인해 주세요.'); }
    if (!response.ok) throw new Error(data.error || '로컬 백업을 처리하지 못했어요.');
    return data;
  }
  function download(data) {
    const blob = new Blob([JSON.stringify(data)],{ type:'application/json' });
    if (blob.size > LIMIT) throw new Error('백업 파일이 20MB를 넘어요.');
    const href = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = href; a.download = `키워드분석기_작업백업_${data.createdAt.slice(0,10)}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href),1500);
  }
  const node = (tag,text,attrs = {}) => Object.assign(document.createElement(tag),{ textContent:text, ...attrs });
  let dialog;
  function open() {
    if (dialog?.open) { dialog.focus(); return; }
    dialog = node('dialog','',{ className:'panel' });
    dialog.setAttribute('aria-labelledby','localBackupTitle');
    dialog.style.cssText = 'width:min(580px,94vw);max-height:85vh;overflow:auto;padding:18px;background:var(--panel,#fff);color:var(--text,#222);border:1px solid var(--line,#aaa);border-radius:12px';
    const title = node('h2','로컬 작업 백업',{ id:'localBackupTitle' });
    const coverage = node('p','포함: 화면·규칙 설정, 기존 키워드 목록, 이 브라우저의 AI 작업 탭. 제외: API/로그인 정보, 브라우저 테마·캐시, 저장 URL, 대량 분석, 카피, 목업, 입찰, 파워링크 기록 및 첨부 파일.');
    const note = node('p','백업 파일을 넣으면 바뀔 내용을 먼저 보여 드려요. 기존 사용자 설정과 같은 ID의 항목은 덮어쓰지 않아요.');
    const controls = node('div','');
    controls.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;align-items:center';
    const exp = node('button','JSON 내보내기',{ type:'button',className:'btn' });
    const choose = node('button','JSON 파일 선택',{ type:'button',className:'btn' });
    const file = node('input','',{ type:'file',accept:'.json,application/json',hidden:true });
    const close = node('button','닫기',{ type:'button',className:'btn' });
    const upload = node('div','',{ className:'fd-box fd-inline' });
    upload.setAttribute('data-file-drop','');
    upload.append(choose,file,node('span','또는 JSON 파일 놓기',{className:'fd-hint'}));
    controls.append(exp,upload,close);
    const status = node('p',''); status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
    const result = node('ul',''); result.style.cssText = 'overflow-wrap:anywhere';
    const confirmWrap = node('label','',{ hidden:true });
    const accept = node('input','',{ type:'checkbox' });
    confirmWrap.append(accept,' 같은 주소뿐 아니라 localhost / 127.0.0.1 등으로 연 다른 분석기 탭과 창을 닫았어요.');
    const apply = node('button','미리 본 내용 복원',{ type:'button',className:'btn pri',hidden:true,disabled:true });
    apply.style.margin = '12px 0 0';
    dialog.append(title,coverage,note,controls,status,result,confirmWrap,apply);
    document.body.append(dialog);
    const el = dialog;
    let pending = null, busy = false;
    function clear() { pending = null; result.replaceChildren(); accept.checked = false; accept.disabled = false; confirmWrap.hidden = true; apply.hidden = true; apply.disabled = true; }
    function setBusy(value) {
      busy = value; exp.disabled = choose.disabled = file.disabled = close.disabled = value;
      accept.disabled = value;
      apply.disabled = value || !pending?.applicable || (pending.needsAlone && !accept.checked);
    }
    const line = text => result.append(node('li',text));
    const listIds = xs => xs.slice(0,12).join(', ') + (xs.length > 12 ? ` 외 ${xs.length-12}개` : '');
    const decorate = (label,xs) => { if (xs.length) line(`${label} ${xs.length}개: ${listIds(xs)}`); };
    close.onclick = () => el.close();
    choose.onclick = () => file.click();
    accept.onchange = () => setBusy(false);
    el.addEventListener('cancel',e => { if (busy) e.preventDefault(); });
    el.addEventListener('close',() => { clear(); el.remove(); if (dialog === el) dialog = null; });
    exp.onclick = async () => {
      if (busy) return;
      clear(); setBusy(true); status.textContent = '로컬 작업을 확인하고 있어요.';
      try {
        if (engine()?.busy) throw new Error('AI 작업이 끝난 후 내보내 주세요.');
        const { stored,live } = browserSnapshot();
        // Take latest live tab contents while also retaining any tabs that exist only on disk.
        const merged = new Map(stored.map(s => [s.id,s]));
        for (const s of live) merged.set(s.id,s);
        const { backup } = await request({ action:'export',aiSessions:JSON.parse(JSON.stringify([...merged.values()],clean)) });
        download(backup);
        status.textContent = '백업 파일 다운로드를 시작했어요. 작업 내용이 담겨 있으니 안전한 곳에 보관해 주세요.';
      } catch (err) { status.textContent = err.message; } finally { setBusy(false); }
    };
    file.onchange = async () => {
      if (busy) return;
      const selected = file.files[0]; file.value = '';
      if (!selected) return;
      clear(); setBusy(true); status.textContent = '파일을 확인하고 있어요. 아직 변경한 내용은 없어요.';
      try {
        if (selected.size > LIMIT) throw new Error('백업 파일은 20MB까지 열 수 있어요.');
        let backup;
        try { backup = JSON.parse(await selected.text()); } catch { throw new Error('JSON 백업 파일을 읽지 못했어요.'); }
        const current = browserSnapshot();
        const { summary, previewToken } = await request({ action:'preview',backup });
        const browser = planSessions(current,backup.aiSessions);
        decorate('적용할 설정',summary.settings.add);
        decorate('유지할 기존 설정 충돌',summary.settings.conflicts);
        decorate('추가할 키워드 목록 ID',summary.sources.add);
        decorate('유지할 키워드 목록 충돌 ID',summary.sources.conflicts);
        decorate('추가할 AI 탭 ID',browser.add.map(s => s.id));
        decorate('유지할 AI 탭 충돌 ID',browser.conflicts);
        line(`같은 항목 건너뜀: 키워드 목록 ${summary.sources.same.length}개 · AI 탭 ${browser.same.length}개`);
        if (summary.serverBlocked) line('GitHub에서 작업 데이터 백업이 켜져 있어 서버 파일은 바꾸지 않아요. 설정 > API 설정 > GitHub 백업에서 기존 키워드 목록·대량 분석 옵션만 끄면 서버 파일도 복원할 수 있어요.');
        const applicable = !!(browser.add.length || (!summary.serverBlocked && (summary.settings.add.length || summary.sources.add.length)));
        pending = { backup,previewToken,current,browser,applicable,needsAlone:!!browser.add.length };
        confirmWrap.hidden = !pending.needsAlone; apply.hidden = !applicable;
        status.textContent = `${selected.name} · ${backup.createdAt} · ${applicable ? '내용을 확인하고 복원 버튼을 눌러 주세요.' : '추가할 내용이 없어요.'}`;
      } catch (err) { status.textContent = err.message; } finally { setBusy(false); }
    };
    apply.onclick = async () => {
      if (busy || !pending?.applicable || (pending.needsAlone && !accept.checked)) return;
      const plan = pending;
      setBusy(true); status.textContent = '확인한 내용만 복원하고 있어요.';
      const verifyBrowser = () => {
        if (engine()?.busy) throw new Error('AI 작업이 끝난 뒤 복원해 주세요.');
        const current = browserSnapshot();
        if (current.raw !== plan.current.raw || current.signature !== plan.current.signature) throw new Error('미리보기 이후 브라우저 AI 탭이 바뀌었어요. 파일을 다시 미리 봐 주세요.');
        return current;
      };
      const restore = async () => {
        if (window.__SET?.canApplyLocalBackup?.() === false) throw new Error('저장하지 않은 화면·규칙 설정이 있어요. 이 창을 닫고 먼저 저장하거나 취소해 주세요.');
        if (plan.needsAlone) verifyBrowser();
        const response = await request({ action:'apply',backup:plan.backup,previewToken:plan.previewToken });
        const server = response.summary;
        const changedSources = !server.serverBlocked && server.sources.add.length;
        let browserError = '', browserCount = 0;
        if (plan.needsAlone) {
          try {
            const current = verifyBrowser();
            // Write only after confirmation, server validation and a second same-tab concurrency check.
            // Whole-key setItem is atomic; quota errors leave the original key as-is.
            const storedIds = new Set(current.stored.map(s => s.id)), liveIds = new Set(current.live.map(s => s.id));
            const onlyLive = current.live.filter(s => !storedIds.has(s.id)), onlyStored = current.stored.filter(s => !liveIds.has(s.id));
            localStorage.setItem(KEY,JSON.stringify([...current.stored,...JSON.parse(JSON.stringify(onlyLive,clean)),...plan.browser.add]));
            for (const s of [...onlyStored,...plan.browser.add]) current.live.push(s);
            browserCount = plan.browser.add.length;
            // Redraw the side list without reopening the active tab or replacing its unfinished form.
            try { window.__AI?.drawSide?.(); } catch {}
          } catch (err) {
            browserError = err?.name === 'QuotaExceededError' ? '브라우저 저장 공간이 부족해 AI 탭을 복원하지 못했어요. 기존 탭은 그대로예요.' : `AI 탭을 복원하지 못했어요: ${err.message}`;
          }
        }
        if (response.settings) {
          window.SETTINGS = response.settings;
          try { window.__SET?.applyLocalBackup?.(response.settings); } catch {}
        }
        if (changedSources) {
          try {
            if (window.SourceCatalog?.publish) window.SourceCatalog.publish('restore');
            else window.dispatchEvent(new CustomEvent('sources-changed',{ detail:'restore' }));
          } catch {}
        }
        clear();
        status.textContent = `복원 결과: 설정 ${response.settings ? server.settings.add.length : 0}개 · 키워드 목록 ${changedSources || 0}개 · AI 탭 ${browserCount}개.${server.serverBlocked ? ' GitHub 작업 데이터 백업이 켜져 서버 파일은 건너뛰었어요.' : ''}${browserError ? ' ' + browserError : ''}`;
      };
      try { if (plan.needsAlone) await alone(restore); else await restore(); }
      catch (err) { status.textContent = err.message; } finally { setBusy(false); }
    };
    el.showModal();
  }
  function mount(target) {
    if (!target || target.querySelector('[data-local-backup]')) return;
    const block = node('fieldset',''); block.dataset.localBackup = '';
    const button = node('button','로컬 백업 열기',{ type:'button',className:'btn' });
    button.onclick = open;
    block.append(node('legend','로컬 작업 백업'),node('p','화면·규칙 설정, 기존 키워드 목록, AI 작업 탭을 이 PC의 JSON 파일로 백업할 수 있어요.',{ className:'muted' }),button);
    target.append(block);
  }
  window.LocalBackup = Object.freeze({ mount, open, planSessions });
  enterPresence();
})();
