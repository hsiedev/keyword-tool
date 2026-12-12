// 네이버 광고 시스템에서 내려받거나 복사한 목록의 머리글·요약 줄을 가려내요. (2026-12-11 재설계 Phase 0)
// 예: 키워드 목록을 통째로 복사하면 맨 앞에 '키워드', 그다음에 '키워드 122개 결과' 같은 줄이 같이 들어와요.
// 화면(기존 키워드 목록·중복 검사)·서버(목록 저장)·입찰 파일 읽기가 같은 규칙을 써요.
(function () {
  'use strict';
  const KwKey = typeof module !== 'undefined' && module.exports ? require('./kw-key.js') : window.KwKey;
  // 열 이름 비교용: BOM·괄호 설명·공백·_·- 를 빼고 소문자로 ("키워드 ID(필수)" → "키워드id")
  const headerKey = (v) => String(v ?? '').replace(/^\ufeff/, '').replace(/[（(].*$/, '').replace(/[\s_-]/g, '').toLowerCase();
  // 키워드 열 머리글 (입찰 파일 읽기와 같은 이름)
  const KEYWORD_HEADERS = ['키워드', '등록키워드', '키워드명', 'keyword'];
  // 목록 맨 앞에 붙어 오는 머리글로 볼 이름 (키워드 도구·검색어 보고서 내보내기 포함)
  const LIST_HEADERS = [...KEYWORD_HEADERS, '연관키워드', '검색어'];
  // 네이버 표의 합계·요약 줄 (띄어쓰기를 뺀 모양으로 비교)
  const SUMMARY = /^(?:전체결과|삭제된키워드결과|키워드[\d,]+개결과|합계|전체합계|총합계|총계|소계)$/;
  const isSummary = (v) => SUMMARY.test(KwKey.compact(v));
  const isListHeader = (v) => LIST_HEADERS.includes(headerKey(v));

  // 키워드 목록(한 줄에 하나)에서 맨 앞 머리글 한 줄과 요약 줄을 빼요. 원래 순서와 줄 번호(1부터)는 dropped에 남겨요.
  function cleanKeywords(list) {
    const keywords = [], dropped = [];
    let first = true;
    (Array.isArray(list) ? list : []).forEach((v, i) => {
      const s = String(v ?? '').trim();
      if (!s) return;
      if (first) {
        first = false;
        if (isListHeader(s)) { dropped.push({ row: i + 1, text: s, reason: '머리글' }); return; }
      }
      if (isSummary(s)) { dropped.push({ row: i + 1, text: s, reason: '요약 줄' }); return; }
      keywords.push(s);
    });
    return { keywords, dropped };
  }

  const api = { headerKey, KEYWORD_HEADERS, LIST_HEADERS, SUMMARY, isSummary, isListHeader, cleanKeywords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.NaverExport = api;
})();
