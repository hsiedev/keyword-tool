// 한글 조합 확정 Enter는 검색·저장 Enter와 분리해요.
(() => {
  const composing = new WeakSet();
  const submittedByIme = new WeakMap();
  const isActive = (event) => Boolean(event?.isComposing || event?.keyCode === 229 || (event?.target && composing.has(event.target)));
  const active = (el) => !!el && composing.has(el);
  document.addEventListener('compositionstart', (e) => composing.add(e.target), true);
  document.addEventListener('compositionend', (e) => composing.delete(e.target), true);
  document.addEventListener('focusout', (e) => composing.delete(e.target), true);
  document.addEventListener('keydown', e => {
    if (!e.target?.matches?.('input,textarea,[contenteditable]') || !isActive(e)) return;
    const enter = e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter';
    if (!enter) return;
    // 앱의 검색·저장 키 이벤트만 막고, IME가 글자를 확정하는 기본 동작은 유지해요.
    e.stopPropagation();
    const form = e.target.form;
    if (!form) return;
    clearTimeout(submittedByIme.get(form));
    submittedByIme.set(form, setTimeout(() => submittedByIme.delete(form), 0));
  }, true);
  document.addEventListener('submit', (e) => {
    const el = document.activeElement;
    if ((el?.form === e.target && active(el)) || submittedByIme.has(e.target)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  function onCommittedInput(el, fn) {
    el.addEventListener('input', e => { if (!isActive(e)) fn(el); });
    el.addEventListener('compositionend', () => fn(el));
  }
  window.AppIME = { isActive, onCommittedInput };
})();
