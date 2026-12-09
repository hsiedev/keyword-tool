// 최근 30일 검색량: 확정값·소량 구간·미확인. 저장된 예전 작업에도 같은 표시 규칙을 적용해요.
(function () {
  const blocked = r => !r || r.notFound || r.error || r.pending || r.skipped || r.unconfigured;
  const count = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  function part(r, key) {
    if (blocked(r)) return null;
    // 구버전은 모든 문자열에 소량 표시를 붙였어요. 5는 당시 '<10' 처리값이라 범위로 유지해요.
    if (r[key + 'Low']) return r[key] == null || r.checkedAt || r[key] === 5 ? [0, 9] : null;
    return count(r[key]) ? [r[key], r[key]] : null;
  }
  function bounds(r) {
    const pc = part(r, 'pc'), mo = part(r, 'mo');
    return pc && mo ? [pc[0] + mo[0], pc[1] + mo[1]] : null;
  }
  const known = r => bounds(r) != null;
  const lo = r => bounds(r)?.[0] ?? null;
  const exact = r => { const z = bounds(r); return z && z[0] === z[1] ? z[0] : null; };
  const deviceLo = (r, key) => part(r, key)?.[0] ?? null;
  const n = v => v.toLocaleString('ko-KR');
  const range = ([a, b]) => a === b ? n(a) : n(a) + '~' + n(b);
  function label(r) {
    const z = bounds(r);
    if (!z) return '';
    return r.pcLow && r.moLow ? '<20' : z[0] === 0 && z[1] === 9 ? '<10' : range(z);
  }
  const status = r => r?.notFound ? '일치값 없음' : r?.error ? '조회 실패' : r?.unconfigured ? 'API 키 미설정' : r?.pending ? '조회 중' : r?.skipped ? '중지로 미조회' : known(r) ? (exact(r) == null ? '소량 범위' : '확인됨') : part(r,'pc') || part(r,'mo') ? '일부 미확인' : '미확인';
  const html = (r, na = '-') => label(r).replace('<', '&lt;') || na;
  const out = r => exact(r) ?? label(r);
  function deviceOut(r, key) {
    const z = part(r, key);
    return !z ? '' : r[key + 'Low'] ? '<10' : z[0];
  }
  const deviceHtml = (r, key, na = '-') => { const value = deviceOut(r, key); return typeof value === 'number' ? n(value) : value ? '&lt;10' : na; };
  function matches(r, min, max) {
    if (min == null && max == null) return true;
    const z = bounds(r);
    return z != null && (min == null || z[0] >= min) && (max == null || z[1] <= max);
  }
  function summarize(rows) {
    let lower = 0, upper = 0, knownCount = 0;
    for (const r of rows) {
      const z = bounds(r);
      if (z) { lower += z[0]; upper += z[1]; knownCount++; }
    }
    return { label: knownCount ? range([lower, upper]) : '-', knownCount, unknownCount: rows.length - knownCount };
  }
  window.Vol = { known, lo, exact, bounds, part, label, status, html, out, deviceLo, deviceOut, deviceHtml, matches, summarize };
})();
