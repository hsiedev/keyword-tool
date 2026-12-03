// Shift+클릭: 현재 표시된 같은 목록·열의 체크박스만 선택/해제.
(function () {
  const BOX = 'input[type="checkbox"]';
  const ROW = 'tr, .src-row, .cp-item, .pl-col-item, .mk-xrow';
  let last = null, busy = false, held = false, labelBox = null;
  addEventListener('keydown', e => { if (e.key === 'Shift') held = true; }, true);
  addEventListener('keyup', e => { if (e.key === 'Shift') held = false; }, true);
  addEventListener('blur', () => { held = false; labelBox = null; });
  addEventListener('hashchange', () => { last = null; });
  const shown = el => el.isConnected && !el.closest('[hidden], [inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const fields = el => Object.entries(el.dataset).sort(([a], [b]) => a.localeCompare(b));
  function describe(cb) {
    if (!cb?.matches?.(BOX) || cb.matches(':disabled, .sw, [data-noshift]')) return null;
    const explicit = cb.closest('[data-shift-list]'), row = cb.closest(ROW), cell = cb.closest('td');
    if (!explicit && (!row || (row.matches('tr') && (!cell || !row.closest('tbody'))))) return null;
    const container = explicit || (row.matches('tr') ? row.closest('tbody') : row.parentElement);
    if (!container) return null;
    const owner = container.closest('[id]');
    const location = [];
    // 부모 ID가 살아 있으면 표/행을 다시 그려도 동일한 목록을 찾음. 같은 화면 안 다른 표는 분리.
    for (let el = container; el && el !== owner && el !== document.body; el = el.parentElement) {
      location.push([el.tagName, [...el.parentElement.children].filter(x => x.tagName === el.tagName).indexOf(el)]);
    }
    const context = container.closest('[data-shift-context]')?.dataset.shiftContext || '';
    const key = cb.dataset.shiftKey ?? JSON.stringify([fields(cb), row ? fields(row) : [], cb.id]);
    const sig = JSON.stringify([location, context, explicit?.dataset.shiftList || '', explicit ? null : cell?.cellIndex ?? null,
      Object.keys(cb.dataset).sort(), cb.name, [...cb.classList].sort()]);
    return { cb, container, owner: owner?.id || '', sig, key };
  }
  const same = (a, b) => a && b && a.sig === b.sig && a.owner === b.owner && (!!a.owner || a.container === b.container);
  function boxes(info) {
    return [...info.container.querySelectorAll(BOX)].map(describe).filter(x => same(info, x) && shown(x.cb));
  }
  function makeRange(info, from) {
    if (!same(info, from) || info.key === from.key) return null;
    const group = boxes(info), keys = group.map(x => x.key);
    if (new Set(keys).size !== keys.length) return null; // 고유 키 없는 목록에서는 다른 줄을 추측하지 않음
    const a = keys.indexOf(from.key), b = keys.indexOf(info.key);
    if (a < 0 || b < 0) return null;
    return { group, targets: keys.slice(Math.min(a,b), Math.max(a,b)+1).filter(k => k !== info.key) };
  }
  function apply(info, plan, state) {
    if (last !== info) return; // 다음 선택이나 화면 이동이 먼저 일어났으면 취소
    let map = new Map(plan.group.map(x => [x.key, x.cb]));
    const owner = info.owner && document.getElementById(info.owner);
    busy = true;
    try {
      for (const key of plan.targets) {
        let cb = map.get(key);
        if (!cb?.isConnected) {
          if (!owner) break;
          map = new Map([...owner.querySelectorAll(BOX)].map(describe).filter(x => same(info,x) && shown(x.cb)).map(x => [x.key,x.cb]));
          cb = map.get(key);
        }
        if (cb && cb.checked !== state && !cb.matches(':disabled') && shown(cb)) cb.click();
      }
    } finally { busy = false; }
    getSelection()?.removeAllRanges();
  }
  const candidate = t => t?.matches?.(BOX) ? t : t?.closest?.('label')?.control;
  document.addEventListener('mousedown', e => {
    if (!(e.shiftKey || held)) return;
    const info = describe(candidate(e.target));
    if (same(info,last)) e.preventDefault(); // 텍스트 드래그 선택 대신 체크
  }, true);
  document.addEventListener('click', e => {
    if (busy || e.defaultPrevented) return;
    const cb = candidate(e.target), info = describe(cb);
    if (!info || !shown(cb)) return;
    if (cb !== e.target) { // label이 전달하는 이어진 click에도 Shift 상태 유지
      if (e.shiftKey || held) { labelBox = cb; setTimeout(() => { if (labelBox === cb) labelBox = null; }, 0); }
      return;
    }
    const plan = (e.shiftKey || held || labelBox === cb) && makeRange(info, last);
    labelBox = null;
    last = info;
    if (plan) {
      const state = cb.checked;
      // 눌린 칸의 원래 change(필요하면 부분 렌더링) 이후 나머지 줄을 처리.
      setTimeout(() => { if (!e.defaultPrevented) apply(info, plan, state); }, 0);
    }
  }, true);
  window.__SHIFTCHECK = {
    reset: () => { last = null; },
    anchor: cb => { last = describe(cb); },
    matches: cb => same(last, describe(cb)),
    toggle: (cb, shiftKey = false) => { if (cb && !cb.disabled) cb.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey, view: window })); },
  };
})();
