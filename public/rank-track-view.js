// 순위 추적 화면과 표 찾기. 별도 분석기 없이 열도록 구성한다.
(() => {
  const $ = (s,r=document) => r.querySelector(s);
  const $$ = (s,r=document) => [...r.querySelectorAll(s)];
  const findScope = () => $('#rankTrackView:not(.hidden)') ? window.__PLT.findScope() : null;
  const dialogOpen = () => $$('dialog[open],[aria-modal="true"]').some(el => el.getClientRects().length);
  let averageReady;
  function loadAverage() {
    if (averageReady) return averageReady;
    const css = document.createElement('link'), js = document.createElement('script');
    css.rel = 'stylesheet'; css.href = 'track-average.css'; js.src = 'track-average.js';
    averageReady = Promise.all((window.__PLT_AVG ? [css] : [css, js]).map(el => new Promise((resolve, reject) => {
      el.onload = resolve; el.onerror = () => reject(new Error('공식 평균 순위 화면을 불러오지 못했어요. 다시 눌러 주세요.'));
      document.head.appendChild(el);
    }))).then(() => {
      if (!window.__PLT_AVG) throw new Error('공식 평균 순위 화면이 열리지 않았어요. 새로고침 후 다시 눌러 주세요.');
    }).catch(e => { css.remove(); js.remove(); averageReady = null; throw e; });
    return averageReady;
  }
  const findKey = v => String(v ?? '').normalize('NFC').replace(/\s+/g, '').toUpperCase();
  const Finder = (() => {
    const box = document.createElement('div');
    box.className = 'pl-find hidden';
    box.setAttribute('role', 'search');
    box.setAttribute('aria-label', '키워드 찾기');
    box.innerHTML = '<div class="muted" id="plFindScope"></div><div class="pl-find-line"><span class="pl-find-ic" aria-hidden="true">⌕</span><input type="search" id="plFindQ" aria-label="찾을 키워드" aria-describedby="plFindScope" placeholder="찾을 키워드 · Enter" autocomplete="off"><span class="muted" role="status" id="plFindN"></span><button type="button" title="이전 (Shift+Enter)" aria-label="이전 결과" data-fd="-1">▲</button><button type="button" title="다음 (Enter)" aria-label="다음 결과" data-fd="1">▼</button><button type="button" title="닫기 (Esc)" aria-label="검색 닫기" data-fd="x">✕</button></div>';
    document.body.appendChild(box);
    const inp = $('#plFindQ', box), cnt = $('#plFindN', box), name = $('#plFindScope', box);
    let scopeId, current, mark, opener;
    function highlight(row) {
      if (mark === row) return;
      mark?.classList.remove('pl-hit');
      mark = row; mark?.classList.add('pl-hit');
    }
    function clearResult() {
      current = null; highlight(null); cnt.textContent = ''; box.classList.remove('none');
    }
    function sync() {
      const scope = findScope();
      if (!scope) { close(); return null; }
      if (scopeId !== scope.id) { scopeId = scope.id; name.textContent = scope.label; clearResult(); }
      return scope;
    }
    // 갱신 중 결과 행이 교체돼도 같은 행에 표시만 복원해요 (스크롤은 그대로).
    const observer = new MutationObserver(() => {
      const scope = sync();
      if (scope && current && !mark?.isConnected) highlight(scope.locate(current));
    });
    function go(dir) {
      const scope = sync(), q = findKey(inp.value);
      if (!scope || !q) { clearResult(); return; }
      const exact = [], part = [];
      scope.rows().forEach((r, i) => {
        const k = findKey(r.kw);
        if (k === q) exact.push({ ...r, i }); else if (k.includes(q)) part.push({ ...r, i });
      });
      const hits = exact.concat(part);
      if (!hits.length) { clearResult(); cnt.textContent = '없음'; box.classList.add('none'); return; }
      const at = hits.findIndex(r => r.id === current);
      const next = at < 0 ? (dir > 0 ? 0 : hits.length - 1) : (at + dir + hits.length) % hits.length;
      current = hits[next].id;
      box.classList.remove('none'); cnt.textContent = (next + 1) + '/' + hits.length;
      scope.reveal?.(hits[next].i);
      const tr = scope.locate(current);
      highlight(tr);
      tr?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }
    function open() {
      if (!sync()) return false;
      if (box.classList.contains('hidden')) {
        opener = document.activeElement;
        observer.observe($('#rankTrackBody'), { childList: true, subtree: true });
        box.classList.remove('hidden');
      }
      inp.focus({ preventScroll: true }); inp.select();
      return true;
    }
    function close(restore = false) {
      observer.disconnect(); clearResult(); box.classList.add('hidden');
      if (restore && opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
      opener = null;
    }
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); close(true); }
      if (e.target === inp && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
    });
    inp.addEventListener('input', clearResult);
    $$('[data-fd]', box).forEach(b => b.onclick = () => b.dataset.fd === 'x' ? close(true) : go(+b.dataset.fd));
    addEventListener('keydown', e => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (e.key?.toLowerCase() !== 'f' && e.code !== 'KeyF')) return;
      if (!$('#rankTrackView') || $('#rankTrackView').classList.contains('hidden')) return;
      if (dialogOpen()) return;
      if (open()) e.preventDefault(); // 검색할 표가 없는 화면은 브라우저의 기본 찾기를 그대로 사용
    });
    return { open, close };
  })();
  const view = document.createElement('div');
  view.id = 'rankTrackView'; view.className = 'hidden';
  view.innerHTML = `<main class="ai-main" id="rankTrackBody"><div id="plSearchGuard" class="plt-guard" hidden></div><div class="sec"><div class="plt-panel-heading"><h2>파워링크 순위 추적</h2><div class="plt-panel-actions"><button type="button" class="btn" id="pltAvg" title="검색 페이지와 별개로 공식 광고 성과 보고서 읽기">공식 평균 순위</button><button type="button" class="btn" id="pltFullscreen">전체 화면</button></div></div><p class="muted plt-panel-intro">켜 두면 이 PC가 정해진 간격으로 내 파워링크 순위를 확인해요. 클릭과 캡처는 하지 않아요.</p><div id="pltRoot"></div></div></main>`;
  $('#main').after(view);
  const avg = $('#pltAvg',view), fullscreen = $('#pltFullscreen',view);
  const page = document.documentElement;
  let expanded = false, native = false, transitioning = false;
  function setExpanded(active) {
    expanded = active;
    document.body.classList.toggle('rank-track-full', active);
    fullscreen.textContent = active ? '전체 화면 종료' : '전체 화면';
    fullscreen.title = active ? '기본 화면으로 돌아가기 (Esc)' : '순위 추적 화면을 넓게 보기';
    // 레이아웃만 바뀌어도 차트는 새 표시 폭으로 다시 맞춰요.
    window.dispatchEvent(new Event('resize'));
  }
  async function leaveFullscreen() {
    const owned = native;
    native = false;
    setExpanded(false);
    if (!owned || document.fullscreenElement !== page) return;
    try { await document.exitFullscreen(); }
    catch {
      if (!view.classList.contains('hidden') && document.fullscreenElement === page) {
        native = true;
        setExpanded(true);
        toast('전체 화면을 종료하려면 Esc를 눌러 주세요.', 'warn');
      }
    }
  }
  fullscreen.onclick = async () => {
    if (transitioning || view.classList.contains('hidden')) return;
    transitioning = true;
    try {
      if (expanded) { await leaveFullscreen(); return; }
      setExpanded(true);
      // 문서 전체를 사용해 본문 밖에 붙는 확인창, 찾기, 보고서 창도 유지해요.
      if (!document.fullscreenElement && document.fullscreenEnabled && page.requestFullscreen) {
        try {
          await page.requestFullscreen();
          native = document.fullscreenElement === page;
          if (native && (!expanded || view.classList.contains('hidden'))) await leaveFullscreen();
        } catch { /* 브라우저가 차단하면 앱 안에서만 전체 화면으로 봐요. */ }
      }
    } finally { transitioning = false; }
  };
  document.addEventListener('fullscreenchange', () => {
    if (native && document.fullscreenElement !== page) { native = false; setExpanded(false); }
  });
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !expanded || dialogOpen()) return;
    e.preventDefault();
    void leaveFullscreen();
    fullscreen.focus({preventScroll:true});
  });
  fullscreen.title = '순위 추적 화면을 넓게 보기';
  avg.onclick = async () => {
    avg.disabled = true;
    try { await loadAverage(); if (!view.classList.contains('hidden')) window.__PLT_AVG.open(); }
    catch (e) { toast(e.message, 'warn'); }
    finally { avg.disabled = false; }
  };
  window.RankTrackView = {
    show() {
      $('#aiView')?.classList.add('hidden'); window.__hideDup?.(); window.__hideBulk?.();
      for (const id of ['main','banners','tabs']) document.getElementById(id)?.classList.add('hidden');
      view.classList.remove('hidden');
      history.replaceState(null,'',location.pathname+location.search+'#plt');
      window.__PLT.mount($('#pltRoot',view),Finder.open);
    },
    hide() {
      if (view.classList.contains('hidden')) return;
      Finder.close(); view.classList.add('hidden');
      if (expanded || native) void leaveFullscreen();
      $('#main')?.classList.remove('hidden'); $('#banners')?.classList.remove('hidden');
      try { $('#tabs').classList.toggle('hidden', !STATE); } catch {}
      if(location.hash==='#plt') history.replaceState(null,'',location.pathname+location.search);
    },
  };
})();
