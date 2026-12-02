// 새 작업 제목 입력을 모든 작업 화면에서 같은 방식으로 표시한다.
(() => {
  const clean = value => String(value ?? '').trim().slice(0, 60);
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function dateTitle(at = Date.now()) {
    const date = new Date(at);
    const parts = Object.fromEntries(clock.formatToParts(Number.isFinite(+date) ? date : new Date()).map(p => [p.type,p.value]));
    return parts.month + parts.day + ' ' + parts.hour + ':' + parts.minute;
  }
  const resolve = (title, at) => clean(title) || dateTitle(at);
  // 첫 저장 때만 자동 제목을 지정하고, 이후 결과 갱신에서는 건드리지 않는다.
  function assign(doc, at = Date.now()) {
    if (doc.draft) {
      doc.titleAt ??= at;
      if (!doc.custom) doc.name = dateTitle(doc.titleAt);
    }
    return doc.name;
  }
  const field = id => `<div class="work-title"><label for="${id}">작업 제목 <span class="muted">선택</span></label><input id="${id}" type="text" class="inp" maxlength="60" placeholder="예: 11월 PC 이벤트 2차 분석" aria-describedby="${id}Hint"><small id="${id}Hint" class="muted">비워두면 한국 시간으로 제목을 정해요. 예: 1202 11:49</small></div>`;
  function apply(doc, value) {
    const title = clean(value);
    const wasCustom = doc.custom;
    doc.custom = Boolean(title);
    if (title) doc.name = title;
    else if (wasCustom || !doc.name) doc.name = dateTitle(doc.titleAt || doc.createdAt || undefined);
    return title;
  }
  const api = { clean, dateTitle, resolve, assign, field, apply };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WorkTitle = api;
})();
