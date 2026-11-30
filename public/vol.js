// 월간 검색량 표시 규칙 (모든 화면 · 내려받기 공통)
// 네이버는 10회 미만을 '<10'으로만 알려줘요. 그래서
// - PC · 모바일 둘 다 숫자면 합계 숫자 (예: 1,230)
// - 한쪽만 '<10'이면 그쪽을 0~9로 보고 범위 (예: 100~109)
// - 둘 다 '<10'이면 '<20'
// 정렬 · 최소/최대 검색량 비교는 아래쪽 값(<10 = 0)을 써요
(function () {
  const known = (r) => !!r && (r.pc != null || !!r.pcLow) && (r.mo != null || !!r.moLow);
  const lo = (r) => (!r ? 0 : known(r) ? (r.pcLow ? 0 : Number(r.pc) || 0) + (r.moLow ? 0 : Number(r.mo) || 0) : Number(r.total) || 0);
  const n = (v) => Math.round(v).toLocaleString('ko-KR');
  // 글자 (값이 없으면 '')
  function label(r) {
    if (!r) return '';
    if (!known(r)) return r.total == null || r.total === '' ? '' : n(Number(r.total) || 0);
    const v = lo(r);
    if (r.pcLow && r.moLow) return '<20';
    if (r.pcLow || r.moLow) return `${n(v)}~${n(v + 9)}`;
    return n(v);
  }
  // 화면용 (HTML). 값이 없으면 na
  const html = (r, na = '-') => { const s = label(r); return s === '' ? na : s.replace('<', '&lt;'); };
  // 내려받기용: 범위면 글자, 아니면 숫자 (엑셀에서 숫자로 정렬되게)
  function out(r) {
    if (!r) return '';
    if (!known(r)) return r.total == null || r.total === '' ? '' : Number(r.total) || 0;
    return r.pcLow || r.moLow ? label(r) : lo(r);
  }
  window.Vol = { known, lo, label, html, out };
})();
