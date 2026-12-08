// 표시된 파일 영역만 받으며, 브라우저의 파일 선택과 같은 change 처리로 연결한다.
(function () {
  'use strict';
  const scope = '[data-file-drop]', picker = 'input[type="file"]';
  const fileDrag = data => Array.from(data?.types || []).includes('Files') || Boolean(data?.files?.length);
  function accepts(file, accept) {
    const rules = String(accept || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
    const name = String(file?.name || '').toLowerCase(), type = String(file?.type || '').toLowerCase().split(';')[0].trim();
    return !rules.length || rules.some(r => r[0] === '.' ? name.endsWith(r) : r.endsWith('/*') ? type.startsWith(r.slice(0, -1)) : type === r);
  }
  function dropError(data, input) {
    if (!input || input.matches(':disabled')) return '이 파일을 넣으려면 먼저 입력 조건을 확인해 주세요.';
    const files = Array.from(data.files || []);
    const folder = Array.from(data.items || []).some(item => {
      try { return item.kind === 'file' && item.webkitGetAsEntry?.()?.isDirectory; } catch { return false; }
    });
    if (folder || !files.length) return '폴더가 아닌 파일을 끌어다 놓아 주세요.';
    if (!input.multiple && files.length > 1) return '이 칸에는 파일 하나만 넣을 수 있어요.';
    const bad = files.find(file => !accepts(file, input.accept));
    return bad ? `${bad.name}: 이 칸에서 지원하지 않는 파일 형식이에요.` : '';
  }
  function attach(doc, warn) {
    let active = null;
    const select = target => (target?.nodeType === 3 ? target.parentElement : target)?.closest?.(scope) || null;
    const field = zone => {
      const candidates = zone ? Array.from(zone.querySelectorAll(picker)).filter(input => input.closest(scope) === zone) : [];
      return candidates.length === 1 ? candidates[0] : null;
    };
    const paint = (zone, ok) => {
      if (active && active !== zone) active.classList.remove('fd-over', 'fd-block');
      active = zone;
      if (active) { active.classList.toggle('fd-over', ok); active.classList.toggle('fd-block', !ok); }
    };
    const clear = () => paint(null, false);
    function over(e) {
      if (!fileDrag(e.dataTransfer)) return;
      e.preventDefault(); // 칸 밖에 놓아도 브라우저가 파일을 열어 작업 탭을 이동시키지 않는다.
      const zone = select(e.target), input = field(zone), ok = Boolean(input && !input.matches(':disabled'));
      paint(zone, ok);
      if (e.type === 'dragover') e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
    }
    doc.addEventListener('dragenter', over);
    doc.addEventListener('dragover', over);
    doc.addEventListener('dragleave', e => {
      if (!active || !fileDrag(e.dataTransfer)) return;
      if (e.relatedTarget?.nodeType && active.contains(e.relatedTarget)) return;
      if (e.relatedTarget || e.target === active || !active.contains(e.target) || (!e.clientX && !e.clientY)) clear();
    });
    doc.addEventListener('dragend', clear);
    doc.defaultView?.addEventListener('blur', clear);
    doc.addEventListener('drop', e => {
      if (!fileDrag(e.dataTransfer)) return;
      e.preventDefault();
      const zone = select(e.target), input = field(zone);
      clear();
      if (!zone) return;
      const reason = dropError(e.dataTransfer, input);
      if (reason) { warn(reason); return; }
      try { input.files = e.dataTransfer.files; }
      catch { warn('파일을 놓지 못했어요. [파일 선택]으로 다시 넣어 주세요.'); return; }
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { accepts, dropError, attach };
  if (typeof document !== 'undefined') attach(document, message => window.toast?.(message, 'warn'));
})();
